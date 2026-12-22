// Read-only HTTP surface exposed by the Go engine.

export interface PeerInfo {
  id: string
  name: string
  kind: string
  addr?: string
  source?: 'lan' | 'browser'
  deviceId?: string
  caps?: string[]
  protocolVersion?: number
}

export interface PeersResponse {
  self: PeerInfo
  peers: PeerInfo[]
}

export async function fetchPeers(): Promise<PeersResponse> {
  const res = await fetch('/api/peers', { cache: 'no-store' })
  if (!res.ok) throw new Error(`GET /api/peers: ${res.status}`)
  return (await res.json()) as PeersResponse
}

// The engine only answers with the PIN on the host machine; any other device
// gets 403, which is how the UI knows it must ask for the room PIN. The
// primary address lets the host build a pairing link a phone can open.
export interface RoomInfo {
  pin: string
  primary?: string
  pair?: string
}

export async function fetchRoomPin(): Promise<RoomInfo | null> {
  const res = await fetch('/api/room', { cache: 'no-store' })
  if (res.status === 403) return null
  if (!res.ok) throw new Error(`GET /api/room: ${res.status}`)
  const body = (await res.json()) as { pin?: string; primary?: string; pair?: string }
  return body.pin ? { pin: body.pin, primary: body.primary, pair: body.pair } : null
}

// Rotate the room PIN from the host machine. Every peer is disconnected and
// the old PIN and pair token stop working immediately.
export async function rotatePin(): Promise<string> {
  const res = await fetch('/api/room/rotate-pin', { cache: 'no-store', method: 'POST' })
  let body: { pin?: string; error?: string } = {}
  try {
    body = (await res.json()) as { pin?: string; error?: string }
  } catch {
    // Non-JSON error body falls through to the status message below.
  }
  if (!res.ok) throw new Error(body.error || `POST /api/room/rotate-pin: ${res.status}`)
  if (!body.pin || !/^\d{4,8}$/.test(body.pin)) throw new Error('No valid PIN in response')
  return body.pin
}

// Fetch a new one-time pairing token from the engine (host only).
export async function fetchPairToken(): Promise<string> {
  const res = await fetch('/api/pair', { cache: 'no-store', method: 'GET' })
  if (!res.ok) throw new Error(`GET /api/pair: ${res.status}`)
  const body = (await res.json()) as { token?: string }
  if (!body.token) throw new Error('No pair token in response')
  return body.token
}

// Fetch the CA fingerprint for certificate pinning verification.
export async function fetchCAFingerprint(): Promise<string> {
  const res = await fetch('/api/ca-fingerprint', { cache: 'no-store' })
  if (!res.ok) throw new Error(`GET /api/ca-fingerprint: ${res.status}`)
  const body = (await res.json()) as { fingerprint?: string }
  if (!body.fingerprint) throw new Error('No CA fingerprint in response')
  return body.fingerprint
}