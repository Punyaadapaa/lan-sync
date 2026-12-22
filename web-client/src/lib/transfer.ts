import { Sha256 } from './sha256'

export const CHUNK_SIZE = 64 * 1024
// Max bytes queued in the DataChannel before we wait for the buffer to drain.
const HIGH_WATER = 8 * CHUNK_SIZE
const CONNECT_TIMEOUT = 15_000
const ACK_TIMEOUT = 30_000
// No bytes moved for this long means the peer closed without a clean close event.
const STALL_TIMEOUT = 20_000
const STALL_CHECK = 3_000
const DONE_LIMIT = 20
const EMIT_GAP = 80
// Receiver must approve an incoming file within this window or it is declined.
const ACCEPT_TIMEOUT = 60_000
// Without File System Access streaming, chunks live in RAM until the end.
export const BLOB_MAX_BYTES = 500 * 1024 * 1024

// Minimal shape of showSaveFilePicker, which is not in the standard DOM lib.
interface FileSystemWritable {
  write(data: BufferSource): Promise<void>
  close(): Promise<void>
  abort?(): Promise<void>
}
type SaveFilePicker = (options: { suggestedName?: string }) => Promise<{
  createWritable(): Promise<FileSystemWritable>
}>

export function supportsDiskStreaming(): boolean {
  return typeof window !== 'undefined' && 'showSaveFilePicker' in window
}

export type TransferDirection = 'send' | 'receive'
export type TransferState =
  | 'queued'
  | 'connecting'
  | 'pending'
  | 'sending'
  | 'receiving'
  | 'verifying'
  | 'verified'
  | 'failed'
  | 'canceled'

export interface Transfer {
  id: string
  direction: TransferDirection
  name: string
  size: number
  peerId: string
  peerName: string
  state: TransferState
  bytes: number
  speed: number
  hash?: string
  error?: string
  url?: string
  at: number
}

export function isActive(state: TransferState): boolean {
  return (
    state === 'queued' ||
    state === 'connecting' ||
    state === 'pending' ||
    state === 'sending' ||
    state === 'receiving' ||
    state === 'verifying'
  )
}

export function transferPercent(t: Transfer): number {
  return t.size === 0 ? (t.state === 'verified' ? 100 : 0) : Math.min(100, Math.round((t.bytes / t.size) * 100))
}

// Signaling goes through the room socket; server relays it to the target peer only.
export interface SignalPayload {
  k: 'offer' | 'answer' | 'ice'
  conn: string
  sdp?: string
  candidate?: RTCIceCandidateInit
}

interface Handlers {
  onChange: (transfers: Transfer[], chunksSent: number) => void
  onSignal: (to: string, data: SignalPayload) => boolean
  onNotice: (message: string) => void
}

interface Job {
  id: string
  file: File
}

interface OutLink {
  conn: string
  peerId: string
  pc: RTCPeerConnection
  channel: RTCDataChannel
  remoteSet: boolean
  ice: RTCIceCandidateInit[]
  queue: Job[]
  pumping: boolean
  closed: boolean
  timer?: ReturnType<typeof setTimeout>
}

interface InLink {
  conn: string
  peerId: string
  pc: RTCPeerConnection
  remoteSet: boolean
  ice: RTCIceCandidateInit[]
  channel?: RTCDataChannel
  pending?: { id: string; timer: ReturnType<typeof setTimeout> }
  current: {
    id: string
    hash: Sha256
    parts: BlobPart[]
    writer: FileSystemWritable | null
    writes: Promise<void>
    writeError?: unknown
  } | null
  closed: boolean
}

const message = (err: unknown) => (err instanceof Error ? err.message : 'unknown error')

// One RTCPeerConnection per direction, keyed by conn id.
// Only the sender offers, so two devices sending to each other never conflict.
// One file at a time per channel: JSON = control, binary = data.
export class TransferManager {
  private readonly transfers = new Map<string, Transfer>()
  private order: string[] = []
  private readonly starts = new Map<string, number>()
  // Timestamp of the last byte moved; used by the stall watchdog.
  private readonly moved = new Map<string, number>()
  private readonly acks = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly acceptWaits = new Map<string, { finish: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> }>()
  private readonly names = new Map<string, string>()
  private readonly out = new Map<string, OutLink>()
  private readonly outByPeer = new Map<string, OutLink>()
  private readonly inc = new Map<string, InLink>()
  private readonly prefix = Math.random().toString(36).slice(2, 10)
  private seq = 0
  private connSeq = 0
  private chunksSent = 0
  private running = true
  private lastEmit = 0
  private emitTimer: ReturnType<typeof setTimeout> | undefined
  private readonly watchdog: ReturnType<typeof setInterval>

  constructor(private readonly handlers: Handlers) {
    this.watchdog = setInterval(() => this.checkStalls(), STALL_CHECK)
  }

  setPeers(peers: { id: string; name: string }[]) {
    this.names.clear()
    for (const peer of peers) this.names.set(peer.id, peer.name)
  }

  sendFiles(peerId: string, files: File[]): string | null {
    if (!this.running) return 'The room link is closed.'
    if (!this.names.has(peerId)) return 'That device has left the room.'
    if (!files.length) return 'No files selected.'

    let link: OutLink
    try {
      link = this.ensureLink(peerId)
    } catch {
      return 'This browser cannot open a direct link.'
    }

    for (const file of files) {
      const id = `${this.prefix}:${++this.seq}`
      const transfer: Transfer = {
        id,
        direction: 'send',
        name: file.name || 'file',
        size: file.size,
        peerId,
        peerName: this.names.get(peerId) ?? 'Peer',
        state: 'queued',
        bytes: 0,
        speed: 0,
        at: Date.now(),
      }
      this.transfers.set(id, transfer)
      this.order.push(id)
      link.queue.push({ id, file })
    }

    this.emit(true)
    if (link.channel.readyState === 'open') void this.pump(link)
    return null
  }

  cancel(id: string) {
    const t = this.transfers.get(id)
    if (!t || !isActive(t.state)) return

    if (t.direction === 'send') {
      const link = this.outByPeer.get(t.peerId)
      if (link) {
        link.queue = link.queue.filter((job) => job.id !== id)
        if (link.channel.readyState === 'open') this.post(link.channel, { k: 'cancel', id })
      }
    } else {
      const link = [...this.inc.values()].find((l) => l.current?.id === id || l.pending?.id === id)
      if (link?.pending?.id === id) {
        this.rejectIncoming(id, 'Canceled.', 'canceled')
        return
      }
      if (link) {
        if (link.channel?.readyState === 'open') this.post(link.channel, { k: 'cancel', id })
        if (link.current?.id === id) {
          link.current.parts.length = 0
          if (link.current.writer) void link.current.writer.abort?.().catch(() => undefined)
          link.current = null
        }
      }
    }

    this.settle(t, 'canceled', 'Canceled.')
  }

  dismiss(id: string) {
    const t = this.transfers.get(id)
    if (!t || isActive(t.state)) return
    this.remove(id)
    this.emit(true)
  }

  // Receiver approval for an incoming file. Picking the save target happens
  // here so the browser still sees a user gesture when opening the picker.
  async acceptTransfer(id: string): Promise<void> {
    const t = this.transfers.get(id)
    if (!t || t.direction !== 'receive' || t.state !== 'pending') return
    const link = [...this.inc.values()].find((l) => l.pending?.id === id)
    if (!link || !link.pending || !link.channel) return
    clearTimeout(link.pending.timer)
    link.pending = undefined

    let writer: FileSystemWritable | null = null
    if (supportsDiskStreaming()) {
      try {
        const picker = (window as unknown as { showSaveFilePicker: SaveFilePicker }).showSaveFilePicker
        const handle = await picker({ suggestedName: t.name })
        writer = await handle.createWritable()
      } catch {
        this.post(link.channel, { k: 'reject', id, reason: 'Declined.' })
        this.settle(t, 'canceled', 'Declined.')
        this.emit(true)
        return
      }
    } else if (t.size > BLOB_MAX_BYTES) {
      const reason = 'File is larger than the 500 MB in-memory limit of this browser.'
      this.post(link.channel, { k: 'reject', id, reason })
      this.settle(t, 'failed', reason)
      this.handlers.onNotice('File too large for this browser. Use Chrome or Edge for disk streaming.')
      this.emit(true)
      return
    }

    link.current = { id, hash: new Sha256(), parts: [], writer, writes: Promise.resolve() }
    t.state = 'receiving'
    this.starts.set(id, Date.now())
    this.moved.set(id, Date.now())
    this.post(link.channel, { k: 'accept', id })
    this.emit(true)
  }

  rejectTransfer(id: string) {
    this.rejectIncoming(id, 'Declined.', 'canceled')
  }

  stop() {
    this.running = false
    clearInterval(this.watchdog)
    if (this.emitTimer !== undefined) clearTimeout(this.emitTimer)
    for (const timer of this.acks.values()) clearTimeout(timer)
    this.acks.clear()
    for (const wait of this.acceptWaits.values()) {
      clearTimeout(wait.timer)
      wait.finish(false)
    }
    this.acceptWaits.clear()

    for (const link of this.out.values()) this.closeOut(link)
    for (const link of this.inc.values()) this.closeIn(link)
    this.out.clear()
    this.outByPeer.clear()
    this.inc.clear()

    for (const id of [...this.transfers.keys()]) this.remove(id)
    this.handlers.onChange([], 0)
  }

  async handleSignal(from: string, data: SignalPayload) {
    if (!this.running || !data || typeof data.conn !== 'string') return
    try {
      if (data.k === 'offer') await this.acceptOffer(from, data)
      else if (data.k === 'answer') await this.acceptAnswer(data)
      else if (data.k === 'ice') await this.acceptIce(data)
    } catch (err) {
      this.handlers.onNotice(`Direct link failed: ${message(err)}`)
    }
  }

  // --- outgoing -----------------------------------------------------------

  private ensureLink(peerId: string): OutLink {
    const current = this.outByPeer.get(peerId)
    if (current && !current.closed && current.channel.readyState !== 'closed') return current
    if (current) this.closeOut(current)

    const pc = new RTCPeerConnection({ iceServers: [] })
    const conn = `${this.prefix}:c${++this.connSeq}`
    const channel = pc.createDataChannel('lansync', { ordered: true })
    const link: OutLink = {
      conn,
      peerId,
      pc,
      channel,
      remoteSet: false,
      ice: [],
      queue: [],
      pumping: false,
      closed: false,
    }
    this.out.set(conn, link)
    this.outByPeer.set(peerId, link)

    channel.binaryType = 'arraybuffer'
    channel.onopen = () => {
      if (link.timer !== undefined) clearTimeout(link.timer)
      link.timer = undefined
      void this.pump(link)
    }
    channel.onmessage = (event) => {
      if (typeof event.data === 'string') this.handleControl(link.peerId, event.data)
    }
    channel.onclose = () => {
      if (link.closed) return
      this.closeOut(link)
      this.failPeer(link.peerId, 'The direct link closed.')
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.handlers.onSignal(peerId, { k: 'ice', conn, candidate: event.candidate.toJSON() })
      }
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') this.failPeer(peerId, 'The direct link failed.')
    }

    link.timer = setTimeout(() => this.failPeer(peerId, 'The direct link timed out.'), CONNECT_TIMEOUT)

    void (async () => {
      try {
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)
        if (!this.handlers.onSignal(peerId, { k: 'offer', conn, sdp: offer.sdp })) {
          this.failPeer(peerId, 'Not connected to the room.')
        }
      } catch {
        this.failPeer(peerId, 'This browser could not open a direct link.')
      }
    })()

    return link
  }

  private async pump(link: OutLink) {
    if (link.pumping || !this.running) return
    if (link.channel.readyState !== 'open') return
    link.pumping = true
    try {
      while (link.queue.length && this.running && link.channel.readyState === 'open') {
        const job = link.queue.shift()
        if (!job) break
        await this.sendOne(link, job)
      }
    } finally {
      link.pumping = false
    }
  }

  private async sendOne(link: OutLink, job: Job) {
    const t = this.transfers.get(job.id)
    if (!t || !isActive(t.state)) return
    const channel = link.channel

    t.state = 'sending'
    this.starts.set(t.id, Date.now())
    this.moved.set(t.id, Date.now())
    this.emit(true)
    this.post(channel, { k: 'file', id: t.id, name: t.name, size: t.size })

    const accepted = await this.waitAccept(t)
    if (!accepted || this.halted(t)) return

    const hash = new Sha256()
    let offset = 0
    while (offset < job.file.size) {
      if (this.halted(t) || channel.readyState !== 'open') return
      await this.waitForDrain(channel, t)
      if (this.halted(t)) return

      const end = Math.min(offset + CHUNK_SIZE, job.file.size)
      const buffer = await job.file.slice(offset, end).arrayBuffer()
      const bytes = new Uint8Array(buffer)
      hash.update(bytes)
      try {
        channel.send(buffer)
      } catch {
        this.settle(t, 'failed', 'The direct link closed.')
        return
      }
      offset = end
      this.chunksSent += 1
      t.bytes = offset
      t.speed = this.rate(t)
      this.moved.set(t.id, Date.now())
      this.emit()
    }

    t.hash = hash.digest()
    t.state = 'verifying'
    t.speed = 0
    this.post(channel, { k: 'done', id: t.id })
    this.emit(true)

    this.acks.set(
      t.id,
      setTimeout(() => {
        this.acks.delete(t.id)
        const current = this.transfers.get(t.id)
        if (current?.state === 'verifying') this.settle(current, 'failed', 'No checksum reply from the receiver.')
      }, ACK_TIMEOUT),
    )
  }

  // The sender waits here until the receiver accepts or declines the file.
  private waitAccept(t: Transfer): Promise<boolean> {
    return new Promise((resolve) => {
      const finish = (ok: boolean) => {
        const entry = this.acceptWaits.get(t.id)
        if (!entry || entry.finish !== finish) return
        this.acceptWaits.delete(t.id)
        clearTimeout(entry.timer)
        resolve(ok)
      }
      const timer = setTimeout(() => {
        if (!this.acceptWaits.has(t.id)) return
        this.settle(t, 'failed', 'The receiver did not respond.')
        const link = this.outByPeer.get(t.peerId)
        if (link) this.post(link.channel, { k: 'cancel', id: t.id })
      }, ACCEPT_TIMEOUT)
      this.acceptWaits.set(t.id, { finish, timer })
    })
  }

  private async waitForDrain(channel: RTCDataChannel, t: Transfer) {
    while (channel.readyState === 'open' && channel.bufferedAmount > HIGH_WATER) {
      if (this.halted(t)) return
      await new Promise((resolve) => setTimeout(resolve, 15))
    }
  }

  private halted(t: Transfer): boolean {
    return !this.running || !isActive(t.state)
  }

  private handleControl(peerId: string, raw: string) {
    let msg: { k?: string; id?: string; sha?: string; error?: string; reason?: string }
    try {
      msg = JSON.parse(raw) as typeof msg
    } catch {
      return
    }
    const t = msg.id ? this.transfers.get(msg.id) : undefined
    if (!t || t.direction !== 'send' || t.peerId !== peerId) return

    if (msg.k === 'accept') {
      this.acceptWaits.get(t.id)?.finish(true)
      return
    }
    if (msg.k === 'reject') {
      const wait = this.acceptWaits.get(t.id)
      if (wait) wait.finish(false)
      if (msg.reason) this.settle(t, 'failed', msg.reason)
      else this.settle(t, 'canceled', 'The receiver declined.')
      return
    }

    if (msg.k === 'ok') {
      const ack = this.acks.get(t.id)
      if (ack !== undefined) clearTimeout(ack)
      this.acks.delete(t.id)
      if (msg.sha && t.hash && msg.sha !== t.hash) {
        this.settle(t, 'failed', 'Checksum mismatch.')
        return
      }
      t.bytes = t.size
      this.settle(t, 'verified')
      this.handlers.onNotice(`Delivered ${t.name}`)
    } else if (msg.k === 'bad') {
      this.settle(t, 'failed', msg.error || 'The receiver rejected the file.')
    } else if (msg.k === 'cancel') {
      this.settle(t, 'canceled', 'The receiver canceled.')
    }
  }

  private failPeer(peerId: string, error: string) {
    if (!this.running) return
    const link = this.outByPeer.get(peerId)
    if (link) this.closeOut(link)
    for (const t of this.transfers.values()) {
      if (t.peerId === peerId && t.direction === 'send' && isActive(t.state)) {
        this.settle(t, 'failed', error)
      }
    }
  }

  private closeOut(link: OutLink) {
    if (link.closed) return
    link.closed = true
    if (link.timer !== undefined) clearTimeout(link.timer)
    link.timer = undefined
    this.out.delete(link.conn)
    if (this.outByPeer.get(link.peerId) === link) this.outByPeer.delete(link.peerId)
    link.channel.onopen = null
    link.channel.onmessage = null
    link.channel.onclose = null
    link.pc.onicecandidate = null
    link.pc.onconnectionstatechange = null
    try {
      link.channel.close()
      link.pc.close()
    } catch {
      // already closed
    }
  }

  // --- incoming -----------------------------------------------------------

  private async acceptOffer(from: string, data: SignalPayload) {
    if (!data.sdp) return
    const existing = this.inc.get(data.conn)
    if (existing) this.closeIn(existing)

    const pc = new RTCPeerConnection({ iceServers: [] })
    const link: InLink = {
      conn: data.conn,
      peerId: from,
      pc,
      remoteSet: false,
      ice: [],
      current: null,
      closed: false,
    }
    this.inc.set(data.conn, link)

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.handlers.onSignal(from, { k: 'ice', conn: data.conn, candidate: event.candidate.toJSON() })
      }
    }
    pc.ondatachannel = (event) => this.bindIncoming(link, event.channel)
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') this.closeIn(link)
    }

    await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp })
    link.remoteSet = true
    await this.flushIce(link)

    const answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)
    this.handlers.onSignal(from, { k: 'answer', conn: data.conn, sdp: answer.sdp })
  }

  private bindIncoming(link: InLink, channel: RTCDataChannel) {
    link.channel = channel
    channel.binaryType = 'arraybuffer'
    channel.onmessage = (event) => this.handleIncoming(link, event.data)
    channel.onerror = () => this.closeIn(link)
    channel.onclose = () => this.closeIn(link)
  }

  private handleIncoming(link: InLink, data: unknown) {
    if (typeof data === 'string') {
      let msg: { k?: string; id?: string; name?: string; size?: number; reason?: string }
      try {
        msg = JSON.parse(data) as typeof msg
      } catch {
        return
      }
      if (msg.k === 'file') this.offerReceive(link, msg)
      else if (msg.k === 'done' && msg.id) void this.finishReceive(link, msg.id)
      else if (msg.k === 'cancel' && msg.id) {
        const current = link.current?.id === msg.id ? link.current : null
        if (current) {
          const t = this.transfers.get(msg.id)
          current.parts.length = 0
          if (current.writer) void current.writer.abort?.().catch(() => undefined)
          link.current = null
          if (t && isActive(t.state)) this.settle(t, 'canceled', 'The sender canceled.')
        } else if (link.pending?.id === msg.id) {
          clearTimeout(link.pending.timer)
          link.pending = undefined
          const t = this.transfers.get(msg.id)
          if (t && t.state === 'pending') this.settle(t, 'canceled', 'The sender canceled.')
        }
      }
      return
    }

    if (!(data instanceof ArrayBuffer)) return
    const current = link.current
    if (!current) return
    const bytes = new Uint8Array(data)
    current.hash.update(bytes)
    if (current.writer) {
      const writer = current.writer
      const chunk = data
      current.writes = current.writes.then(() =>
        writer.write(chunk).catch((err) => {
          current.writeError = err
        }),
      )
    } else {
      current.parts.push(data)
    }
    const t = this.transfers.get(current.id)
    if (t) {
      t.bytes += data.byteLength
      t.speed = this.rate(t)
      this.moved.set(t.id, Date.now())
      this.emit()
    }
  }

  // The receiver never starts until the user approves the file.
  private offerReceive(link: InLink, msg: { id?: string; name?: string; size?: number }) {
    if (!msg.id || link.current || link.pending || this.transfers.has(msg.id)) return
    const t: Transfer = {
      id: msg.id,
      direction: 'receive',
      name: (msg.name || 'file').slice(0, 255),
      size: Math.max(0, Number(msg.size) || 0),
      peerId: link.peerId,
      peerName: this.names.get(link.peerId) ?? 'Peer',
      state: 'pending',
      bytes: 0,
      speed: 0,
      at: Date.now(),
    }
    this.transfers.set(t.id, t)
    this.order.push(t.id)
    const timer = setTimeout(() => this.rejectIncoming(t.id, 'Not accepted in time.', 'failed'), ACCEPT_TIMEOUT)
    link.pending = { id: t.id, timer }
    this.emit(true)
  }

  private rejectIncoming(id: string, reason: string, state: 'failed' | 'canceled') {
    const link = [...this.inc.values()].find((l) => l.pending?.id === id)
    if (!link || !link.pending) return
    clearTimeout(link.pending.timer)
    link.pending = undefined
    this.post(link.channel, { k: 'reject', id, reason })
    const t = this.transfers.get(id)
    if (t && t.state === 'pending') this.settle(t, state, reason)
  }

  private async finishReceive(link: InLink, id: string) {
    const current = link.current
    if (!current || current.id !== id) return
    const t = this.transfers.get(id)
    if (!t) return
    link.current = null
    t.state = 'verifying'
    t.speed = 0
    this.emit(true)

    await current.writes
    if (current.writeError) {
      if (current.writer) await current.writer.abort?.().catch(() => undefined)
      this.post(link.channel, { k: 'bad', id, error: 'Could not write the file to disk.' })
      this.settle(t, 'failed', 'Could not write the file to disk.')
      return
    }
    t.hash = current.hash.digest()

    if (current.writer) {
      try {
        await current.writer.close()
      } catch {
        this.post(link.channel, { k: 'bad', id, error: 'Could not finish writing the file.' })
        this.settle(t, 'failed', 'Could not finish writing the file.')
        return
      }
      t.bytes = t.size
      this.post(link.channel, { k: 'ok', id, sha: t.hash })
      this.settle(t, 'verified')
      this.handlers.onNotice(`Saved ${t.name}`)
      return
    }

    // Force octet-stream so a peer's declared MIME type can never cause the blob URL to render in the browser.
    const blob = new Blob(current.parts, { type: 'application/octet-stream' })
    current.parts.length = 0
    t.url = URL.createObjectURL(blob)
    t.bytes = t.size
    this.post(link.channel, { k: 'ok', id, sha: t.hash })
    this.settle(t, 'verified')
    this.handlers.onNotice(`Received ${t.name}`)
  }

  private async acceptAnswer(data: SignalPayload) {
    const link = this.out.get(data.conn)
    if (!link || !data.sdp) return
    await link.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp })
    link.remoteSet = true
    await this.flushIce(link)
  }

  private async acceptIce(data: SignalPayload) {
    if (!data.candidate) return
    const outgoing = this.out.get(data.conn)
    if (outgoing) {
      if (outgoing.remoteSet) await outgoing.pc.addIceCandidate(data.candidate)
      else outgoing.ice.push(data.candidate)
      return
    }
    const incoming = this.inc.get(data.conn)
    if (!incoming) return
    if (incoming.remoteSet) await incoming.pc.addIceCandidate(data.candidate)
    else incoming.ice.push(data.candidate)
  }

  private async flushIce(link: OutLink | InLink) {
    const pending = link.ice.splice(0)
    for (const candidate of pending) await link.pc.addIceCandidate(candidate)
  }

  private closeIn(link: InLink) {
    if (link.closed) return
    link.closed = true
    if (link.pending) {
      clearTimeout(link.pending.timer)
      const t = this.transfers.get(link.pending.id)
      link.pending = undefined
      if (t && t.state === 'pending') this.settle(t, 'failed', 'The direct link closed.')
    }
    if (link.current) {
      const t = this.transfers.get(link.current.id)
      link.current.parts.length = 0
      if (link.current.writer) void link.current.writer.abort?.().catch(() => undefined)
      link.current = null
      if (t && isActive(t.state)) this.settle(t, 'failed', 'The direct link closed.')
    }
    this.inc.delete(link.conn)
    link.pc.onicecandidate = null
    link.pc.ondatachannel = null
    link.pc.onconnectionstatechange = null
    if (link.channel) {
      link.channel.onmessage = null
      link.channel.onerror = null
      link.channel.onclose = null
    }
    try {
      link.pc.close()
    } catch {
      // already closed
    }
  }

  // --- state --------------------------------------------------------------

  private settle(t: Transfer, state: TransferState, error?: string) {
    t.state = state
    t.speed = 0
    if (error) t.error = error
    const ack = this.acks.get(t.id)
    if (ack !== undefined) clearTimeout(ack)
    this.acks.delete(t.id)
    const wait = this.acceptWaits.get(t.id)
    if (wait) wait.finish(false)
    this.trim()
    this.emit(true)
  }

  private remove(id: string) {
    const t = this.transfers.get(id)
    if (!t) return
    if (t.url) URL.revokeObjectURL(t.url)
    this.transfers.delete(id)
    this.starts.delete(id)
    this.moved.delete(id)
    this.order = this.order.filter((item) => item !== id)
  }

  private trim() {
    let done = 0
    for (const t of this.transfers.values()) if (!isActive(t.state)) done += 1
    for (const id of [...this.order]) {
      if (done <= DONE_LIMIT) break
      const t = this.transfers.get(id)
      if (t && !isActive(t.state)) {
        this.remove(id)
        done -= 1
      }
    }
  }

  private checkStalls() {
    if (!this.running) return
    const now = Date.now()
    for (const t of this.transfers.values()) {
      if (t.state !== 'sending' && t.state !== 'receiving') continue
      if (now - (this.moved.get(t.id) ?? t.at) > STALL_TIMEOUT) {
        this.settle(t, 'failed', 'The transfer stalled.')
      }
    }
  }

  private rate(t: Transfer): number {
    const started = this.starts.get(t.id)
    if (!started) return 0
    return t.bytes / Math.max(0.25, (Date.now() - started) / 1000)
  }

  private post(channel: RTCDataChannel | undefined, data: Record<string, unknown>) {
    if (!channel || channel.readyState !== 'open') return
    try {
      channel.send(JSON.stringify(data))
    } catch {
      // channel closed before send; the close handler will settle the transfer
    }
  }

  private emit(force = false) {
    if (!this.running) return
    const now = Date.now()
    if (!force && now - this.lastEmit < EMIT_GAP) {
      if (this.emitTimer === undefined) {
        this.emitTimer = setTimeout(() => {
          this.emitTimer = undefined
          this.emit(true)
        }, EMIT_GAP)
      }
      return
    }
    if (this.emitTimer !== undefined) {
      clearTimeout(this.emitTimer)
      this.emitTimer = undefined
    }
    this.lastEmit = now
    this.handlers.onChange([...this.transfers.values()], this.chunksSent)
  }
}
