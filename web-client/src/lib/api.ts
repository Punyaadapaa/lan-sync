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
// gets 403, which is how the UI knows it must ask for the room PIN.
export async function fetchRoomPin(): Promise<string | null> {
  const res = await fetch('/api/room', { cache: 'no-store' })
  if (res.status === 403) return null
  if (!res.ok) throw new Error(`GET /api/room: ${res.status}`)
  const body = (await res.json()) as { pin?: string }
  return body.pin ?? null
}
