// Read-only HTTP surface exposed by the Go engine.

export interface PeerInfo {
  id: string
  name: string
  kind: string
  addr?: string
  source?: 'lan' | 'browser'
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
}

export async function fetchRoomPin(): Promise<RoomInfo | null> {
  const res = await fetch('/api/room', { cache: 'no-store' })
  if (res.status === 403) return null
  if (!res.ok) throw new Error(`GET /api/room: ${res.status}`)
  const body = (await res.json()) as { pin?: string; primary?: string }
  return body.pin ? { pin: body.pin, primary: body.primary } : null
}
