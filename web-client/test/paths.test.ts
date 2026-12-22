import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PART_SUFFIX,
  partialName,
  sanitizeRelativePath,
  splitPath,
  stripPartSuffix,
  uniqueName,
} from '../src/lib/paths.ts'

test('accepts ordinary relative paths', () => {
  assert.deepEqual(sanitizeRelativePath('laporan.pdf'), { ok: true, path: 'laporan.pdf' })
  assert.deepEqual(sanitizeRelativePath('folder/sub/laporan (1).pdf'), { ok: true, path: 'folder/sub/laporan (1).pdf' })
  assert.deepEqual(sanitizeRelativePath('folder\\sub\\foto.jpg'), { ok: true, path: 'folder/sub/foto.jpg' })
  assert.deepEqual(sanitizeRelativePath('./a/b.txt'), { ok: true, path: 'a/b.txt' })
})

test('rejects traversal, absolute and drive paths', () => {
  for (const bad of [
    '../secret.txt',
    'a/../../b',
    'a/../b',
    '/etc/passwd',
    '//server/share/file',
    'C:\\Windows\\win.ini',
    'c:/temp/x',
    '\\\\server\\share\\file',
    'a//b',
    'a/',
    '',
    '.',
    '..',
    'a/./b',
    'a\\..\\b',
  ]) {
    const res = sanitizeRelativePath(bad)
    assert.equal(res.ok, false, `should reject ${JSON.stringify(bad)}`)
  }
})

test('rejects reserved Windows names, invalid characters and bad endings', () => {
  for (const bad of [
    'CON',
    'con.txt',
    'PRN.log',
    'aux',
    'NUL.bin',
    'COM1',
    'lpt9.txt',
    'folder/COM3',
    'a<b',
    'a>b',
    'a:b',
    'a"b',
    'a|b',
    'a?b',
    'a*b',
    'trailing.',
    'trailing ',
    'space /x',
    '...',
    'nul\u0000byte',
    'line\nbreak',
  ]) {
    assert.equal(sanitizeRelativePath(bad).ok, false, `should reject ${JSON.stringify(bad)}`)
  }
})

test('rejects overly long components, paths and deep trees', () => {
  assert.equal(sanitizeRelativePath('a'.repeat(256)).ok, false)
  assert.equal(sanitizeRelativePath('a'.repeat(255)).ok, true)
  assert.equal(sanitizeRelativePath('a/'.repeat(20) + 'x'.repeat(500)).ok, false)
  assert.equal(sanitizeRelativePath(Array(40).fill('d').join('/')).ok, false)
  assert.equal(sanitizeRelativePath(12).ok, false)
  assert.equal(sanitizeRelativePath('   ').ok, false)
})

test('uniqueName creates numbered collisions and keeps the extension', () => {
  const existing = new Set(['laporan.pdf', 'laporan (1).pdf'])
  assert.equal(uniqueName('laporan.pdf', (n) => existing.has(n)), 'laporan (2).pdf')
  assert.equal(uniqueName('baru.pdf', (n) => existing.has(n)), 'baru.pdf')
  assert.equal(uniqueName('.env', (n) => n === '.env'), '.env (1)')
  assert.equal(uniqueName('arsip.tar.gz', (n) => n === 'arsip.tar.gz'), 'arsip.tar (1).gz')
})

test('partial names are marked and reversible', () => {
  assert.equal(partialName('video.mp4'), `video.mp4${PART_SUFFIX}`)
  assert.equal(stripPartSuffix(partialName('video.mp4')), 'video.mp4')
  assert.equal(stripPartSuffix('video.mp4'), 'video.mp4')
  assert.deepEqual(splitPath('a/b/c.txt'), { dirs: ['a', 'b'], name: 'c.txt' })
})
