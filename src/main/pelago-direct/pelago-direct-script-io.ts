// Bounded O_NOFOLLOW script reading, script kind detection, import path resolution, and TOCTOU pin verification.
import { createHash } from 'node:crypto'
import { closeSync, constants as fsConstants, existsSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { extname, isAbsolute, join, posix, relative, resolve } from 'node:path'
import { isDescendantOrEqual, isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { readDirectRegularTextFileWithBytes } from './pelago-direct-file-io'
import { resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import { type DirectReadScope, readableFolders } from './pelago-direct-plain-read'

export const MAX_ORDINARY_SCRIPT_BYTES = 256 * 1024
const UTF8_FATAL = new TextDecoder('utf-8', { fatal: true })

export type OrdinaryWorkScriptPin = { absPath: string; displayPath: string; sha256: string }
export type ScriptKind = 'python' | 'js' | 'powershell' | 'shell'

export const DIRECT_SCRIPT_EXTS: Readonly<Record<string, ScriptKind>> = {
  '.py': 'python', '.pyw': 'python',
  '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.ts': 'js', '.mts': 'js', '.cts': 'js',
  '.ps1': 'powershell', '.psm1': 'powershell',
  '.sh': 'shell', '.bash': 'shell', '.zsh': 'shell', '.bat': 'shell', '.cmd': 'shell'
}

export type SyncScriptReadResult =
  | { kind: 'ok'; absPath: string; displayPath: string; text: string; sha256: string }
  | { kind: 'sensitive'; reason: string }
  | { kind: 'opaque'; reason: string }

const sha256Hex = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex')

function buildSyncReadFlags(): number {
  let flags = fsConstants.O_RDONLY
  if (typeof fsConstants.O_NONBLOCK === 'number') { flags |= fsConstants.O_NONBLOCK }
  if (typeof fsConstants.O_NOFOLLOW === 'number') { flags |= fsConstants.O_NOFOLLOW }
  return flags
}

export function readScriptFileNoFollowSync(
  matchedRoot: string,
  resolvedPosix: string,
  displayPath: string
): SyncScriptReadResult {
  const absRoot = resolve(windowsFsPath(matchedRoot))
  if (!existsSync(absRoot)) { return { kind: 'opaque', reason: 'missing_root' } }
  let realRoot: string
  try { realRoot = realpathSync(absRoot) } catch { return { kind: 'opaque', reason: 'unreadable_root' } }
  const absTarget = resolve(windowsFsPath(resolvedPosix))
  let rel = relative(absRoot, absTarget)
  if (rel.startsWith('..') || isAbsolute(rel)) { rel = relative(realRoot, absTarget) }
  if (rel.startsWith('..') || isAbsolute(rel)) { return { kind: 'sensitive', reason: 'escape_root' } }
  let cur = realRoot
  for (const seg of rel.split(/[\\/]+/).filter(Boolean)) {
    cur = join(cur, seg)
    try {
      if (lstatSync(windowsFsPath(cur)).isSymbolicLink()) { return { kind: 'sensitive', reason: 'symlink_script' } }
    } catch (err) {
      return isENOENT(err) ? { kind: 'opaque', reason: 'missing_script' } : { kind: 'opaque', reason: 'stat_failed' }
    }
  }
  let realTarget: string
  let preLstat: ReturnType<typeof lstatSync>
  try {
    preLstat = lstatSync(windowsFsPath(cur), { bigint: true })
    if (preLstat.isSymbolicLink()) { return { kind: 'sensitive', reason: 'symlink_script' } }
    if (!preLstat.isFile()) { return { kind: 'opaque', reason: 'not_regular_file' } }
    realTarget = realpathSync(windowsFsPath(cur))
    if (!isDescendantOrEqual(realTarget, realRoot)) { return { kind: 'sensitive', reason: 'escape_root' } }
  } catch (err) {
    return isENOENT(err) ? { kind: 'opaque', reason: 'missing_script' } : { kind: 'opaque', reason: 'stat_failed' }
  }
  let fd: number
  try {
    fd = openSync(windowsFsPath(cur), buildSyncReadFlags())
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code === 'ELOOP') { return { kind: 'sensitive', reason: 'symlink_script' } }
    return { kind: 'opaque', reason: code === 'ENOENT' ? 'missing_script' : 'open_failed' }
  }
  try {
    const st = fstatSync(fd, { bigint: true })
    if (!st.isFile()) { return { kind: 'opaque', reason: 'not_regular_file' } }
    // On Windows O_NOFOLLOW is not enforced by openSync; confirm the opened handle still matches pre-open identity.
    if (process.platform === 'win32') {
      const postReal = realpathSync(windowsFsPath(cur))
      const sameReal = postReal.replace(/^\\\\\?\\/, '').toLowerCase() === realTarget.replace(/^\\\\\?\\/, '').toLowerCase()
      if (st.dev !== preLstat.dev || st.ino !== preLstat.ino || !sameReal) {
        return { kind: 'sensitive', reason: 'toctou_during_open' }
      }
    }
    if (st.size > BigInt(MAX_ORDINARY_SCRIPT_BYTES)) { return { kind: 'opaque', reason: 'script_too_large' } }
    const buf = Buffer.alloc(MAX_ORDINARY_SCRIPT_BYTES + 1)
    let total = 0
    while (total < buf.length) {
      const n = readSync(fd, buf, total, buf.length - total, null)
      if (n <= 0) { break }
      total += n
    }
    if (total > MAX_ORDINARY_SCRIPT_BYTES) { return { kind: 'opaque', reason: 'script_too_large' } }
    const raw = buf.subarray(0, total)
    if (raw.includes(0)) { return { kind: 'opaque', reason: 'binary_script' } }
    try {
      return { kind: 'ok', absPath: realTarget, displayPath, text: UTF8_FATAL.decode(raw), sha256: sha256Hex(raw) }
    } catch {
      return { kind: 'opaque', reason: 'binary_script' }
    }
  } finally {
    closeSync(fd)
  }
}

export function detectScriptKind(filePath: string, text: string, hint?: ScriptKind): ScriptKind {
  const byExt = DIRECT_SCRIPT_EXTS[extname(filePath).toLowerCase()]
  if (byExt) { return byExt }
  if (hint) { return hint }
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  if (firstLine.startsWith('#!')) {
    if (/\bpython\b/i.test(firstLine)) { return 'python' }
    if (/\b(?:node|deno|bun|tsx|ts-node)\b/i.test(firstLine)) { return 'js' }
    if (/\b(?:pwsh|powershell)\b/i.test(firstLine)) { return 'powershell' }
  }
  return 'shell'
}

export function resolveLocalImportCandidates(spec: string, baseDir: string, kind: ScriptKind, isRelative: boolean): string[] {
  if (kind === 'python') {
    if (isRelative) {
      const dots = /^(\.+)(.*)$/.exec(spec)
      if (!dots) { return [] }
      const up = '../'.repeat(Math.max(0, dots[1]!.length - 1))
      const rel = dots[2]!.replaceAll('.', '/')
      const stem = posix.join(baseDir, up, rel)
      return rel ? [`${stem}.py`, `${stem}/__init__.py`] : []
    }
    const rel = spec.replaceAll('.', '/')
    return [posix.join(baseDir, `${rel}.py`), posix.join(baseDir, rel, '__init__.py')]
  }
  if (kind === 'js') {
    const stem = posix.join(baseDir, spec)
    return extname(spec)
      ? [stem]
      : ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '/index.js', '/index.mjs', '/index.ts', '/index.cjs'].map((ext) => `${stem}${ext}`)
  }
  return [posix.join(baseDir, spec)]
}

/** Verifies every pinned script file still matches its checked SHA-256 via the sandboxed O_NOFOLLOW reader. */
export async function verifyOrdinaryWorkScriptPins(
  pins: readonly OrdinaryWorkScriptPin[],
  scope: DirectReadScope & { launchDirectory: string }
): Promise<string | null> {
  if (pins.length === 0) { return null }
  const readOpts = {
    readonlyAllowedDirs: [...(scope.readonlyAllowedDirs ?? []), ...readableFolders(scope)],
    readonlyAllowedFiles: scope.readonlyAllowedFiles,
    subordinateHomes: scope.subordinateHomes,
    writableAllowedDirs: scope.writableAllowedDirs,
    actsForOwner: scope.actsForOwner
  }
  for (const pin of pins) {
    try {
      const resolved = await resolveSandboxedReadPath(scope.launchDirectory, pin.absPath, readOpts)
      const { rawBytes } = await readDirectRegularTextFileWithBytes(
        resolved.targetPath,
        resolved.displayPath,
        MAX_ORDINARY_SCRIPT_BYTES
      )
      if (sha256Hex(rawBytes) !== pin.sha256) {
        return `Nothing was run. The script file "${pin.displayPath}" changed after it was checked. Review it and try again.`
      }
    } catch {
      return `Nothing was run. The script file "${pin.displayPath}" changed or became unreadable after it was checked.`
    }
  }
  return null
}

/** True when any existing segment from `rootDir` to `targetPath` is a symlink or escapes `realRoot`; non-existent segments return false. */
export function hasExistingDiskSymlinkEscape(rootDir: string, targetPath: string): boolean {
  try {
    const absRoot = resolve(windowsFsPath(rootDir))
    if (!existsSync(absRoot)) { return false }
    const realRoot = realpathSync(absRoot)
    const absTarget = resolve(windowsFsPath(targetPath))
    let rel = relative(absRoot, absTarget)
    if (rel.startsWith('..') || isAbsolute(rel)) { rel = relative(realRoot, absTarget) }
    if (rel.startsWith('..') || isAbsolute(rel)) { return true }
    let cur = realRoot
    for (const seg of rel.split(/[\\/]+/).filter(Boolean)) {
      cur = join(cur, seg)
      try {
        if (lstatSync(windowsFsPath(cur)).isSymbolicLink()) { return true }
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code
        if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ENAMETOOLONG' || code === 'EINVAL') { return false }
        return true
      }
    }
    return !isDescendantOrEqual(realpathSync(windowsFsPath(cur)), realRoot)
  } catch {
    return false
  }
}

/** Lexes Python source into comment-free code (string bodies stripped) and extracted string literals. */
export function lexPythonSource(source: string): { code: string; strings: string[] } {
  const strings: string[] = []
  let code = ''
  let i = 0
  while (i < source.length) {
    const ch = source[i]!
    if (ch === '#') { while (i < source.length && source[i] !== '\n') { i += 1 }; continue }
    const triple = source.slice(i, i + 3)
    if (triple === '"""' || triple === "'''") {
      const end = source.indexOf(triple, i + 3)
      strings.push(end === -1 ? source.slice(i + 3) : source.slice(i + 3, end))
      code += ' "" '
      i = end === -1 ? source.length : end + 3
      continue
    }
    if (ch === '"' || ch === "'") {
      let body = ''
      i += 1
      while (i < source.length && source[i] !== ch) {
        if (source[i] === '\\' && i + 1 < source.length) { body += source[i + 1]!; i += 2 }
        else if (source[i] === '\n') { break }
        else { body += source[i]!; i += 1 }
      }
      if (source[i] === ch) { i += 1 }
      strings.push(body)
      code += ' "" '
      continue
    }
    code += ch
    i += 1
  }
  return { code, strings }
}

/** Lexes JS/TS source into comment-free code (preserving single-line specifiers) and extracted string literals. */
export function lexJsSource(source: string): { code: string; strings: string[] } {
  const strings: string[] = []
  let code = ''
  let i = 0
  while (i < source.length) {
    const ch = source[i]!
    const next = source[i + 1] ?? ''
    if (ch === '/' && next === '/') { while (i < source.length && source[i] !== '\n') { i += 1 }; continue }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      i = end === -1 ? source.length : end + 2
      code += ' '
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      let body = ''
      i += 1
      while (i < source.length && source[i] !== ch) {
        if (source[i] === '\\' && i + 1 < source.length) { body += source[i + 1]!; i += 2 }
        else if (ch !== '`' && source[i] === '\n') { break }
        else { body += source[i]!; i += 1 }
      }
      if (source[i] === ch) { i += 1 }
      strings.push(body)
      code += ` "${body.replace(/["\\\r\n]/g, '')}" `
      continue
    }
    code += ch
    i += 1
  }
  return { code, strings }
}
