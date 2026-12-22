import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { hashBlob, hashBlobRange, hashFile } from '../src/lib/manifest.ts'
import { acceptBlock, bitmapComplete, bitmapCreate, bitmapSet, expandRuns, missingRuns, validateRuns } from '../src/lib/transferProtocol.ts'

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

test('hashFile streams a multi-block file and matches chunk hashes', async () => {
  const data = Buffer.alloc(10 * 1024 * 1024 + 123, 7)
  for (let i = 0; i < data.length; i += 4096) data[i] = i % 251
  const blob = new Blob([data])
  const manifest = await hashFile(blob, 4 * 1024 * 1024)
  assert.equal(manifest.sha256, sha(data))
  assert.equal(manifest.blocks, 3)
  assert.equal(manifest.blockHashes.length, 3)
  for (let i = 0; i < 3; i++) {
    const start = i * 4 * 1024 * 1024
    assert.equal(manifest.blockHashes[i], sha(data.subarray(start, Math.min(start + 4 * 1024 * 1024, data.length))))
  }
  assert.equal(await hashBlobRange(blob, 4 * 1024 * 1024, 8 * 1024 * 1024), manifest.blockHashes[1])
  assert.equal(await hashBlob(blob), manifest.sha256)
})

test('empty file has a full hash, zero blocks, no block hashes', async () => {
  const manifest = await hashFile(new Blob([]))
  assert.equal(manifest.blocks, 0)
  assert.deepEqual(manifest.blockHashes, [])
  assert.equal(manifest.sha256, sha(Buffer.alloc(0)))
})

test('missing runs are compact, valid and expandable', () => {
  const bm = bitmapCreate(10)
  assert.deepEqual(missingRuns(bm), [[0, 10]])
  bitmapSet(bm, 2)
  bitmapSet(bm, 3)
  bitmapSet(bm, 8)
  assert.deepEqual(missingRuns(bm), [[0, 2], [4, 4], [9, 1]])
  assert.deepEqual(expandRuns(missingRuns(bm)), [0, 1, 4, 5, 6, 7, 9])
  for (let i = 0; i < 10; i++) bitmapSet(bm, i)
  assert.equal(bitmapComplete(bm), true)
  assert.deepEqual(missingRuns(bm), [])
})

test('validateRuns rejects malformed, overlapping and out-of-range runs', () => {
  assert.deepEqual(validateRuns([[0, 2], [4, 1]], 5), [[0, 2], [4, 1]])
  for (const bad of [
    null,
    'x',
    [],
    [[0, 0]],
    [[-1, 1]],
    [[3, 3]],
    [[0, 1.5]],
    [[0, 2], [1, 1]],
    [[1, 1], [0, 1]],
    [[0, 2, 3]],
    [[0, '1']],
  ]) {
    assert.equal(validateRuns(bad, 5), null, JSON.stringify(bad))
  }
})

test('acceptBlock only marks a block whose hash matches the manifest', () => {
  const hashes = ['a', 'b', 'c']
  const bm = bitmapCreate(3)
  assert.equal(acceptBlock(hashes, bm, 0, 'a'), true)
  assert.equal(acceptBlock(hashes, bm, 1, 'BAD'), false)
  assert.equal(acceptBlock(hashes, bm, 9, 'a'), false)
  assert.equal(acceptBlock(hashes, bm, -1, 'a'), false)
  assert.deepEqual(missingRuns(bm), [[1, 2]])
})
