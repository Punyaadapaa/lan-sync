import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { fetchPeers, fetchRoomPin, fetchCAFingerprint, rotatePin as rotateHostPin, type PeerInfo } from '@/lib/api'
import {
  RoomSocket,
  clipBytes,
  isPin,
  readPinFromUrl,
  readPairFromUrl,
  roomHash,
  thisDevice,
  CLIP_BYTES,
  type Clip,
  type ConnStatus,
} from '@/lib/room'
import { TransferManager, type SignalPayload, type Transfer } from '@/lib/transfer'
import { canResume } from '@/lib/partials'
import type { PartialRecord } from '@/lib/partials'

// 'required' means the engine answered 403: this device must be given the PIN.
// 'unreachable' means no engine answered; the dashboard stays visible rather
// than blocking the user behind a gate that cannot succeed.
export type PinState = 'resolving' | 'ready' | 'required' | 'unreachable'

const MAX_CLIPS = 50
const PEERS_POLL = 5_000
const LOOKUP_RETRY = 5_000

export function useRoom() {
  const [pinState, setPinState] = useState<PinState>('resolving')
  const [pin, setPin] = useState<string | null>(null)
  const [pair, setPair] = useState<string | null>(null)
  const [pinError, setPinError] = useState<string | null>(null)
  const [status, setStatus] = useState<ConnStatus>('connecting')
  const [self, setSelf] = useState<PeerInfo | null>(null)
  const [peers, setPeers] = useState<PeerInfo[]>([])
  const [lanPeers, setLanPeers] = useState<PeerInfo[]>([])
  const [host, setHost] = useState<PeerInfo | null>(null)
  const [isLocal, setIsLocal] = useState(false)
  const [primaryIp, setPrimaryIp] = useState<string | null>(null)
  const [clips, setClips] = useState<Clip[]>([])
  const [hash, setHash] = useState<string | null>(null)
  const [transfers, setTransfers] = useState<Transfer[]>([])
  const [partials, setPartials] = useState<PartialRecord[]>([])
  const [chunksSent, setChunksSent] = useState(0)

  const [identity] = useState(thisDevice)
  const socketRef = useRef<RoomSocket | null>(null)
  const managerRef = useRef<TransferManager | null>(null)
  const nameRef = useRef(new Map<string, string>())
  const clipSeq = useRef(0)

  // Resolve the room: ?pin= or ?pair= from a pairing link, else ask the engine (host
  // only). Remote devices without either land on the PIN gate.
  useEffect(() => {
    let cancelled = false
    let retry: ReturnType<typeof setTimeout> | undefined
    const urlPin = readPinFromUrl()
    const urlPair = readPairFromUrl()

    const resolve = async () => {
      try {
        const info = await fetchRoomPin()
        if (cancelled) return
        setIsLocal(info !== null)
        setPrimaryIp(info?.primary ?? null)
        if (urlPair) {
          setPair(urlPair)
          setPinState('ready')
        } else if (urlPin) {
          setPin(urlPin)
          setPinState('ready')
        } else if (info) {
          setPin(info.pin)
          setPinState('ready')
        } else {
          setPinState('required')
        }
      } catch {
        if (cancelled) return
        if (urlPair) {
          setPair(urlPair)
          setPinState('ready')
          return
        }
        if (urlPin) {
          setPin(urlPin)
          setPinState('ready')
          return
        }
        setPinState('unreachable')
        retry = setTimeout(resolve, LOOKUP_RETRY)
      }
    }

    void resolve()
    return () => {
      cancelled = true
      if (retry !== undefined) clearTimeout(retry)
    }
  }, [])

  useEffect(() => {
    const secret = pin ?? pair
    if (!secret) {
      setHash(null)
      return
    }
    let cancelled = false
    void roomHash(secret).then((value) => {
      if (!cancelled) setHash(value)
    })
    return () => {
      cancelled = true
    }
  }, [pin, pair])

  // Discovery and the engine's own identity come from HTTP; live browser peers
  // come from the socket. Both are needed, so they live in separate lists.
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const res = await fetchPeers()
        if (cancelled) return
        setHost(res.self)
        setLanPeers(res.peers.filter((p) => p.source === 'lan'))
      } catch {
        // Engine down: keep the last known list, the socket status says why.
      }
    }
    void load()
    const timer = setInterval(load, PEERS_POLL)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    const map = new Map<string, string>()
    if (self) map.set(self.id, self.name)
    for (const peer of peers) map.set(peer.id, peer.name)
    nameRef.current = map
  }, [self, peers])

  const handleClipboard = useCallback((msg: { from: string; text: string; at: number }) => {
    clipSeq.current += 1
    const clip: Clip = {
      id: `${msg.at}-${msg.from}-${clipSeq.current}`,
      text: msg.text,
      device: nameRef.current.get(msg.from) ?? 'Peer',
      at: msg.at,
      self: false,
    }
    setClips((prev) => [clip, ...prev].slice(0, MAX_CLIPS))
  }, [])

  const handleProtocolError = useCallback((code: string, message: string) => {
    if (code === 'bad_room') {
      setPin(null)
      setPair(null)
      setPinState('required')
      setPinError('That PIN or pair token does not match this room.')
      setStatus('offline')
      setSelf(null)
      setPeers([])
      return
    }
    if (code === 'rate_limited') {
      setPin(null)
      setPair(null)
      setPinState('required')
      setPinError('Too many PIN attempts. Please wait before trying again.')
      setStatus('offline')
      setSelf(null)
      setPeers([])
      return
    }
    toast.error(`Room error: ${message}`)
  }, [])

  useEffect(() => {
    const secret = pin ?? pair
    if (pinState !== 'ready' || !secret) return

    const manager = new TransferManager({
      onChange: (next, chunks) => {
        setTransfers(next)
        setChunksSent(chunks)
      },
      onSignal: (to: string, data: SignalPayload) => socketRef.current?.sendSignal(to, data) ?? false,
      onNotice: (message: string) => toast.success(message),
      onPartials: setPartials,
    })
    managerRef.current = manager

    const socket = new RoomSocket(pin, pair, identity, {
      onStatus: setStatus,
      onWelcome: (me, others) => {
        setSelf(me)
        setPeers(others)
      },
      onPeerJoin: (peer) => {
        setPeers((prev) => [...prev.filter((p) => p.id !== peer.id), peer])
      },
      onPeerLeave: (peer) => {
        setPeers((prev) => prev.filter((p) => p.id !== peer.id))
      },
      onClipboard: handleClipboard,
      onSignal: (from, data) => void manager.handleSignal(from, data),
      onProtocolError: handleProtocolError,
    })

    socketRef.current = socket
    socket.start()

    return () => {
      socket.stop()
      manager.stop()
      if (socketRef.current === socket) socketRef.current = null
      if (managerRef.current === manager) managerRef.current = null
    }
  }, [pin, pair, pinState, identity, handleClipboard, handleProtocolError])

  // Peer names are captured when a transfer starts or a file arrives.
  useEffect(() => {
    const roster = [...(self ? [self] : []), ...peers]
    managerRef.current?.setPeers(
      roster.map((p) => ({
        id: p.id,
        name: p.name,
        deviceId: p.deviceId ?? p.id,
        caps: p.caps,
      })),
    )
  }, [self, peers])

  const submitPin = useCallback((value: string) => {
    const clean = value.trim()
    if (!isPin(clean)) {
      setPinError('The PIN is 4 to 8 digits.')
      return false
    }
    setPinError(null)
    setStatus('connecting')
    setPin(clean)
    setPair(null)
    setPinState('ready')
    return true
  }, [])

  const sendClipboard = useCallback(
    (text: string): string | null => {
      const trimmed = text.trim()
      if (!trimmed) return 'Nothing to send.'
      if (clipBytes(trimmed) > CLIP_BYTES) return 'Clips are limited to 32 KiB.'
      if (!socketRef.current?.sendClipboard(trimmed)) return 'Not connected to the room.'

      clipSeq.current += 1
      const clip: Clip = {
        id: `self-${Date.now()}-${clipSeq.current}`,
        text: trimmed,
        device: self?.name ?? 'This device',
        at: Date.now(),
        self: true,
      }
      setClips((prev) => [clip, ...prev].slice(0, MAX_CLIPS))
      return null
    },
    [self],
  )

  const dismissClip = useCallback((id: string) => {
    setClips((prev) => prev.filter((clip) => clip.id !== id))
  }, [])

  const sendFiles = useCallback((peerId: string, files: File[]): string | null => {
    return managerRef.current?.sendFiles(peerId, files) ?? 'The room link is closed.'
  }, [])

  const cancelTransfer = useCallback((id: string, discard = false) => {
    managerRef.current?.cancel(id, discard)
  }, [])

  const removePartial = useCallback((key: string) => {
    void managerRef.current?.removePartial(key)
  }, [])

  const clearPartials = useCallback(() => {
    void managerRef.current?.clearPartials()
  }, [])

  const dismissTransfer = useCallback((id: string) => {
    managerRef.current?.dismiss(id)
  }, [])

  const acceptTransfer = useCallback((id: string, mode: 'resume' | 'restart' = 'resume') => {
    void managerRef.current?.acceptTransfer(id, mode)
  }, [])

  const rejectTransfer = useCallback((id: string) => {
    managerRef.current?.rejectTransfer(id)
  }, [])

  const retryBatch = useCallback((batchId: string) => {
    managerRef.current?.retryBatchFiles(batchId)
  }, [])

  // Host-only: the server persists the new PIN and kicks every peer, then the
  // socket effect reconnects this page with the new credential.
  const rotatePin = useCallback(async (): Promise<string> => {
    const next = await rotateHostPin()
    setPair(null)
    setPinError(null)
    setPeers([])
    setPin(next)
    setPinState('ready')
    setStatus('connecting')
    return next
  }, [])

  return {
    pinState,
    pin,
    pair,
    pinError,
    status,
    self,
    peers,
    lanPeers,
    host,
    isLocal,
    primaryIp,
    roomHash: hash,
    clips,
    transfers,
    partials,
    canResume: canResume(),
    chunksSent,
    submitPin,
    sendClipboard,
    dismissClip,
    sendFiles,
    cancelTransfer,
    removePartial,
    clearPartials,
    dismissTransfer,
    acceptTransfer,
    rejectTransfer,
    retryBatch,
    rotatePin,
  }
}