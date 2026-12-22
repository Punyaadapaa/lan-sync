import { byteLength, sanitizeRelativePath } from './paths.ts'

// Resume protocol constants. Keep in sync with README security/limits section.
export const BLOCK_SIZE = 4 * 1024 * 1024
export const PROTOCOL_VERSION = 2
export const CAPS = ['resume', 'batch', 'folder'] as const
export const HASH_CHUNK = 256
export const MAX_BLOCK_COUNT = 1_000_000
export const MAX_BATCH_FILES = 1000
export const MAX_BATCH_DIRS = 2000
export const MAX_BATCH_META_BYTES = 512 * 1024
export const MAX_ACTIVE_PER_PEER = 2
export const OFFER_WINDOW_MS = 60_000
export const OFFER_MAX = 5
export const PENDING_MAX_PER_PAIR = 1
export const PARTIAL_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const MAX_SHA256_HEX = 64
export const SHA256_RE = /^[a-f0-9]{64}$/

export interface FileOffer {
  transferId: string
  batchId?: string
  sender?: string
  path?: string
  name: string
  size: number
  sha256: string
  blockSize: number
  blocks: number
}

export interface BatchFileEntry {
  path: string
  size: number
  sha256: string
  blockSize: number
  blocks: number
}

export interface BatchOffer {
  batchId: string
  files: BatchFileEntry[]
  dirs: string[]
  totalSize: number
}

export function blockCountFor(size: number, blockSize = BLOCK_SIZE): number {
  if (!Number.isSafeInteger(size) || size < 0) return -1
  if (size === 0) return 0
  return Math.ceil(size / blockSize)
}

// Validates the manifest a peer sent before it can create a prompt or allocate
// anything. Returns null when valid.
export function validateFileOffer(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return 'Manifest is not an object.'
  const o = raw as Record<string, unknown>
  if (typeof o.transferId !== 'string' || !o.transferId || o.transferId.length > 128) return 'Missing transfer id.'
  if (typeof o.name !== 'string' || !o.name || byteLength(o.name) > 1024) return 'Missing or invalid file name.'
  const nameCheck = sanitizeRelativePath(o.name)
  if (!nameCheck.ok || nameCheck.path.includes('/')) return 'Missing or invalid file name.'
  if (o.path !== undefined) {
    const p = sanitizeRelativePath(o.path)
    if (!p.ok) return `Invalid path: ${p.error}.`
    if (p.path.split('/').pop() !== nameCheck.path) return 'File name does not match its path.'
  }
  if (typeof o.size !== 'number' || !Number.isSafeInteger(o.size) || o.size < 0) return 'Invalid file size.'
  if (typeof o.sha256 !== 'string' || !SHA256_RE.test(o.sha256)) return 'Invalid file SHA-256.'
  if (typeof o.blockSize !== 'number' || !Number.isSafeInteger(o.blockSize) || o.blockSize < 64 * 1024 || o.blockSize > 64 * 1024 * 1024) {
    return 'Invalid block size.'
  }
  const want = blockCountFor(o.size, o.blockSize)
  if (want < 0 || want > MAX_BLOCK_COUNT) return 'File is too large for this protocol.'
  if (o.blocks !== want) return 'Block count does not match the file size.'
  return null
}

export function offerFrom(raw: Record<string, unknown>): FileOffer {
  return {
    transferId: String(raw.transferId),
    batchId: typeof raw.batchId === 'string' ? raw.batchId : undefined,
    sender: typeof raw.sender === 'string' ? raw.sender : undefined,
    path: typeof raw.path === 'string' ? raw.path : undefined,
    name: String(raw.name),
    size: Number(raw.size),
    sha256: String(raw.sha256),
    blockSize: Number(raw.blockSize),
    blocks: Number(raw.blocks),
  }
}

export function validateBlockHashes(offer: FileOffer, start: unknown, hashes: unknown): string | null {
  if (typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0 || start >= offer.blocks) {
    return 'Hash chunk starts outside the manifest.'
  }
  if (!Array.isArray(hashes) || hashes.length === 0 || hashes.length > HASH_CHUNK) return 'Invalid hash chunk.'
  if (start + hashes.length > offer.blocks) return 'Hash chunk is longer than the manifest.'
  for (const hash of hashes) {
    if (typeof hash !== 'string' || !SHA256_RE.test(hash)) return 'Malformed block hash.'
  }
  return null
}

// Same identity means the saved partial can be resumed. Name + size + full
// hash + sender keep equal names with different contents apart, and keep one
// peer from resuming another peer's partial.
// --- missing-block runs -----------------------------------------------------

export type BlockRun = [start: number, count: number]

// Compact list of missing blocks: contiguous gaps collapse into [start, count]
// runs so "need" messages stay small even for very large files.
export function missingRuns(bitmap: BlockBitmap): BlockRun[] {
  const runs: BlockRun[] = []
  let start = -1
  for (let i = 0; i <= bitmap.length; i++) {
    const missing = i < bitmap.length && bitmap[i] !== 1
    if (missing && start < 0) start = i
    if (!missing && start >= 0) {
      runs.push([start, i - start])
      start = -1
    }
  }
  return runs
}

export function expandRuns(runs: BlockRun[]): number[] {
  const out: number[] = []
  for (const [start, count] of runs) for (let i = 0; i < count; i++) out.push(start + i)
  return out
}

// Validates the receiver's "need" message before the sender indexes the file.
export function validateRuns(raw: unknown, blocks: number): BlockRun[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > blocks) return null
  const runs: BlockRun[] = []
  let prevEnd = -1
  for (const item of raw) {
    if (!Array.isArray(item) || item.length !== 2) return null
    const start = item[0]
    const count = item[1]
    if (typeof start !== 'number' || typeof count !== 'number') return null
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(count)) return null
    if (start < 0 || count <= 0 || start + count > blocks || start < prevEnd) return null
    runs.push([start, count])
    prevEnd = start + count
  }
  return runs
}

// One verified block is only accepted when its index is pending in the active
// block and its hash matches the sender's manifest.
export function acceptBlock(
  hashes: string[],
  bitmap: BlockBitmap,
  index: number,
  hash: string,
): boolean {
  if (!Number.isSafeInteger(index) || index < 0 || index >= bitmap.length) return false
  if (hashes[index] !== hash) return false
  bitmap[index] = 1
  return true
}

export function partialKey(peerId: string, offer: Pick<FileOffer, 'name' | 'path' | 'size' | 'sha256'>): string {
  return [peerId, offer.path ?? offer.name, offer.size, offer.sha256].join('|')
}

export function validateBatchOffer(raw: unknown): { error: string } | { offer: BatchOffer } {
  if (!raw || typeof raw !== 'object') return { error: 'Batch manifest is not an object.' }
  const o = raw as Record<string, unknown>
  if (typeof o.batchId !== 'string' || !o.batchId || o.batchId.length > 128) return { error: 'Missing batch id.' }
  if (!Array.isArray(o.files) || o.files.length === 0) return { error: 'Batch has no files.' }
  if (o.files.length > MAX_BATCH_FILES) return { error: `A batch can contain at most ${MAX_BATCH_FILES} files.` }
  if (o.dirs !== undefined && !Array.isArray(o.dirs)) return { error: 'Invalid folder list.' }
  const rawDirs = Array.isArray(o.dirs) ? o.dirs : []
  if (rawDirs.length > MAX_BATCH_DIRS) return { error: `A batch can contain at most ${MAX_BATCH_DIRS} folders.` }

  let metaBytes = 0
  const files: BatchFileEntry[] = []
  const seen = new Set<string>()
  let total = 0
  for (const entry of o.files) {
    if (!entry || typeof entry !== 'object') return { error: 'Invalid file entry.' }
    const f = entry as Record<string, unknown>
    const p = sanitizeRelativePath(f.path)
    if (!p.ok) return { error: `Invalid path: ${p.error}.` }
    if (typeof f.size !== 'number' || !Number.isSafeInteger(f.size) || f.size < 0) return { error: 'Invalid file size.' }
    if (typeof f.sha256 !== 'string' || !SHA256_RE.test(f.sha256)) return { error: 'Invalid file SHA-256.' }
    if (typeof f.blockSize !== 'number' || !Number.isSafeInteger(f.blockSize) || f.blockSize < 64 * 1024 || f.blockSize > 64 * 1024 * 1024) {
      return { error: 'Invalid block size.' }
    }
    const want = blockCountFor(f.size, f.blockSize)
    if (want < 0 || want > MAX_BLOCK_COUNT) return { error: 'File is too large for this protocol.' }
    if (f.blocks !== want) return { error: 'Block count does not match the file size.' }
    const key = p.path.toLowerCase()
    if (seen.has(key)) return { error: 'Duplicate path in batch.' }
    seen.add(key)
    total += f.size
    if (!Number.isSafeInteger(total)) return { error: 'Batch total size overflow.' }
    metaBytes += byteLength(p.path) + 32 + 76
    if (metaBytes > MAX_BATCH_META_BYTES) return { error: 'Batch metadata is too large.' }
    files.push({ path: p.path, size: f.size, sha256: f.sha256, blockSize: f.blockSize, blocks: f.blocks })
  }

  const dirs: string[] = []
  const seenDirs = new Set<string>()
  for (const d of rawDirs) {
    const p = sanitizeRelativePath(d)
    if (!p.ok) return { error: `Invalid folder path: ${p.error}.` }
    if (seenDirs.has(p.path.toLowerCase())) continue
    seenDirs.add(p.path.toLowerCase())
    metaBytes += byteLength(p.path) + 16
    if (metaBytes > MAX_BATCH_META_BYTES) return { error: 'Batch metadata is too large.' }
    dirs.push(p.path)
  }
  if (typeof o.totalSize === 'number' && o.totalSize !== total) return { error: 'Batch total does not match its files.' }
  return { offer: { batchId: o.batchId, files, dirs, totalSize: total } }
}

// --- resume bitmap ---------------------------------------------------------

export type BlockBitmap = Uint8Array

export function bitmapCreate(blocks: number): BlockBitmap {
  return new Uint8Array(blocks)
}

export function bitmapHas(bitmap: BlockBitmap, block: number): boolean {
  return bitmap[block] === 1
}

export function bitmapSet(bitmap: BlockBitmap, block: number): void {
  bitmap[block] = 1
}

export function missingBlocks(bitmap: BlockBitmap): number[] {
  const out: number[] = []
  for (let i = 0; i < bitmap.length; i++) if (bitmap[i] !== 1) out.push(i)
  return out
}

export function completeCount(bitmap: BlockBitmap): number {
  let done = 0
  for (const value of bitmap) if (value === 1) done += 1
  return done
}

export function bitmapComplete(bitmap: BlockBitmap): boolean {
  for (const value of bitmap) if (value !== 1) return false
  return true
}

export function validateBitmap(bitmap: unknown, blocks: number): bitmap is BlockBitmap {
  if (!(bitmap instanceof Uint8Array) || bitmap.length !== blocks) return false
  for (const value of bitmap) if (value !== 0 && value !== 1) return false
  return true
}

export function savedBytes(bitmap: BlockBitmap, size: number, blockSize = BLOCK_SIZE): number {
  let bytes = 0
  for (let i = 0; i < bitmap.length; i++) {
    if (bitmap[i] === 1) bytes += Math.min(blockSize, size - i * blockSize)
  }
  return bytes
}

// --- rate limiting ---------------------------------------------------------

export class OfferRateLimiter {
  private readonly hits = new Map<string, number[]>()
  private readonly now: () => number

  constructor(now: () => number = () => Date.now()) {
    this.now = now
  }

  // Records one offer from the peer if it is within the limit.
  allow(peerId: string): boolean {
    const t = this.now()
    const list = (this.hits.get(peerId) ?? []).filter((at) => t - at < OFFER_WINDOW_MS)
    if (list.length >= OFFER_MAX) {
      this.hits.set(peerId, list)
      return false
    }
    list.push(t)
    this.hits.set(peerId, list)
    return true
  }
}

export interface PartialMeta {
  key: string
  peerId: string
  name: string
  path?: string
  size: number
  sha256: string
  blockSize: number
  blocks: number
  bitmap: Uint8Array
  updatedAt: number
  status: 'paused' | 'complete'
}

export function partialPercent(meta: Pick<PartialMeta, 'bitmap' | 'size' | 'blockSize'>): number {
  if (meta.size === 0) return 0
  return Math.min(100, Math.round((savedBytes(meta.bitmap, meta.size, meta.blockSize) / meta.size) * 100))
}

export function isExpired(updatedAt: number, now = Date.now()): boolean {
  return now - updatedAt > PARTIAL_TTL_MS
}
