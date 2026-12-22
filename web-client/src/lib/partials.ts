import { BLOCK_SIZE, PARTIAL_TTL_MS, isExpired, type BlockBitmap } from './transferProtocol.ts'
import { partialName, splitPath } from './paths.ts'

// Minimal File System Access / OPFS shapes missing from the DOM lib.
export interface WritableStreamLike {
  write(input: Uint8Array | ArrayBuffer | { type: 'write'; position: number; data: Uint8Array }): Promise<void>
  write(input: { type: 'truncate'; size: number } | { type: 'seek'; position: number }): Promise<void>
  close(): Promise<void>
  abort?(): Promise<void>
}
export interface FileHandleLike {
  kind: 'file'
  name: string
  getFile(): Promise<File>
  createWritable(options?: { keepExistingData?: boolean }): Promise<WritableStreamLike>
  queryPermission?(d: { mode: 'readwrite' }): Promise<'granted' | 'prompt' | 'denied'>
  requestPermission?(d: { mode: 'readwrite' }): Promise<'granted' | 'prompt' | 'denied'>
  move?(name: string): Promise<void>
}
export interface DirHandleLike {
  kind: 'directory'
  name: string
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirHandleLike>
  removeEntry(name: string): Promise<void>
}

type SavePicker = (options: { suggestedName?: string }) => Promise<FileHandleLike>
type DirPicker = (options?: { mode?: 'read' | 'readwrite' }) => Promise<DirHandleLike>

export type PartialBackend = 'fs' | 'opfs'

export interface PartialRecord {
  key: string
  transferId: string
  peerId: string
  name: string
  path?: string
  size: number
  sha256: string
  blockSize: number
  blocks: number
  bitmap: BlockBitmap
  backend: PartialBackend
  handle?: FileHandleLike
  opfsName?: string
  createdAt: number
  updatedAt: number
  status: 'paused' | 'running' | 'complete' | 'failed' | 'canceled'
}

const DB_NAME = 'lansync-partials'
const STORE = 'partials'
const OPFS_DIR = 'lansync-partials'

export function hasSaveFilePicker(): boolean {
  return typeof window !== 'undefined' && 'showSaveFilePicker' in window
}

export function hasDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

export function hasOpfs(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function'
}

// 'fs' keeps the existing pick-your-destination UX. 'opfs' is the fallback on
// browsers without File System Access (current Firefox/Safari builds).
export function partialBackend(): PartialBackend | 'memory' {
  if (hasSaveFilePicker()) return 'fs'
  if (hasOpfs()) return 'opfs'
  return 'memory'
}

export function canResume(): boolean {
  return partialBackend() !== 'memory'
}

// Opens a file inside a chosen folder, creating subfolders from a validated
// relative path and renaming on collision instead of overwriting.
export async function fileInDir(dir: DirHandleLike, path: string): Promise<FileHandleLike> {
  const { dirs, name } = splitPath(path)
  let current = dir
  for (const part of dirs) current = await current.getDirectoryHandle(part, { create: true })
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  for (let i = 0; i < 10_000; i++) {
    const candidate = i === 0 ? name : `${base} (${i})${ext}`
    let taken = false
    try {
      await current.getFileHandle(candidate, { create: false })
      taken = true
    } catch {
      taken = false
    }
    if (!taken) return current.getFileHandle(candidate, { create: true })
  }
  throw new Error('No free file name.')
}

export async function pickSaveHandle(finalName: string): Promise<FileHandleLike> {
  const picker = (window as unknown as { showSaveFilePicker: SavePicker }).showSaveFilePicker
  return picker({ suggestedName: partialName(finalName) })
}

export async function pickDirectory(): Promise<DirHandleLike> {
  const picker = (window as unknown as { showDirectoryPicker: DirPicker }).showDirectoryPicker
  return picker({ mode: 'readwrite' })
}

export async function ensurePermission(handle: FileHandleLike): Promise<boolean> {
  try {
    if (handle.queryPermission) {
      const state = await handle.queryPermission({ mode: 'readwrite' })
      if (state === 'granted') return true
    }
    if (handle.requestPermission) {
      return (await handle.requestPermission({ mode: 'readwrite' })) === 'granted'
    }
    return true
  } catch {
    return false
  }
}

// --- OPFS ------------------------------------------------------------------

async function opfsDir(create: boolean): Promise<DirHandleLike> {
  const root = (await navigator.storage.getDirectory()) as unknown as DirHandleLike
  return root.getDirectoryHandle(OPFS_DIR, { create })
}

export async function createOpfsPartial(name: string, truncate: boolean): Promise<{ handle: FileHandleLike; opfsName: string }> {
  const dir = await opfsDir(true)
  const opfsName = name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) + '-' + Math.random().toString(36).slice(2, 10)
  const handle = await dir.getFileHandle(opfsName, { create: true })
  if (truncate) await truncateHandle(handle)
  return { handle, opfsName }
}

export async function getOpfsPartial(opfsName: string): Promise<FileHandleLike> {
  const dir = await opfsDir(true)
  return dir.getFileHandle(opfsName, { create: true })
}

export async function removeOpfsPartial(opfsName: string): Promise<void> {
  try {
    const dir = await opfsDir(false)
    await dir.removeEntry(opfsName)
  } catch {
    // Already removed or OPFS unavailable.
  }
}

export async function truncateHandle(handle: FileHandleLike): Promise<void> {
  const writer = await handle.createWritable({ keepExistingData: false })
  await writer.close()
}

// Writes at absolute offsets. Every checkpoint closes the swap file so the
// bytes hit disk; reopening with keepExistingData keeps earlier blocks.
export class PartialWriter {
  private writer: WritableStreamLike | null = null
  private readonly handle: FileHandleLike

  constructor(handle: FileHandleLike) {
    this.handle = handle
  }

  async writeAt(position: number, data: Uint8Array): Promise<void> {
    if (!this.writer) this.writer = await this.handle.createWritable({ keepExistingData: true })
    await this.writer.write({ type: 'write', position, data })
  }

  async checkpoint(): Promise<void> {
    const writer = this.writer
    this.writer = null
    if (writer) await writer.close()
  }

  async abort(): Promise<void> {
    const writer = this.writer
    this.writer = null
    if (writer?.abort) {
      try {
        await writer.abort()
      } catch {
        // Nothing left to abort.
      }
    }
  }
}

// --- IndexedDB records -----------------------------------------------------

let memory = new Map<string, PartialRecord>()
let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null)
        return
      }
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'key' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const t = db.transaction(STORE, mode)
      const req = run(t.objectStore(STORE))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function listPartials(): Promise<PartialRecord[]> {
  const stored = await tx<PartialRecord[]>('readonly', (store) => store.getAll())
  return (stored ?? [...memory.values()]).filter((r) => r && r.bitmap).sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function savePartial(record: PartialRecord): Promise<void> {
  memory.set(record.key, record)
  await tx('readwrite', (store) => store.put(record))
}

export async function removePartial(key: string): Promise<void> {
  const existing = await getPartial(key)
  memory.delete(key)
  await tx('readwrite', (store) => store.delete(key))
  if (existing?.opfsName) await removeOpfsPartial(existing.opfsName)
}

// Drops only the resume metadata after the file is complete. Used when the
// finished bytes still back an in-page download URL (OPFS fallback).
export async function clearPartialMeta(key: string): Promise<void> {
  memory.delete(key)
  await tx('readwrite', (store) => store.delete(key))
}

export async function getPartial(key: string): Promise<PartialRecord | null> {
  const row = await tx<PartialRecord | undefined>('readonly', (store) => store.get(key))
  return row ?? memory.get(key) ?? null
}

export async function purgeExpiredPartials(now = Date.now()): Promise<number> {
  const all = await listPartials()
  let removed = 0
  for (const rec of all) {
    if (isExpired(rec.updatedAt, now)) {
      await removePartial(rec.key)
      removed += 1
    }
  }
  return removed
}

export async function clearAllPartials(): Promise<void> {
  const all = await listPartials()
  for (const rec of all) await removePartial(rec.key)
}

export function partialAge(record: Pick<PartialRecord, 'updatedAt'>, now = Date.now()): string {
  const ms = Math.max(0, now - record.updatedAt)
  const days = Math.floor(ms / 86_400_000)
  if (days >= 1) return `${days} day${days === 1 ? '' : 's'} ago`
  const hours = Math.floor(ms / 3_600_000)
  if (hours >= 1) return `${hours} h ago`
  const mins = Math.max(1, Math.floor(ms / 60_000))
  return `${mins} min ago`
}

export { PARTIAL_TTL_MS }
