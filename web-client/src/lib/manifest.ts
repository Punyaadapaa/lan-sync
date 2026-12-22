import { Sha256 } from './sha256.ts'
import { BLOCK_SIZE } from './transferProtocol.ts'

// Hashing reads slices from disk one at a time; a 4 GB file never sits in RAM.
const SLICE = 1024 * 1024

export interface FileManifest {
  sha256: string
  blockSize: number
  blocks: number
  blockHashes: string[]
}

export async function hashFile(
  file: Blob,
  blockSize = BLOCK_SIZE,
  onProgress?: (done: number, total: number) => void,
): Promise<FileManifest> {
  const full = new Sha256()
  const blockHashes: string[] = []
  let offset = 0
  while (offset < file.size) {
    const blockEnd = Math.min(offset + blockSize, file.size)
    const blockHash = new Sha256()
    while (offset < blockEnd) {
      const end = Math.min(offset + SLICE, blockEnd)
      const bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer())
      blockHash.update(bytes)
      full.update(bytes)
      offset = end
      onProgress?.(offset, file.size)
    }
    blockHashes.push(blockHash.digest())
  }
  return { sha256: full.digest(), blockSize, blocks: blockHashes.length, blockHashes }
}

export async function hashBlobRange(blob: Blob, start: number, end: number): Promise<string> {
  const hash = new Sha256()
  let offset = start
  while (offset < end) {
    const stop = Math.min(offset + SLICE, end)
    const bytes = new Uint8Array(await blob.slice(offset, stop).arrayBuffer())
    hash.update(bytes)
    offset = stop
  }
  return hash.digest()
}

export async function hashBlob(blob: Blob, onProgress?: (done: number, total: number) => void): Promise<string> {
  const hash = new Sha256()
  let offset = 0
  while (offset < blob.size) {
    const end = Math.min(offset + SLICE, blob.size)
    const bytes = new Uint8Array(await blob.slice(offset, end).arrayBuffer())
    hash.update(bytes)
    offset = end
    onProgress?.(offset, blob.size)
  }
  return hash.digest()
}
