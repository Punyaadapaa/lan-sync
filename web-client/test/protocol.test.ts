import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BLOCK_SIZE,
  HASH_CHUNK,
  MAX_BATCH_FILES,
  OFFER_MAX,
  OFFER_WINDOW_MS,
  PARTIAL_TTL_MS,
  OfferRateLimiter,
  bitmapComplete,
  bitmapCreate,
  bitmapHas,
  bitmapSet,
  blockCountFor,
  completeCount,
  isExpired,
  missingBlocks,
  partialKey,
  partialPercent,
  savedBytes,
  validateBatchOffer,
  validateBitmap,
  validateBlockHashes,
  validateFileOffer,
} from '../src/lib/transferProtocol.ts'
import { partialName } from '../src/lib/paths.ts'

const H = (c: string) => c.repeat(64)
const HASH_A = H('a')
const HASH_B = H('b')

function validOffer(over: Record<string, unknown> = {}) {
  return {
    transferId: 't-1',
    name: 'video.mp4',
    size: 9 * 1024 * 1024,
    sha256: HASH_A,
    blockSize: BLOCK_SIZE,
    blocks: 3,
    ...over,
  }
}

test('blockCountFor handles zero, exact and partial blocks', () => {
  assert.equal(blockCountFor(0), 0)
  assert.equal(blockCountFor(1), 1)
  assert.equal(blockCountFor(BLOCK_SIZE), 1)
  assert.equal(blockCountFor(BLOCK_SIZE + 1), 2)
  assert.equal(blockCountFor(-1), -1)
  assert.equal(blockCountFor(1.5), -1)
})

test('validateFileOffer accepts valid manifests and rejects tampered ones', () => {
  assert.equal(validateFileOffer(validOffer()), null)
  assert.equal(validateFileOffer(validOffer({ size: 0, blocks: 0 })), null)
  assert.equal(validateFileOffer(validOffer({ path: 'folder/video.mp4' })), null)

  const bad: Record<string, unknown>[] = [
    validOffer({ transferId: '' }),
    validOffer({ name: '' }),
    validOffer({ path: '../evil.mp4' }),
    validOffer({ path: 'C:\\evil.mp4' }),
    validOffer({ size: -1 }),
    validOffer({ size: 1.5 }),
    validOffer({ size: Number.MAX_SAFE_INTEGER }),
    validOffer({ sha256: 'abc' }),
    validOffer({ sha256: HASH_A.toUpperCase() }),
    validOffer({ blockSize: 1024 }),
    validOffer({ blocks: 4 }),
    validOffer({ blocks: 0 }),
    validOffer({ size: 0, blocks: 1 }),
    null,
    'offer',
  ]
  for (const raw of bad) assert.notEqual(validateFileOffer(raw), null, JSON.stringify(raw))
})

test('validateBlockHashes checks index and each hash', () => {
  const offer = { ...validOffer(), blocks: 3 } as Parameters<typeof validateBlockHashes>[0]
  assert.equal(validateBlockHashes(offer, 0, [HASH_A, HASH_B, HASH_A]), null)
  assert.equal(validateBlockHashes(offer, 2, [HASH_A]), null)
  assert.notEqual(validateBlockHashes(offer, 2, [HASH_A, HASH_B]), null)
  assert.notEqual(validateBlockHashes(offer, 3, [HASH_A]), null)
  assert.notEqual(validateBlockHashes(offer, -1, [HASH_A]), null)
  assert.notEqual(validateBlockHashes(offer, 0, []), null)
  assert.notEqual(validateBlockHashes(offer, 0, ['zz']), null)
  assert.notEqual(validateBlockHashes(offer, 0, new Array(HASH_CHUNK + 1).fill(HASH_A)), null)
  assert.notEqual(validateBlockHashes(offer, 1.5, [HASH_A]), null)
})

test('bitmap tracks verified blocks and reports missing ones', () => {
  const bm = bitmapCreate(4)
  assert.deepEqual(missingBlocks(bm), [0, 1, 2, 3])
  assert.equal(bitmapComplete(bm), false)
  bitmapSet(bm, 0)
  bitmapSet(bm, 2)
  bitmapSet(bm, 2)
  assert.equal(bitmapHas(bm, 2), true)
  assert.equal(bitmapHas(bm, 1), false)
  assert.deepEqual(missingBlocks(bm), [1, 3])
  assert.equal(completeCount(bm), 2)
  assert.equal(savedBytes(bm, 16 * 1024 * 1024, 4 * 1024 * 1024), 8 * 1024 * 1024)
  assert.equal(savedBytes(bm, 9 * 1024 * 1024, 4 * 1024 * 1024), 5 * 1024 * 1024)
  assert.equal(validateBitmap(bm, 4), true)
  assert.equal(validateBitmap(bm, 5), false)
  assert.equal(validateBitmap(new Uint8Array([2]), 1), false)
  assert.equal(validateBitmap([1], 1), false)
  bitmapSet(bm, 1)
  bitmapSet(bm, 3)
  assert.equal(bitmapComplete(bm), true)
  assert.equal(bitmapComplete(bitmapCreate(0)), true)
})

test('partial identity separates same names, peers and changed sources', () => {
  const a = { name: 'a.bin', path: 'a.bin', size: 10, sha256: HASH_A }
  const b = { name: 'a.bin', path: 'a.bin', size: 10, sha256: HASH_B }
  assert.notEqual(partialKey('peer1', a), partialKey('peer2', a))
  assert.notEqual(partialKey('peer1', a), partialKey('peer1', b))
  assert.notEqual(partialKey('peer1', a), partialKey('peer1', { ...a, size: 11 }))
  assert.notEqual(partialKey('peer1', a), partialKey('peer1', { ...a, path: 'sub/a.bin' }))
  assert.equal(partialKey('peer1', a), partialKey('peer1', { ...a }))
})

test('offer rate limiter is 5 per minute per peer with a fake clock', () => {
  let now = 1_000_000
  const rl = new OfferRateLimiter(() => now)
  for (let i = 0; i < OFFER_MAX; i++) assert.equal(rl.allow('p1'), true)
  assert.equal(rl.allow('p1'), false)
  assert.equal(rl.allow('p2'), true, 'other peers have their own budget')
  now += OFFER_WINDOW_MS - 1
  assert.equal(rl.allow('p1'), false)
  now += 1
  assert.equal(rl.allow('p1'), true, 'old hits expired from the window')
  assert.equal(rl.allow('p1'), true)
  now += 10
  assert.equal(rl.allow('p1'), true)
  assert.equal(rl.allow('p1'), true)
  assert.equal(rl.allow('p1'), true)
  assert.equal(rl.allow('p1'), false, 'new window budget is 5 again')
})

test('validateBatchOffer checks count, paths, duplicates, hashes and totals', () => {
  const file = (path: string, size: number) => ({ path, size, sha256: HASH_A, blockSize: BLOCK_SIZE, blocks: blockCountFor(size) })
  const ok = validateBatchOffer({
    batchId: 'b1',
    files: [file('a.txt', 1), file('dir/b.txt', 2)],
    dirs: ['empty'],
    totalSize: 3,
  })
  assert.ok('offer' in ok)
  if ('offer' in ok) {
    assert.equal(ok.offer.totalSize, 3)
    assert.deepEqual(ok.offer.dirs, ['empty'])
  }

  const bads: unknown[] = [
    null,
    { batchId: '', files: [file('a', 0)] },
    { batchId: 'b', files: [] },
    { batchId: 'b', files: new Array(MAX_BATCH_FILES + 1).fill(file('a', 0)) },
    { batchId: 'b', files: [file('a', 0), file('A', 0)] },
    { batchId: 'b', files: [{ ...file('a', 0), path: '../a' }] },
    { batchId: 'b', files: [{ ...file('a', 0), size: -1 }] },
    { batchId: 'b', files: [{ ...file('a', 0), sha256: 'nope' }] },
    { batchId: 'b', files: [{ ...file('a', 0), blocks: 1 }] },
    { batchId: 'b', files: [{ ...file('a', 0), blockSize: 1 }] },
    { batchId: 'b', files: [file('a', 1)], totalSize: 2 },
    { batchId: 'b', files: [file('a', Number.MAX_SAFE_INTEGER), file('b', 10)] },
    { batchId: 'b', files: [file('a', 0)], dirs: ['../x'] },
    { batchId: 'b', files: [file('a', 0)], dirs: Array(2001).fill('x') },
    {
      batchId: 'b',
      files: [file('x'.repeat(255), 0)],
      dirs: Array.from({ length: 2000 }, (_, i) => `${String(i).padStart(4, '0')}/${'y'.repeat(250)}`),
    },
  ]
  for (const raw of bads) assert.ok('error' in validateBatchOffer(raw), JSON.stringify(raw).slice(0, 80))
})

test('partial expiry and percent', () => {
  assert.equal(isExpired(0, PARTIAL_TTL_MS), false)
  assert.equal(isExpired(0, PARTIAL_TTL_MS + 1), true)
  const bm = bitmapCreate(4)
  bitmapSet(bm, 0)
  bitmapSet(bm, 1)
  assert.equal(partialPercent({ bitmap: bm, size: 16, blockSize: 4 }), 50)
  assert.equal(partialPercent({ bitmap: bitmapCreate(0), size: 0, blockSize: 4 }), 0)
  assert.equal(partialName('a.docx'), 'a.docx.lansync-part')
})
