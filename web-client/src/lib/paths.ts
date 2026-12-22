// Relative paths in batch/folder manifests are untrusted input. Only regular
// safe relative paths survive; everything else is rejected with a reason the
// UI can show, never silently rewritten into something else.

export const MAX_PATH_BYTES = 512
export const MAX_COMPONENT_BYTES = 255
export const MAX_DEPTH = 32

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/
const INVALID_WINDOWS = /[<>:"|?*]/

const encoder = new TextEncoder()
export const byteLength = (text: string): number => encoder.encode(text).length

export type PathResult = { ok: true; path: string } | { ok: false; error: string }

export function sanitizeRelativePath(raw: unknown): PathResult {
  if (typeof raw !== 'string' || raw.length === 0) return { ok: false, error: 'Empty path' }
  if (CONTROL.test(raw)) return { ok: false, error: 'Path contains control characters' }
  let path = raw.normalize('NFC').replace(/\\/g, '/')
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) {
    return { ok: false, error: 'Absolute paths are not allowed' }
  }
  // A leading "./" is harmless, but any "." component is dropped only at the start.
  while (path.startsWith('./')) path = path.slice(2)
  if (!path) return { ok: false, error: 'Empty path' }
  const parts = path.split('/')
  if (parts.length > MAX_DEPTH) return { ok: false, error: 'Path is too deep' }
  const clean: string[] = []
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      return { ok: false, error: 'Path contains an empty or traversal segment' }
    }
    if (INVALID_WINDOWS.test(part)) return { ok: false, error: 'Path contains characters not allowed in file names' }
    if (/[. ]$/.test(part) || /^[. ]+$/.test(part)) {
      return { ok: false, error: 'File name ends with a dot or space' }
    }
    if (RESERVED.test(part)) return { ok: false, error: 'File name is reserved on Windows' }
    if (byteLength(part) > MAX_COMPONENT_BYTES) return { ok: false, error: 'File name is too long' }
    clean.push(part)
  }
  const joined = clean.join('/')
  if (byteLength(joined) > MAX_PATH_BYTES) return { ok: false, error: 'Path is too long' }
  return { ok: true, path: joined }
}

export function splitPath(path: string): { dirs: string[]; name: string } {
  const parts = path.split('/')
  const name = parts.pop() ?? path
  return { dirs: parts, name }
}

// "laporan (1).pdf" style collision names. Never returns an existing name.
export function uniqueName(desired: string, exists: (name: string) => boolean): string {
  if (!exists(desired)) return desired
  const dot = desired.lastIndexOf('.')
  const base = dot > 0 ? desired.slice(0, dot) : desired
  const ext = dot > 0 ? desired.slice(dot) : ''
  for (let i = 1; i < 10_000; i++) {
    const candidate = `${base} (${i})${ext}`
    if (!exists(candidate)) return candidate
  }
  return `${base} (${Date.now()})${ext}`
}

// Partial files are clearly marked while incomplete.
export const PART_SUFFIX = '.lansync-part'

export function partialName(finalName: string): string {
  return `${finalName}${PART_SUFFIX}`
}

export function stripPartSuffix(name: string): string {
  return name.endsWith(PART_SUFFIX) ? name.slice(0, -PART_SUFFIX.length) : name
}
