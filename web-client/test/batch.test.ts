import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { TransferManager } from '../src/lib/transfer.ts'
import { fileInDir, type DirHandleLike, type FileHandleLike } from '../src/lib/partials.ts'
import { BLOCK_SIZE } from '../src/lib/transferProtocol.ts'

const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const tick = () => new Promise((resolve) => setTimeout(resolve, 20))

interface FakeTransfer {
  id: string
  state: string
  bytes: number
  batch?: { count: number; done: number; failed: number; skipped: number }
}

function setup() {
  const sent: Array<Record<string, unknown>> = []
  const manager = new TransferManager({ onChange: () => {}, onSignal: () => true, onNotice: () => {} })
  const channel = {
    readyState: 'open',
    binaryType: 'arraybuffer',
    send: (data: string) => {
      sent.push(JSON.parse(data))
    },
  }
  const link = { conn: 'inc-1', peerId: 'p1', pc: {}, remoteSet: false, ice: [], channel, current: null, pending: undefined, closed: false }
  const m = manager as unknown as {
    inc: Map<string, unknown>
    names: Map<string, string>
    transfers: Map<string, FakeTransfer>
    handleIncomingControl: (l: unknown, raw: string) => void
    handleIncoming: (l: unknown, data: ArrayBuffer) => void
  }
  m.inc.set('inc-1', link)
  m.names.set('p1', 'Peer')
  return { manager, m, link, sent }
}

const raw = (data: Buffer): ArrayBuffer => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer

function offer(id: string, path: string, data: Buffer) {
  return JSON.stringify({
    k: 'file',
    id,
    transferId: id,
    protocolVersion: 2,
    sender: 'dev-1',
    batchId: 'b1',
    name: path.split('/').pop(),
    path,
    size: data.length,
    sha256: sha(data),
    blockSize: BLOCK_SIZE,
    blocks: 1,
  })
}

async function receiveFile(t: ReturnType<typeof setup>, id: string, path: string, data: Buffer) {
  const { m, link, sent } = t
  m.handleIncomingControl(link, offer(id, path, data))
  await tick()
  assert.equal(sent.at(-1)?.k, 'accept')
  m.handleIncomingControl(link, JSON.stringify({ k: 'hashes', id, start: 0, hashes: [sha(data)] }))
  m.handleIncomingControl(link, JSON.stringify({ k: 'hashes-end', id }))
  await tick()
  assert.equal(sent.at(-1)?.k, 'need')
  m.handleIncomingControl(link, JSON.stringify({ k: 'block', id, index: 0 }))
  m.handleIncoming(link, raw(data))
  m.handleIncomingControl(link, JSON.stringify({ k: 'block-end', id, index: 0 }))
  await tick()
  assert.equal(sent.at(-1)?.k, 'block-ok')
  m.handleIncomingControl(link, JSON.stringify({ k: 'done', id, sha256: sha(data) }))
  await tick()
  assert.equal(sent.at(-1)?.k, 'ok')
}

function batchMessage(a: Buffer, b: Buffer) {
  return JSON.stringify({
    k: 'batch',
    batchId: 'b1',
    dirs: [],
    totalSize: a.length + b.length,
    files: [
      { path: 'a.txt', size: a.length, sha256: sha(a), blockSize: BLOCK_SIZE, blocks: 1 },
      { path: 'docs/b.txt', size: b.length, sha256: sha(b), blockSize: BLOCK_SIZE, blocks: 1 },
    ],
  })
}

test('receiver batch: one prompt, sequential files, summary completes', async () => {
  const t = setup()
  const { manager, m, link, sent } = t
  const a = Buffer.from('hello batch')
  const b = Buffer.from('second file content')

  m.handleIncomingControl(link, batchMessage(a, b))
  const list = [...m.transfers.values()]
  assert.equal(list.length, 1)
  assert.equal(list[0].state, 'pending')
  assert.equal(list[0].batch?.count, 2)
  assert.equal(sent.length, 0)

  await manager.acceptTransfer('b1')
  assert.deepEqual(sent[0], { k: 'accept', id: 'b1' })
  assert.equal(m.transfers.get('b1')?.state, 'receiving')

  await receiveFile(t, 'f1', 'a.txt', a)
  assert.equal(m.transfers.get('f1')?.state, 'verified')
  assert.equal(m.transfers.get('b1')?.batch?.done, 1)
  assert.equal(m.transfers.get('b1')?.state, 'receiving')

  await receiveFile(t, 'f2', 'docs/b.txt', b)
  assert.equal(m.transfers.get('f2')?.state, 'verified')
  assert.equal(m.transfers.get('b1')?.batch?.done, 2)
  assert.equal(m.transfers.get('b1')?.bytes, a.length + b.length)
  assert.equal(m.transfers.get('b1')?.state, 'verified')
  manager.stop()
})

test('receiver batch: failed file is counted and retry asks only for it', async () => {
  const t = setup()
  const { manager, m, link, sent } = t
  const a = Buffer.from('hello batch')
  const b = Buffer.from('second file content')

  m.handleIncomingControl(link, batchMessage(a, b))
  await manager.acceptTransfer('b1')

  // Out-of-range hash chunk makes the receiver fail this file.
  m.handleIncomingControl(link, offer('f1', 'a.txt', a))
  await tick()
  m.handleIncomingControl(link, JSON.stringify({ k: 'hashes', id: 'f1', start: 5, hashes: [sha(a)] }))
  await tick()
  assert.equal(m.transfers.get('f1')?.state, 'failed')
  assert.equal(m.transfers.get('b1')?.batch?.failed, 1)
  assert.equal(m.transfers.get('b1')?.state, 'receiving')

  await receiveFile(t, 'f2', 'docs/b.txt', b)
  assert.equal(m.transfers.get('b1')?.state, 'verified')
  assert.equal(m.transfers.get('b1')?.batch?.done, 1)
  assert.equal(m.transfers.get('b1')?.batch?.failed, 1)

  manager.retryBatchFiles('b1')
  assert.deepEqual(sent.at(-1), { k: 'retry', id: 'f1' })
  assert.equal(m.transfers.get('b1')?.batch?.failed, 0)
  assert.equal(m.transfers.get('b1')?.state, 'receiving')

  await receiveFile(t, 'f1', 'a.txt', a)
  assert.equal(m.transfers.get('b1')?.batch?.done, 2)
  assert.equal(m.transfers.get('b1')?.state, 'verified')
  manager.stop()
})

test('batch paths keep subfolders and rename name collisions', async () => {
  const files = new Map<string, FileHandleLike>()
  const dirs = new Map<string, ReturnType<typeof makeDir>>()
  const root: DirHandleLike = {
    kind: 'directory',
    name: 'root',
    async getFileHandle(name, options) {
      const hit = files.get(name)
      if (hit) return hit
      if (!options?.create) throw new Error('NotFoundError')
      const handle: FileHandleLike = {
        kind: 'file',
        name,
        getFile: async () => new Blob([]),
        createWritable: async () => ({ write: async () => {}, close: async () => {} }),
      }
      files.set(name, handle)
      return handle
    },
    async getDirectoryHandle(name, options) {
      const hit = dirs.get(name)
      if (hit) return hit.dir
      if (!options?.create) throw new Error('NotFoundError')
      const made = makeDir(name)
      dirs.set(name, made)
      return made.dir
    },
    async removeEntry(name) {
      files.delete(name)
      dirs.delete(name)
    },
  }
  function makeDir(name: string): { dir: DirHandleLike; files: Map<string, FileHandleLike> } {
    const own = new Map<string, FileHandleLike>()
    const dir: DirHandleLike = {
      kind: 'directory',
      name,
      async getFileHandle(file, options) {
        const hit = own.get(file)
        if (hit) return hit
        if (!options?.create) throw new Error('NotFoundError')
        const handle: FileHandleLike = { kind: 'file', name: file, getFile: async () => new Blob([]), createWritable: async () => ({ write: async () => {}, close: async () => {} }) }
        own.set(file, handle)
        return handle
      },
      async getDirectoryHandle() {
        throw new Error('NotFoundError')
      },
      async removeEntry(entry) {
        own.delete(entry)
      },
    }
    return { dir, files: own }
  }

  const first = await fileInDir(root, 'docs/report.txt')
  assert.equal(first.name, 'report.txt')
  const docs = dirs.get('docs')
  assert.ok(docs?.files.has('report.txt'))
  const second = await fileInDir(root, 'docs/report.txt')
  assert.equal(second.name, 'report (1).txt')
  const third = await fileInDir(root, 'docs/report.txt')
  assert.equal(third.name, 'report (2).txt')
  assert.equal(docs?.files.get('report.txt'), first)
})
