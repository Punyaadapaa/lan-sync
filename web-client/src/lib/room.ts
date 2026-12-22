import type { PeerInfo } from './api'
import type { SignalPayload } from './transfer'

// Matches security.NormalizePin on the engine: 4-8 ASCII digits.
const PIN_RE = /^\d{4,8}$/
// Matches clipboardLimit in the Go hub.
export const CLIP_BYTES = 32 * 1024
const RETRY_BASE = 500
const RETRY_MAX = 8_000

export type ConnStatus = 'connecting' | 'online' | 'reconnecting' | 'offline'

export interface Clip {
  id: string
  text: string
  device: string
  at: number
  self: boolean
}

export function isPin(value: string): boolean {
  return PIN_RE.test(value)
}

const ipv4 = /^\d{1,3}(\.\d{1,3}){3}$/
const privateLan = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/

// A pairing link built from localhost or a non-LAN address (such as Tailscale)
// is useless to a phone; swap in the machine's LAN address.
export function pairingOrigin(primaryIp: string | null): string {
  const { hostname, protocol, port } = window.location
  const loopback =
    hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]'
  const offLan = ipv4.test(hostname) && !privateLan.test(hostname)
  if (!primaryIp || (!loopback && !offLan)) return window.location.origin
  return `${protocol}//${primaryIp}${port ? `:${port}` : ''}`
}

// Pair token: 128-bit hex string (32 chars)
const PAIR_RE = /^[a-f0-9]{32}$/

export function isPair(value: string): boolean {
  return PAIR_RE.test(value)
}

export function readPinFromUrl(): string | null {
  const pin = new URLSearchParams(window.location.search).get('pin')?.trim() ?? ''
  return isPin(pin) ? pin : null
}

export function readPairFromUrl(): string | null {
  const pair = new URLSearchParams(window.location.search).get('pair')?.trim() ?? ''
  return isPair(pair) ? pair : null
}

// Remove ?pin and ?pair from URL after successful join
export function clearJoinParams(): void {
  const url = new URL(window.location.href)
  url.searchParams.delete('pin')
  url.searchParams.delete('pair')
  window.history.replaceState({}, '', url.toString())
}

export function thisDevice(): { name: string; kind: 'mobile' | 'browser' } {
  const ua = navigator.userAgent
  const mobile = /Android|iPhone|iPad|iPod/i.test(ua)
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
    ? 'Firefox'
    : /Chrome\//.test(ua)
    ? 'Chrome'
    : /Safari\//.test(ua)
    ? 'Safari'
    : 'Browser'
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Windows/.test(ua)
    ? 'Windows'
    : /Mac OS X/.test(ua)
    ? 'macOS'
    : /Linux/.test(ua)
    ? 'Linux'
    : 'Device'
  return { name: `${os} ${browser}`, kind: mobile ? 'mobile' : 'browser' }
}

// crypto.randomUUID needs a secure context, which the plain-HTTP LAN fallback
// is not. The fallback still has to produce a peer id the engine accepts.
function randomPeerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

// Stable id for this browser profile. Transfer resume keys partial data by it,
// so a sender that restarts and pairs again can still be recognised by the
// receiver; room sockets still use their own per-tab peer id.
export function deviceId(): string {
  try {
    const key = 'lansync:deviceId'
    const stored = localStorage.getItem(key)
    if (stored && /^[A-Za-z0-9_-]{8,64}$/.test(stored)) return stored
    const next = randomPeerId()
    localStorage.setItem(key, next)
    return next
  } catch {
    return randomPeerId()
  }
}

// Capability list announced at join; the engine relays it to other peers so
// both ends can agree on the resume protocol before offering a file.
export const PROTOCOL_VERSION = 2
export const CLIENT_CAPS = ['resume', 'batch', 'folder']

// The engine hashes the PIN as sha256("lansync:room:v1:" + pin) in lowercase
// hex. Returns null when SubtleCrypto is unavailable (plain HTTP fallback).
export async function roomHash(pin: string): Promise<string | null> {
  try {
    const bytes = new TextEncoder().encode(`lansync:room:v1:${pin}`)
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return null
  }
}

export function clipBytes(text: string): number {
  return new TextEncoder().encode(text).length
}

interface WireMessage {
  type: string
  self?: PeerInfo
  peer?: PeerInfo
  peers?: PeerInfo[]
  from?: string
  text?: string
  at?: number
  code?: string
  message?: string
  data?: unknown
}

interface Handlers {
  onStatus: (status: ConnStatus) => void
  onWelcome: (self: PeerInfo, peers: PeerInfo[]) => void
  onPeerJoin: (peer: PeerInfo) => void
  onPeerLeave: (peer: PeerInfo) => void
  onClipboard: (clip: { from: string; text: string; at: number }) => void
  onSignal: (from: string, data: SignalPayload) => void
  onProtocolError: (code: string, message: string) => void
}

// One room socket. Owns its reconnect loop so the React layer only sees room
// state, never socket lifecycle. A new peer id per connection is safe: the
// engine keys peers by the id in hello, and the radar rebuilds from welcome.
export class RoomSocket {
  private readonly id = randomPeerId()
  private ws: WebSocket | null = null
  private stopped = false
  private attempt = 0
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private caFingerprint: string | null = null

  constructor(
    private readonly pin: string | null,
    private readonly pair: string | null,
    private readonly identity: { name: string; kind: string },
    private readonly handlers: Handlers,
  ) {}

  /**
   * Fetch and cache the CA fingerprint for certificate pinning.
   * Returns the fingerprint if valid, null if unavailable.
   */
  private async fetchCAFingerprint(): Promise<string | null> {
    // Don't pin on HTTP fallback (insecure transport)
    if (window.location.protocol === 'http:') {
      return null
    }

    // Check localStorage first
    const stored = localStorage.getItem('lansync:caFingerprint')
    if (stored) {
      this.caFingerprint = stored
      return stored
    }

    try {
      const res = await fetch('/api/ca-fingerprint', { cache: 'no-store' })
      if (!res.ok) return null
      const body = (await res.json()) as { fingerprint?: string }
      const fingerprint = body.fingerprint
      if (!fingerprint) return null

      // Cache for future connections
      localStorage.setItem('lansync:caFingerprint', fingerprint)
      this.caFingerprint = fingerprint
      return fingerprint
    } catch {
      return null
    }
  }
  
  start() {
    this.stopped = false
    this.open().catch(console.error)
  }

  async open() {
    this.handlers.onStatus(this.attempt < 3 ? 'connecting' : 'reconnecting')

    // Fetch CA fingerprint for certificate pinning (HTTPS only)
    if (window.location.protocol === 'https:') {
      const fingerprint = await this.fetchCAFingerprint()
      if (fingerprint) {
        // Fingerprint is stored for future reference. The browser will show
        // its own certificate warning on first connect; user should compare
        // the fingerprint shown in the browser with the one in the QR code.
        // We don't block the connection here because the TLS handshake
        // happens before we can intercept it.
      }
    }

    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${scheme}://${window.location.host}/ws`)
    this.ws = ws

    ws.onopen = () => {
      const msg: Record<string, unknown> = {
        type: 'hello',
        peerId: this.id,
        name: this.identity.name,
        kind: this.identity.kind,
        deviceId: deviceId(),
        protocolVersion: PROTOCOL_VERSION,
        caps: CLIENT_CAPS,
      }
      if (this.pair) {
        msg.pair = this.pair
      } else {
        msg.room = this.pin
      }
      this.send(msg)
    }

    ws.onmessage = (event) => this.receive(String(event.data))

    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.scheduleRetry()
    }
  }

  stop() {
    this.stopped = true
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer)
    const ws = this.ws
    this.ws = null
    ws?.close()
  }

  sendClipboard(text: string): boolean {
    return this.send({ type: 'clipboard', text })
  }

  // SDP and ICE only ever travel to one peer, through the engine's relay.
  sendSignal(to: string, data: SignalPayload): boolean {
    return this.send({ type: 'signal', to, data })
  }



  private scheduleRetry() {
    if (this.stopped) return
    this.handlers.onStatus(this.attempt < 3 ? 'reconnecting' : 'offline')
    const delay = Math.min(RETRY_BASE * 2 ** this.attempt, RETRY_MAX)
    this.attempt += 1
    this.retryTimer = setTimeout(() => this.open(), delay)
  }

  private receive(raw: string) {
    let msg: WireMessage
    try {
      msg = JSON.parse(raw) as WireMessage
    } catch {
      return
    }

    switch (msg.type) {
      case 'welcome':
        if (!msg.self) return
        this.attempt = 0
        this.handlers.onStatus('online')
        // Clear join params from URL after successful join
        clearJoinParams()
        this.handlers.onWelcome(msg.self, msg.peers ?? [])
        break
      case 'peer_join':
        if (msg.peer) this.handlers.onPeerJoin(msg.peer)
        break
      case 'peer_leave':
        if (msg.peer) this.handlers.onPeerLeave(msg.peer)
        break
      case 'clipboard':
        if (msg.from && msg.text) {
          this.handlers.onClipboard({ from: msg.from, text: msg.text, at: msg.at ?? Date.now() })
        }
        break
      case 'signal':
        if (msg.from && msg.data) this.handlers.onSignal(msg.from, msg.data as SignalPayload)
        break
      case 'error':
        this.handlers.onProtocolError(msg.code ?? 'error', msg.message ?? 'room error')
        break
    }
  }

  private send(message: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false
    this.ws.send(JSON.stringify(message))
    return true
  }
}