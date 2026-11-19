import type { PeerInfo } from './api'

// Matches security.NormalizePin on the engine: 4-8 ASCII digits.
const PIN_RE = /^\d{4,8}$/
// Matches clipboardLimit in the Go hub.
export const CLIP_BYTES = 32 * 1024
const PING_EVERY = 5_000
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

export function readPinFromUrl(): string | null {
  const pin = new URLSearchParams(window.location.search).get('pin')?.trim() ?? ''
  return isPin(pin) ? pin : null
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
}

interface Handlers {
  onStatus: (status: ConnStatus) => void
  onWelcome: (self: PeerInfo, peers: PeerInfo[]) => void
  onPeerJoin: (peer: PeerInfo) => void
  onPeerLeave: (peer: PeerInfo) => void
  onClipboard: (clip: { from: string; text: string; at: number }) => void
  onRtt: (ms: number) => void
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
  private pingTimer: ReturnType<typeof setInterval> | undefined
  private pingSentAt = 0

  constructor(
    private readonly pin: string,
    private readonly identity: { name: string; kind: string },
    private readonly handlers: Handlers,
  ) {}

  start() {
    this.stopped = false
    this.open()
  }

  stop() {
    this.stopped = true
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer)
    this.stopPing()
    const ws = this.ws
    this.ws = null
    ws?.close()
  }

  sendClipboard(text: string): boolean {
    return this.send({ type: 'clipboard', text })
  }

  private open() {
    this.handlers.onStatus(this.attempt < 3 ? 'connecting' : 'reconnecting')

    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${scheme}://${window.location.host}/ws`)
    this.ws = ws

    ws.onopen = () => {
      this.send({
        type: 'hello',
        room: this.pin,
        peerId: this.id,
        name: this.identity.name,
        kind: this.identity.kind,
      })
    }

    ws.onmessage = (event) => this.receive(String(event.data))

    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.stopPing()
      this.scheduleRetry()
    }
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
        this.handlers.onWelcome(msg.self, msg.peers ?? [])
        this.startPing()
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
      case 'pong':
        if (this.pingSentAt > 0) {
          const rtt = Math.round(performance.now() - this.pingSentAt)
          this.pingSentAt = 0
          this.handlers.onRtt(rtt)
        }
        break
      case 'error':
        this.handlers.onProtocolError(msg.code ?? 'error', msg.message ?? 'room error')
        break
    }
  }

  private startPing() {
    this.stopPing()
    const ping = () => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
      this.pingSentAt = performance.now()
      this.send({ type: 'ping' })
    }
    ping()
    this.pingTimer = setInterval(ping, PING_EVERY)
  }

  private stopPing() {
    if (this.pingTimer !== undefined) clearInterval(this.pingTimer)
    this.pingTimer = undefined
    this.pingSentAt = 0
  }

  private send(message: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false
    this.ws.send(JSON.stringify(message))
    return true
  }
}
