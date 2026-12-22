import { Sha256 } from './sha256'
import {
  BLOCK_SIZE,
  HASH_CHUNK,
  MAX_ACTIVE_PER_PEER,
  PROTOCOL_VERSION,
  acceptBlock,
  bitmapComplete,
  bitmapCreate,
  blockCountFor,
  completeCount,
  expandRuns,
  missingRuns,
  offerFrom,
  partialKey,
  savedBytes,
  validateBlockHashes,
  validateBitmap,
  validateFileOffer,
  isExpired,
  validateRuns,
  type BlockBitmap,
  type FileOffer,
} from './transferProtocol'
import {
  PartialWriter,
  canResume,
  clearPartialMeta,
  createOpfsPartial,
  ensurePermission,
  getOpfsPartial,
  getPartial,
  listPartials,
  partialBackend,
  pickSaveHandle,
  purgeExpiredPartials,
  removeOpfsPartial,
  removePartial,
  savePartial,
  truncateHandle,
  type FileHandleLike,
  type PartialRecord,
  type WritableStreamLike,
} from './partials'
import { hashBlob, hashBlobRange, hashFile } from './manifest'
import { partialName, stripPartSuffix } from './paths'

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
const BLOCK_WAIT = 30_000
const BLOCK_RETRIES = 2
// Without a persistent partial store, chunks live in RAM until the end.
export const BLOB_MAX_BYTES = 500 * 1024 * 1024

export function supportsDiskStreaming(): boolean {
  return typeof window !== 'undefined' && 'showSaveFilePicker' in window
}

export type TransferDirection = 'send' | 'receive'
export type TransferState =
  | 'queued'
  | 'preparing'
  | 'connecting'
  | 'pending'
  | 'sending'
  | 'receiving'
  | 'verifying'
  | 'verified'
  | 'interrupted'
  | 'failed'
  | 'canceled'

export interface ResumeInfo {
  key: string
  percent: number
  savedBytes: number
  updatedAt: number
}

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
  batchId?: string
  path?: string
  resume?: ResumeInfo
  savedPercent?: number
  opfsName?: string
}

export function isActive(state: TransferState): boolean {
  return (
    state === 'queued' ||
    state === 'preparing' ||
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

export interface PeerCap {
  id: string
  name: string
  deviceId?: string
  caps?: string[]
}

interface Handlers {
  onChange: (transfers: Transfer[], chunksSent: number) => void
  onSignal: (to: string, data: SignalPayload) => boolean
  onNotice: (message: string) => void
  onPartials?: (partials: PartialRecord[]) => void
}

interface Job {
  id: string
  file: File
  path?: string
  batchId?: string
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

interface InCurrentV2 {
  v2: true
  id: string
  offer: FileOffer
  key: string
  backend: 'fs' | 'opfs' | 'memory'
  handle: FileHandleLike | null
  opfsName?: string
  writer: PartialWriter | null
  parts: BlobPart[]
  hashes: string[]
  bitmap: BlockBitmap
  saved: number
  blockIndex: number
  blockOffset: number
  blockHash: Sha256 | null
  writes: Promise<void>
  writeError?: unknown
  retries: Map<number, number>
  received: number
}

interface InCurrentLegacy {
  v2: false
  id: string
  hash: Sha256
  parts: BlobPart[]
  writer: WritableStreamLike | null
  writes: Promise<void>
  writeError?: unknown
}

type InCurrent = InCurrentV2 | InCurrentLegacy

interface InPending {
  id: string
  timer: ReturnType<typeof setTimeout>
  legacy: boolean
  offer?: FileOffer
  resume?: PartialRecord
}

interface InLink {
  conn: string
  peerId: string
  pc: RTCPeerConnection
  remoteSet: boolean
  ice: RTCIceCandidateInit[]
  channel?: RTCDataChannel
  pending?: InPending
  current: InCurrent | null
  closed: boolean
}

const message = (err: unknown) => (err instanceof Error ? err.message : 'unknown error')

function randomId(): string {
  try {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 12)}`
  }
}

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
  private readonly needWaits = new Map<string, { finish: (runs: [number, number][] | null) => void; timer: ReturnType<typeof setTimeout> }>()
  private readonly blockWaits = new Map<string, { index: number; finish: (ok: 'ok' | 'miss' | 'fail') => void; timer: ReturnType<typeof setTimeout> }>()
  private readonly names = new Map<string, string>()
  private readonly deviceIds = new Map<string, string>()
  private readonly caps = new Map<string, Set<string>>()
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
    void this.purgePartials()
  }

  private async purgePartials() {
    try {
      const removed = await purgeExpiredPartials()
      if (removed > 0) await this.refreshPartials()
      else await this.refreshPartials()
    } catch {
      // IndexedDB unavailable; partials simply stay in memory for this tab.
    }
  }

  private async refreshPartials() {
    try {
      this.handlers.onPartials?.(await listPartials())
    } catch {
      // Partial list is best effort; transfers still work.
    }
  }

  setPeers(peers: PeerCap[]) {
    this.names.clear()
    this.deviceIds.clear()
    this.caps.clear()
    for (const peer of peers) {
      this.names.set(peer.id, peer.name)
      if (peer.deviceId) this.deviceIds.set(peer.id, peer.deviceId)
      this.caps.set(peer.id, new Set(peer.caps ?? []))
    }
  }

  private peerSupports(peerId: string, cap: string): boolean {
    return this.caps.get(peerId)?.has(cap) ?? false
  }

  sendFiles(peerId: string, files: File[], paths?: (string | undefined)[]): string | null {
    if (!this.running) return 'The room link is closed.'
    if (!this.names.has(peerId)) return 'That device has left the room.'
    if (!files.length) return 'No files selected.'
    if (files.length > 1000) return 'A batch can contain at most 1000 files.'

    let link: OutLink
    try {
      link = this.ensureLink(peerId)
    } catch {
      return 'This browser cannot open a direct link.'
    }

    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      const id = randomId()
      const transfer: Transfer = {
        id,
        direction: 'send',
        name: file.name || 'file',
        path: paths?.[i],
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
      link.queue.push({ id, file, path: paths?.[i] })
    }

    this.emit(true)
    if (link.channel.readyState === 'open') void this.pump(link)
    return null
  }

  cancel(id: string, discard = false) {
    const t = this.transfers.get(id)
    if (!t || !isActive(t.state)) return

    if (t.direction === 'send') {
      const link = this.outByPeer.get(t.peerId)
      if (link) {
        link.queue = link.queue.filter((job) => job.id !== id)
        if (link.channel.readyState === 'open') this.post(link.channel, { k: 'cancel', id })
      }
      this.settle(t, 'canceled', 'Paused. Send the file again to continue.')
      return
    }

    const link = [...this.inc.values()].find((l) => l.current?.id === id || l.pending?.id === id)
    if (link?.pending?.id === id) {
      this.rejectIncoming(id, 'Canceled.', 'canceled')
      return
    }
    if (link) {
      if (link.channel?.readyState === 'open') this.post(link.channel, { k: 'cancel', id })
      const current = link.current?.id === id ? link.current : null
      if (current) {
        link.current = null
        if (current.v2) {
          void this.pauseV2(current, discard, t)
          return
        }
        current.parts.length = 0
        if (current.writer) void current.writer.abort?.().catch(() => undefined)
      }
    }
    this.settle(t, discard ? 'canceled' : 'interrupted', discard ? 'Canceled. Partial data removed.' : 'Paused. Partial data kept.')
  }

  dismiss(id: string) {
    const t = this.transfers.get(id)
    if (!t || isActive(t.state)) return
    const opfsName = t.opfsName
    if (opfsName) void removeOpfsPartial(opfsName)
    this.remove(id)
    this.emit(true)
  }

  async removePartial(key: string): Promise<void> {
    await removePartial(key)
    for (const t of this.transfers.values()) {
      if (t.resume?.key === key && !isActive(t.state)) t.resume = undefined
    }
    await this.refreshPartials()
    this.emit(true)
  }

  async clearPartials(): Promise<void> {
    const all = await listPartials()
    for (const rec of all) await removePartial(rec.key)
    await this.refreshPartials()
    this.emit(true)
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
    for (const wait of this.needWaits.values()) {
      clearTimeout(wait.timer)
      wait.finish(null)
    }
    this.needWaits.clear()
    for (const wait of this.blockWaits.values()) {
      clearTimeout(wait.timer)
      wait.finish('fail')
    }
    this.blockWaits.clear()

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
    const link: OutLink = { conn, peerId, pc, channel, remoteSet: false, ice: [], queue: [], pumping: false, closed: false }
    this.out.set(conn, link)
    this.outByPeer.set(peerId, link)

    channel.binaryType = 'arraybuffer'
    channel.onopen = () => {
      if (link.timer !== undefined) clearTimeout(link.timer)
      link.timer = undefined
      void this.pump(link)
    }
    channel.onmessage = (event) => {
      if (typeof event.data === 'string') this.handleControl(link, event.data)
    }
    channel.onclose = () => {
      if (link.closed) return
      this.closeOut(link)
      this.failPeer(link.peerId, 'The direct link closed.')
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) this.handlers.onSignal(peerId, { k: 'ice', conn, candidate: event.candidate.toJSON() })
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
    if (this.peerSupports(link.peerId, 'resume')) await this.sendOneV2(link, job, t)
    else await this.sendOneLegacy(link, job, t)
  }

  private async sendOneLegacy(link: OutLink, job: Job, t: Transfer) {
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
      hash.update(new Uint8Array(buffer))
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
    this.armAck(t)
  }

  private async sendOneV2(link: OutLink, job: Job, t: Transfer) {
    const channel = link.channel
    t.state = 'preparing'
    this.emit(true)
    let manifest
    try {
      manifest = await hashFile(job.file, BLOCK_SIZE)
    } catch {
      this.settle(t, 'failed', 'Could not read the file from disk.')
      return
    }
    if (this.halted(t) || channel.readyState !== 'open') return
    t.hash = manifest.sha256
    t.state = 'sending'
    this.starts.set(t.id, Date.now())
    this.moved.set(t.id, Date.now())
    this.emit(true)

    const sender = this.deviceIds.get(link.peerId) ?? link.peerId
    this.post(channel, {
      k: 'file',
      id: t.id,
      protocolVersion: PROTOCOL_VERSION,
      transferId: t.id,
      sender,
      name: t.name,
      path: job.path,
      size: job.file.size,
      sha256: manifest.sha256,
      blockSize: manifest.blockSize,
      blocks: manifest.blocks,
    })

    const accepted = await this.waitAccept(t)
    if (!accepted || this.halted(t)) return

    for (let start = 0; start < manifest.blockHashes.length; start += HASH_CHUNK) {
      if (this.halted(t) || channel.readyState !== 'open') return
      this.post(channel, { k: 'hashes', id: t.id, start, hashes: manifest.blockHashes.slice(start, start + HASH_CHUNK) })
    }
    this.post(channel, { k: 'hashes-end', id: t.id })

    const runs = await this.waitNeed(t, manifest.blocks)
    if (!runs || this.halted(t)) return
    const missing = expandRuns(runs)
    let lastIndex = -1

    for (const index of missing) {
      let ok = false
      for (let attempt = 0; attempt <= BLOCK_RETRIES && !ok; attempt++) {
        if (this.halted(t) || channel.readyState !== 'open') return
        lastIndex = index
        await this.sendBlock(link, job.file, t, manifest.blockSize, index)
        if (this.halted(t) || channel.readyState !== 'open') return
        const result = await this.waitBlock(t, index)
        if (result === 'ok') ok = true
        else if (result === 'fail') {
          this.settle(t, 'failed', 'The receiver did not confirm the block.')
          return
        }
      }
      if (!ok) {
        this.settle(t, 'failed', `Block ${lastIndex + 1} failed verification after retries.`)
        return
      }
    }

    t.bytes = t.size
    t.state = 'verifying'
    t.speed = 0
    this.post(channel, { k: 'done', id: t.id, sha256: manifest.sha256 })
    this.emit(true)
    this.armAck(t)
  }

  private async sendBlock(link: OutLink, file: File, t: Transfer, blockSize: number, index: number) {
    const channel = link.channel
    this.post(channel, { k: 'block', id: t.id, index })
    const blockStart = index * blockSize
    const blockEnd = Math.min(blockStart + blockSize, file.size)
    let offset = blockStart
    while (offset < blockEnd) {
      if (this.halted(t) || channel.readyState !== 'open') return
      await this.waitForDrain(channel, t)
      if (this.halted(t)) return
      const end = Math.min(offset + CHUNK_SIZE, blockEnd)
      const buffer = await file.slice(offset, end).arrayBuffer()
      try {
        channel.send(buffer)
      } catch {
        this.settle(t, 'failed', 'The direct link closed.')
        return
      }
      t.bytes += end - offset
      offset = end
      this.chunksSent += 1
      t.speed = this.rate(t)
      this.moved.set(t.id, Date.now())
      this.emit()
    }
    this.post(channel, { k: 'block-end', id: t.id, index })
  }

  private armAck(t: Transfer) {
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

  private waitNeed(t: Transfer, blocks: number): Promise<[number, number][] | null> {
    return new Promise((resolve) => {
      const finish = (runs: [number, number][] | null) => {
        const entry = this.needWaits.get(t.id)
        if (!entry || entry.finish !== finish) return
        this.needWaits.delete(t.id)
        clearTimeout(entry.timer)
        resolve(runs)
      }
      const timer = setTimeout(() => {
        if (!this.needWaits.has(t.id)) return
        this.needWaits.delete(t.id)
        this.settle(t, 'failed', 'The receiver did not send its resume state.')
        resolve(null)
      }, ACCEPT_TIMEOUT)
      this.needWaits.set(t.id, { finish, timer })
      if (blocks === 0) {
        // A zero-byte file needs no blocks; the receiver still sends need with savedBytes.
      }
    })
  }

  private waitBlock(t: Transfer, index: number): Promise<'ok' | 'miss' | 'fail'> {
    return new Promise((resolve) => {
      const finish = (result: 'ok' | 'miss' | 'fail') => {
        const entry = this.blockWaits.get(t.id)
        if (!entry || entry.index !== index || entry.finish !== finish) return
        this.blockWaits.delete(t.id)
        clearTimeout(entry.timer)
        resolve(result)
      }
      const timer = setTimeout(() => {
        const entry = this.blockWaits.get(t.id)
        if (!entry || entry.index !== index) return
        this.blockWaits.delete(t.id)
        this.settle(t, 'failed', 'The receiver did not confirm a block.')
        resolve('fail')
      }, BLOCK_WAIT)
      this.blockWaits.set(t.id, { index, finish, timer })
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

  private handleControl(link: OutLink, raw: string) {
    const peerId = link.peerId
    let msg: {
      k?: string
      id?: string
      sha?: string
      sha256?: string
      error?: string
      reason?: string
      runs?: unknown
      index?: number
      savedBytes?: number
    }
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
    if (msg.k === 'need') {
      const blocks = blockCountFor(t.size, BLOCK_SIZE)
      const runs = blocks === 0 ? [] : validateRuns(msg.runs, blocks)
      if (!runs) {
        this.needWaits.get(t.id)?.finish(null)
        this.settle(t, 'failed', 'The receiver sent an invalid resume state.')
        return
      }
      if (typeof msg.savedBytes === 'number' && msg.savedBytes >= 0 && msg.savedBytes <= t.size) {
        t.bytes = msg.savedBytes
      }
      this.moved.set(t.id, Date.now())
      this.needWaits.get(t.id)?.finish(runs ?? [])
      return
    }
    if (msg.k === 'block-ok' || msg.k === 'block-miss') {
      const entry = this.blockWaits.get(t.id)
      if (entry && entry.index === msg.index) entry.finish(msg.k === 'block-ok' ? 'ok' : 'miss')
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

  // Receiver approval for an incoming file. Picking the save target happens
  // here so the browser still sees a user gesture when opening the picker.
  async acceptTransfer(id: string, mode: 'resume' | 'restart' = 'resume'): Promise<void> {
    const t = this.transfers.get(id)
    if (!t || t.direction !== 'receive' || t.state !== 'pending') return
    const link = [...this.inc.values()].find((l) => l.pending?.id === id)
    const pending = link?.pending
    if (!link || !pending || !link.channel) return
    clearTimeout(pending.timer)

    if (!pending.legacy && pending.offer) {
      await this.startReceiveV2(link, pending, t, mode)
      return
    }

    link.pending = undefined
    let writer: WritableStreamLike | null = null
    if (supportsDiskStreaming()) {
      try {
        const handle = await pickSaveHandle(t.name)
        writer = await handle.createWritable({ keepExistingData: false })
      } catch {
        this.post(link.channel, { k: 'reject', id, reason: 'Declined.' })
        this.settle(t, 'canceled', 'Declined.')
        return
      }
    } else if (t.size > BLOB_MAX_BYTES) {
      const reason = 'File is larger than the 500 MB in-memory limit of this browser.'
      this.post(link.channel, { k: 'reject', id, reason })
      this.settle(t, 'failed', reason)
      this.handlers.onNotice('File too large for this browser. Use Chrome or Edge for disk streaming.')
      return
    }
    link.current = { v2: false, id, hash: new Sha256(), parts: [], writer, writes: Promise.resolve() }
    t.state = 'receiving'
    this.starts.set(id, Date.now())
    this.moved.set(id, Date.now())
    this.post(link.channel, { k: 'accept', id })
    this.emit(true)
  }

  rejectTransfer(id: string) {
    this.rejectIncoming(id, 'Declined.', 'canceled')
  }

  private async startReceiveV2(link: InLink, pending: InPending, t: Transfer, mode: 'resume' | 'restart') {
    const offer = pending.offer as FileOffer
    const senderId = offer.sender ?? link.peerId
    const key = partialKey(senderId, offer)
    const previous = await getPartial(key)
    const reusable =
      mode === 'resume' &&
      previous &&
      !isExpired(previous.updatedAt) &&
      previous.size === offer.size &&
      previous.sha256 === offer.sha256 &&
      previous.blocks === offer.blocks &&
      previous.blockSize === offer.blockSize &&
      validateBitmap(previous.bitmap, offer.blocks)

    link.pending = undefined

    if (previous && !reusable && mode === 'restart') {
      if (previous.handle) await truncateHandle(previous.handle).catch(() => undefined)
      await removePartial(key)
    }

    let backend: 'fs' | 'opfs' | 'memory' = 'memory'
    let handle: FileHandleLike | null = null
    let opfsName: string | undefined
    const existing = reusable ? previous : null

    if (existing) {
      backend = existing.backend
      if (backend === 'fs') {
        handle = existing.handle ?? null
        if (!handle || !(await ensurePermission(handle))) {
          const reason = 'Write permission for the partial file was denied. The saved data is kept.'
          this.post(link.channel, { k: 'reject', id: t.id, reason })
          this.settle(t, 'failed', reason)
          return
        }
      } else if (backend === 'opfs') {
        try {
          handle = await getOpfsPartial(existing.opfsName ?? '')
          opfsName = existing.opfsName
        } catch {
          backend = 'memory'
        }
      }
    } else {
      backend = partialBackend()
      if (backend === 'fs') {
        try {
          handle = await pickSaveHandle(t.name)
          await truncateHandle(handle)
        } catch {
          this.post(link.channel, { k: 'reject', id: t.id, reason: 'Declined.' })
          this.settle(t, 'canceled', 'Declined.')
          return
        }
      } else if (backend === 'opfs') {
        try {
          const made = await createOpfsPartial(t.name, true)
          handle = made.handle
          opfsName = made.opfsName
        } catch {
          backend = 'memory'
        }
      }
      if (backend === 'memory' && t.size > BLOB_MAX_BYTES) {
        const reason = 'File is larger than the 500 MB in-memory limit of this browser.'
        this.post(link.channel, { k: 'reject', id: t.id, reason })
        this.settle(t, 'failed', reason)
        this.handlers.onNotice('File too large and resume is not supported in this browser. Use Chrome, Edge or Firefox.')
        return
      }
    }

    const bitmap: BlockBitmap = existing ? new Uint8Array(existing.bitmap) : bitmapCreate(offer.blocks)
    const saved = savedBytes(bitmap, offer.size, offer.blockSize)
    const now = Date.now()
    const current: InCurrentV2 = {
      v2: true,
      id: t.id,
      offer,
      key,
      backend,
      handle,
      opfsName,
      writer: handle ? new PartialWriter(handle) : null,
      parts: [],
      hashes: [],
      bitmap,
      saved,
      blockIndex: -1,
      blockOffset: 0,
      blockHash: null,
      writes: Promise.resolve(),
      retries: new Map(),
      received: 0,
    }
    link.current = current
    t.state = 'receiving'
    t.bytes = saved
    t.resume = undefined
    this.starts.set(t.id, now)
    this.moved.set(t.id, now)
    this.post(link.channel, { k: 'accept', id: t.id, resume: !!existing })
    this.emit(true)

    if (backend !== 'memory') {
      await savePartial({
        key,
        transferId: t.id,
        peerId: senderId,
        name: offer.name,
        path: offer.path,
        size: offer.size,
        sha256: offer.sha256,
        blockSize: offer.blockSize,
        blocks: offer.blocks,
        bitmap,
        backend,
        handle: backend === 'fs' ? (handle ?? undefined) : undefined,
        opfsName: backend === 'opfs' ? opfsName : undefined,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        status: 'paused',
      })
      await this.refreshPartials()
    }
  }

  private async pauseV2(current: InCurrentV2, discard: boolean, t: Transfer) {
    if (current.writer) await current.writer.abort().catch(() => undefined)
    if (discard) {
      await removePartial(current.key)
      await this.refreshPartials()
      this.settle(t, 'canceled', 'Canceled. Partial data removed.')
      return
    }
    const record = await getPartial(current.key)
    if (record) {
      record.bitmap = current.bitmap
      record.updatedAt = Date.now()
      record.status = 'paused'
      await savePartial(record)
    }
    await this.refreshPartials()
    const percent = current.offer.size === 0 ? 0 : Math.round((current.saved / current.offer.size) * 100)
    this.settle(t, 'interrupted', `Paused — ${percent}% saved. Send the same file again to continue.`)
  }

  private async acceptOffer(from: string, data: SignalPayload) {
    if (!data.sdp) return
    const existing = this.inc.get(data.conn)
    if (existing) this.closeIn(existing)

    const pc = new RTCPeerConnection({ iceServers: [] })
    const link: InLink = { conn: data.conn, peerId: from, pc, remoteSet: false, ice: [], current: null, closed: false }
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
      this.handleIncomingControl(link, data)
      return
    }
    if (!(data instanceof ArrayBuffer)) return
    const current = link.current
    if (!current) return
    const t = this.transfers.get(current.id)
    if (current.v2) {
      if (current.blockIndex < 0 || !current.blockHash || !t) return
      const bytes = new Uint8Array(data)
      current.blockHash.update(bytes)
      const position = current.blockIndex * current.offer.blockSize + current.blockOffset
      current.blockOffset += bytes.byteLength
      current.received += bytes.byteLength
      if (current.writer) {
        const writer = current.writer
        current.writes = current.writes.then(() =>
          writer.writeAt(position, bytes).catch((err) => {
            current.writeError = err
          }),
        )
      } else {
        current.parts.push(data.slice(0))
      }
      t.bytes = Math.min(t.size, current.saved + current.received)
      t.speed = this.rate(t)
      this.moved.set(t.id, Date.now())
      this.emit()
      return
    }
    current.hash.update(new Uint8Array(data))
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
    if (t) {
      t.bytes += data.byteLength
      t.speed = this.rate(t)
      this.moved.set(t.id, Date.now())
      this.emit()
    }
  }

  private handleIncomingControl(link: InLink, raw: string) {
    let msg: {
      k?: string
      id?: string
      name?: string
      size?: number
      reason?: string
      protocolVersion?: number
      transferId?: string
      sender?: string
      path?: string
      sha256?: string
      blockSize?: number
      blocks?: number
      start?: number
      hashes?: unknown
      index?: number
      batchId?: string
    }
    try {
      msg = JSON.parse(raw) as typeof msg
    } catch {
      return
    }
    const current = link.current
    if (msg.k === 'file') {
      this.offerReceive(link, msg)
      return
    }
    if (msg.k === 'done' && msg.id) {
      if (current?.id === msg.id) {
        if (current.v2) void this.finishReceiveV2(link, current, msg.sha256)
        else void this.finishReceiveLegacy(link, current)
      }
      return
    }
    if (msg.k === 'hashes' && current?.v2 && current.id === msg.id) {
      const err = validateBlockHashes(current.offer, msg.start, msg.hashes)
      if (err || msg.start !== current.hashes.length) {
        this.failV2(link, current, 'Invalid block hash chunk from sender.')
        return
      }
      current.hashes.push(...(msg.hashes as string[]))
      return
    }
    if (msg.k === 'hashes-end' && current?.v2 && current.id === msg.id) {
      void this.hashesDone(link, current)
      return
    }
    if (msg.k === 'block' && current?.v2 && current.id === msg.id) {
      const index = msg.index
      if (typeof index !== 'number' || index < 0 || index >= current.offer.blocks) {
        this.failV2(link, current, 'Sender referenced an invalid block.')
        return
      }
      current.blockIndex = index
      current.blockOffset = 0
      current.blockHash = new Sha256()
      return
    }
    if (msg.k === 'block-end' && current?.v2 && current.id === msg.id) {
      void this.blockEnd(link, current, msg.index)
      return
    }
    if (msg.k === 'cancel' && msg.id) {
      if (current?.id === msg.id) {
        link.current = null
        const t = this.transfers.get(msg.id)
        if (current.v2) {
          void this.pauseV2(current, false, t ?? ({ id: msg.id } as Transfer))
        } else {
          current.parts.length = 0
          if (current.writer) void current.writer.abort?.().catch(() => undefined)
          if (t && isActive(t.state)) this.settle(t, 'canceled', 'The sender canceled.')
        }
      } else if (link.pending?.id === msg.id) {
        clearTimeout(link.pending.timer)
        link.pending = undefined
        const t = this.transfers.get(msg.id)
        if (t && t.state === 'pending') this.settle(t, 'canceled', 'The sender canceled.')
      }
    }
  }

  // The receiver never starts until the user approves the file.
  private offerReceive(
    link: InLink,
    msg: { id?: string; name?: string; size?: number; protocolVersion?: number; transferId?: string; sender?: string; path?: string; sha256?: string; blockSize?: number; blocks?: number; batchId?: string },
  ) {
    const id = msg.transferId ?? msg.id
    if (!id || link.current || link.pending || this.transfers.has(id)) return
    const v2 = typeof msg.protocolVersion === 'number' && msg.protocolVersion >= 2
    if (v2) {
      const err = validateFileOffer(msg)
      if (err) {
        this.post(link.channel, { k: 'reject', id, reason: err })
        return
      }
      const offer = offerFrom(msg as Record<string, unknown>)
      offer.transferId = id
      const senderId = offer.sender ?? link.peerId
      const t: Transfer = {
        id,
        direction: 'receive',
        name: offer.name,
        path: offer.path,
        batchId: offer.batchId,
        size: offer.size,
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
      link.pending = { id: t.id, timer, legacy: false, offer }
      void getPartial(partialKey(senderId, offer)).then((rec) => {
        if (!rec || isExpired(rec.updatedAt)) return
        if (rec.size !== offer.size || rec.sha256 !== offer.sha256 || rec.blocks !== offer.blocks) return
        if (rec.peerId !== senderId || !validateBitmap(rec.bitmap, offer.blocks)) return
        const saved = savedBytes(rec.bitmap, offer.size, offer.blockSize)
        const percent = offer.size === 0 ? 0 : Math.round((saved / offer.size) * 100)
        t.resume = { key: rec.key, percent, savedBytes: saved, updatedAt: rec.updatedAt }
        t.bytes = saved
        t.savedPercent = percent
        this.emit(true)
      })
      this.emit(true)
      return
    }

    const t: Transfer = {
      id,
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
    link.pending = { id: t.id, timer, legacy: true }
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

  private async hashesDone(link: InLink, current: InCurrentV2) {
    const t = this.transfers.get(current.id)
    if (!t) return
    if (current.hashes.length !== current.offer.blocks) {
      this.failV2(link, current, 'Sender sent an incomplete block manifest.')
      return
    }
    try {
      // Re-hash blocks the bitmap claims are complete: a crash mid-write or a
      // stale partial must never pass as verified data.
      if (current.handle && current.backend !== 'memory') {
        const file = await current.handle.getFile()
        for (let i = 0; i < current.bitmap.length; i++) {
          if (current.bitmap[i] !== 1) continue
          const start = i * current.offer.blockSize
          const end = Math.min(start + current.offer.blockSize, current.offer.size)
          if ((await hashBlobRange(file, start, end)) !== current.hashes[i]) current.bitmap[i] = 0
        }
      }
    } catch {
      this.failV2(link, current, 'Could not read the partial file back from disk.')
      return
    }
    current.saved = savedBytes(current.bitmap, current.offer.size, current.offer.blockSize)
    t.bytes = current.saved
    current.received = 0
    await this.persistV2(current)
    const runs = missingRuns(current.bitmap)
    this.post(link.channel, { k: 'need', id: current.id, runs, savedBytes: current.saved })
    this.moved.set(t.id, Date.now())
    await this.refreshPartials()
    this.emit(true)
  }

  private async blockEnd(link: InLink, current: InCurrentV2, index: unknown) {
    const t = this.transfers.get(current.id)
    if (!t || typeof index !== 'number' || index !== current.blockIndex || !current.blockHash) return
    const hash = current.blockHash.digest()
    current.blockIndex = -1
    current.blockHash = null
    await current.writes
    if (current.writeError) {
      this.failV2(link, current, 'Not enough disk space or the file could not be written. Verified blocks are kept.')
      return
    }
    if (!acceptBlock(current.hashes, current.bitmap, index, hash)) {
      const blockBytes = Math.min(current.offer.blockSize, current.offer.size - index * current.offer.blockSize)
      current.received = Math.max(0, current.received - blockBytes)
      t.bytes = Math.min(t.size, current.saved + current.received)
      const tries = (current.retries.get(index) ?? 0) + 1
      current.retries.set(index, tries)
      if (tries > BLOCK_RETRIES) {
        this.failV2(link, current, `Block ${index + 1} is corrupted on the network.`)
        return
      }
      this.post(link.channel, { k: 'block-miss', id: current.id, index })
      this.emit(true)
      return
    }
    if (current.writer) {
      try {
        await current.writer.checkpoint()
      } catch {
        this.failV2(link, current, 'Could not save the block to disk. Verified blocks are kept.')
        return
      }
    }
    current.saved = savedBytes(current.bitmap, current.offer.size, current.offer.blockSize)
    current.received = 0
    t.bytes = current.saved
    const savedOk = await this.persistV2(current)
    if (!savedOk) {
      this.failV2(link, current, 'Could not update resume metadata. Verified blocks are kept on disk.')
      return
    }
    this.post(link.channel, { k: 'block-ok', id: current.id, index })
    this.moved.set(t.id, Date.now())
    await this.refreshPartials()
    this.emit(true)
  }

  private async persistV2(current: InCurrentV2): Promise<boolean> {
    if (current.backend === 'memory') return true
    const t = this.transfers.get(current.id)
    const existing = await getPartial(current.key)
    try {
      await savePartial({
        key: current.key,
        transferId: current.id,
        peerId: current.offer.sender ?? '',
        name: current.offer.name,
        path: current.offer.path,
        size: current.offer.size,
        sha256: current.offer.sha256,
        blockSize: current.offer.blockSize,
        blocks: current.offer.blocks,
        bitmap: current.bitmap,
        backend: current.backend,
        handle: current.backend === 'fs' ? (current.handle ?? undefined) : undefined,
        opfsName: current.backend === 'opfs' ? current.opfsName : undefined,
        createdAt: existing?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
        status: bitmapComplete(current.bitmap) ? 'complete' : 'paused',
      })
      return true
    } catch {
      void t
      return false
    }
  }

  private failV2(link: InLink, current: InCurrentV2, reason: string) {
    if (link.current === current) link.current = null
    if (current.writer) void current.writer.abort().catch(() => undefined)
    this.post(link.channel, { k: 'bad', id: current.id, error: reason })
    const t = this.transfers.get(current.id)
    if (t && isActive(t.state)) this.settle(t, 'failed', reason)
  }

  private async finishReceiveV2(link: InLink, current: InCurrentV2, claimed?: string) {
    if (link.current === current) link.current = null
    const t = this.transfers.get(current.id)
    if (!t) return
    t.state = 'verifying'
    t.speed = 0
    this.emit(true)

    await current.writes
    if (current.writeError) {
      this.post(link.channel, { k: 'bad', id: current.id, error: 'Could not write the file to disk.' })
      this.settle(t, 'failed', 'Could not write the file to disk. Verified blocks are kept.')
      return
    }
    if (!bitmapComplete(current.bitmap)) {
      this.post(link.channel, { k: 'bad', id: current.id, error: 'Transfer finished with missing blocks.' })
      this.settle(t, 'failed', 'Transfer finished with missing blocks.')
      return
    }
    if (claimed && claimed !== current.offer.sha256) {
      this.post(link.channel, { k: 'bad', id: current.id, error: 'Sender checksum does not match the offer.' })
      this.settle(t, 'failed', 'Checksum mismatch between offer and file.')
      return
    }
    if (current.writer) {
      try {
        await current.writer.checkpoint()
      } catch {
        this.post(link.channel, { k: 'bad', id: current.id, error: 'Could not finish writing the file.' })
        this.settle(t, 'failed', 'Could not finish writing the file. Verified blocks are kept.')
        return
      }
    }

    let actual: string
    try {
      const blob = current.handle ? await current.handle.getFile() : new Blob(current.parts)
      actual = await hashBlob(blob)
    } catch {
      this.post(link.channel, { k: 'bad', id: current.id, error: 'Could not verify the saved file.' })
      this.settle(t, 'failed', 'Could not verify the saved file.')
      return
    }

    if (actual !== current.offer.sha256) {
      for (let i = 0; i < current.bitmap.length; i++) current.bitmap[i] = 0
      await this.persistV2(current)
      await this.refreshPartials()
      this.post(link.channel, { k: 'bad', id: current.id, error: 'Full-file SHA-256 mismatch.' })
      this.settle(t, 'failed', 'Full-file SHA-256 mismatch. Saved blocks were discarded; send again.')
      return
    }

    const finalName = stripPartSuffix(current.offer.name)
    if (current.backend === 'fs' && current.handle?.move) {
      try {
        await current.handle.move(finalName)
      } catch {
        // Rename is optional; the file is complete and verified either way.
      }
    }
    if (current.backend === 'opfs' && current.handle) {
      try {
        const file = await current.handle.getFile()
        t.url = URL.createObjectURL(new Blob([file], { type: 'application/octet-stream' }))
        t.opfsName = current.opfsName
      } catch {
        // No download URL; the user can still re-send once storage recovers.
      }
    } else if (!current.handle && current.backend === 'memory') {
      t.url = URL.createObjectURL(new Blob(current.parts, { type: 'application/octet-stream' }))
    }
    current.parts.length = 0
    t.bytes = t.size
    t.hash = actual
    this.post(link.channel, { k: 'ok', id: current.id, sha: actual })
    if (current.backend === 'opfs') await clearPartialMeta(current.key)
    else if (current.backend === 'fs') await removePartial(current.key)
    await this.refreshPartials()
    this.settle(t, 'verified')
    this.handlers.onNotice(`Saved ${finalName}`)
  }

  private async finishReceiveLegacy(link: InLink, current: InCurrentLegacy) {
    const id = current.id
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

    const blob = new Blob(current.parts, { type: 'application/octet-stream' })
    current.parts.length = 0
    t.url = URL.createObjectURL(blob)
    t.bytes = t.size
    this.post(link.channel, { k: 'ok', id, sha: t.hash })
    this.settle(t, 'verified')
    this.handlers.onNotice(`Received ${t.name}`)
  }

  private async interruptV2(current: InCurrentV2, t: Transfer) {
    if (current.writer) await current.writer.abort().catch(() => undefined)
    const record = await getPartial(current.key)
    if (record) {
      record.bitmap = current.bitmap
      record.updatedAt = Date.now()
      record.status = 'paused'
      await savePartial(record)
    }
    await this.refreshPartials()
    const percent = current.offer.size === 0 ? 0 : Math.round((current.saved / current.offer.size) * 100)
    this.settle(t, 'interrupted', `Interrupted — ${percent}% saved.`)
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
      const current = link.current
      link.current = null
      const t = this.transfers.get(current.id)
      if (current.v2) {
        if (t && isActive(t.state)) void this.interruptV2(current, t)
      } else {
        current.parts.length = 0
        if (current.writer) void current.writer.abort?.().catch(() => undefined)
        if (t && isActive(t.state)) this.settle(t, 'failed', 'The direct link closed.')
      }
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
    else delete t.error
    const ack = this.acks.get(t.id)
    if (ack !== undefined) clearTimeout(ack)
    this.acks.delete(t.id)
    const wait = this.acceptWaits.get(t.id)
    if (wait) wait.finish(false)
    const need = this.needWaits.get(t.id)
    if (need) need.finish(null)
    const block = this.blockWaits.get(t.id)
    if (block) block.finish('fail')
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
        if (t.direction === 'receive' && t.state === 'receiving') {
          const link = [...this.inc.values()].find((l) => l.current?.id === t.id)
          if (link?.current?.v2) {
            void this.interruptV2(link.current, t)
            link.current = null
            this.post(link.channel, { k: 'cancel', id: t.id })
            continue
          }
        }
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
    if (this.emitTimer !== undefined && force) {
      clearTimeout(this.emitTimer)
      this.emitTimer = undefined
    }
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
    this.lastEmit = now
    this.handlers.onChange([...this.transfers.values()], this.chunksSent)
  }
}
