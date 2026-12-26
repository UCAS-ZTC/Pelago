// Session-isolated, secret-scrubbed tool output overflow store with 0o600 hardening & TTL cleanup (W1-02).
import { createHash, randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, open, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  isDescendantOrEqual,
  isENOENT
} from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { readDirectRegularTextFile } from './pelago-direct-file-io'
import {
  boundUtf8HeadTail,
  DIRECT_LLM_RESULT_BYTES,
  scrubDirectToolText
} from './pelago-direct-output-sanitizer'
import {
  DEFAULT_OVERFLOW_TTL_MS,
  pruneOverflowBaseDir,
  scheduleOpportunisticOverflowPrune
} from './pelago-direct-overflow-prune'
import {
  assertCleanRawPath,
  assertNoSymlinkBetween,
  canonicalAcrossWsl,
  PathSandboxError
} from './pelago-direct-path-primitives'

export { DEFAULT_OVERFLOW_TTL_MS }

export type OverflowSpillResult = {
  filePath: string
  safeSessionId: string
  safeCallId: string
  byteLength: number
  lineCount: number
}

export type SessionOverflowReadResolution =
  | { kind: 'not-overflow' }
  | { kind: 'allowed'; targetPath: string; displayPath: string }

/** Resolves the base directory for session-isolated overflow files. */
export function resolveDefaultOverflowBaseDir(overrideBaseDir?: string): string {
  if (overrideBaseDir?.trim()) {
    return resolve(overrideBaseDir.trim())
  }
  if (hasAppEnvironment()) {
    try {
      const userData = getAppEnvironment().getPath('userData')
      if (userData?.trim()) {
        return join(userData, 'pelago-direct-overflow')
      }
    } catch {
      // Fall back to OS temp dir if userData is unavailable.
    }
  }
  return join(tmpdir(), 'pelago-direct-overflow')
}

/** Deterministic collision-free, path-traversal-proof session directory segment. */
export function toSafeOverflowSessionId(sessionId: string): string {
  const trimmed = sessionId.trim()
  if (!trimmed) {
    throw new PathSandboxError('Overflow store requires a non-empty sessionId.')
  }
  const slug = trimmed.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32) || 'session'
  const hash = createHash('sha256').update(trimmed, 'utf8').digest('hex').slice(0, 16)
  return `${slug}-${hash}`
}

/** Deterministic safe filename stem for a tool call ID inside a session overflow directory. */
export function toSafeOverflowCallId(callId: string): string {
  const trimmed = callId.trim()
  if (!trimmed) {
    return `call-${randomUUID().slice(0, 12)}`
  }
  if (/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)) {
    return trimmed
  }
  const slug = trimmed.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40) || 'call'
  const hash = createHash('sha256').update(trimmed, 'utf8').digest('hex').slice(0, 10)
  return `${slug}-${hash}`
}

function countTextLines(text: string): number {
  if (!text) {
    return 0
  }
  let lines = 1
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      lines += 1
    }
  }
  return lines
}

async function writeOwnerOnlyFileAtomic(targetPath: string, content: string): Promise<void> {
  const fsTarget = windowsFsPath(targetPath)
  const existing = await lstat(fsTarget).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (existing?.isSymbolicLink() || existing?.isDirectory()) {
    throw new PathSandboxError('Refusing to overwrite symlink or directory in overflow store.')
  }
  const tmpPath = join(dirname(fsTarget), `.overflow-${randomUUID().slice(0, 12)}.tmp`)
  const handle = await open(tmpPath, 'wx', 0o600)
  try {
    await handle.writeFile(content, 'utf8')
    await handle.chmod(0o600).catch(() => undefined)
  } catch (err) {
    await handle.close().catch(() => undefined)
    await rm(tmpPath, { force: true }).catch(() => undefined)
    throw err
  }
  await handle.close()
  try {
    await rename(tmpPath, fsTarget)
    await chmod(fsTarget, 0o600).catch(() => undefined)
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => undefined)
    throw err
  }
}

/**
 * Scrubs `rawText` FIRST via `scrubDirectToolText` (ZERO raw secrets ever written to disk),
 * then persists it strictly under `<overflowBase>/<safeSessionId>/<safeCallId>.txt` with `0o600`.
 */
export async function spillScrubbedToolOverflow(args: {
  sessionId: string
  callId: string
  rawText: string
  vaultSecrets?: readonly string[]
  overflowBaseDir?: string
  ttlMs?: number
}): Promise<{ scrubbedText: string; spill: OverflowSpillResult | null }> {
  const scrubbedText = scrubDirectToolText(args.rawText, args.vaultSecrets ?? [])
  if (!args.sessionId.trim() || !scrubbedText) {
    return { scrubbedText, spill: null }
  }
  try {
    const baseDir = resolveDefaultOverflowBaseDir(args.overflowBaseDir)
    const safeSessionId = toSafeOverflowSessionId(args.sessionId)
    const safeCallId = toSafeOverflowCallId(args.callId)
    const sessionDir = join(baseDir, safeSessionId)
    await mkdir(baseDir, { recursive: true, mode: 0o700 })
    await chmod(baseDir, 0o700).catch(() => undefined)
    await mkdir(sessionDir, { recursive: true, mode: 0o700 })
    await chmod(sessionDir, 0o700).catch(() => undefined)
    const realBase = await canonicalAcrossWsl(baseDir)
    const realSessionDir = await canonicalAcrossWsl(sessionDir)
    if (!isDescendantOrEqual(realSessionDir, realBase)) {
      throw new PathSandboxError('Session overflow directory escaped overflow store root.')
    }
    await assertNoSymlinkBetween(realBase, sessionDir)
    const filePath = join(realSessionDir, `${safeCallId}.txt`)
    await writeOwnerOnlyFileAtomic(filePath, scrubbedText)
    const byteLength = Buffer.byteLength(scrubbedText, 'utf8')
    const lineCount = countTextLines(scrubbedText)
    scheduleOpportunisticOverflowPrune(realBase, args.ttlMs ?? DEFAULT_OVERFLOW_TTL_MS)
    return { scrubbedText, spill: { filePath, safeSessionId, safeCallId, byteLength, lineCount } }
  } catch {
    return { scrubbedText, spill: null }
  }
}

/** Formats a compact preview plus session-scoped retrieval hint when output exceeds `maxBytes`. */
export async function buildScrubbedLlmToolTextWithOverflow(args: {
  sessionId?: string
  callId: string
  rawText: string
  vaultSecrets?: readonly string[]
  maxBytes?: number
  overflowBaseDir?: string
  ttlMs?: number
}): Promise<{ text: string; spill: OverflowSpillResult | null }> {
  const cap =
    args.maxBytes !== undefined && Number.isFinite(args.maxBytes) && args.maxBytes >= 512
      ? Math.floor(args.maxBytes)
      : DIRECT_LLM_RESULT_BYTES
  const scrubbed = scrubDirectToolText(args.rawText, args.vaultSecrets ?? [])
  if (Buffer.byteLength(scrubbed, 'utf8') <= cap) {
    return { text: scrubbed, spill: null }
  }
  if (!args.sessionId?.trim()) {
    return { text: boundUtf8HeadTail(scrubbed, cap).text, spill: null }
  }
  const { spill } = await spillScrubbedToolOverflow({
    sessionId: args.sessionId,
    callId: args.callId,
    rawText: scrubbed,
    vaultSecrets: args.vaultSecrets,
    overflowBaseDir: args.overflowBaseDir,
    ttlMs: args.ttlMs
  })
  if (!spill) {
    return { text: boundUtf8HeadTail(scrubbed, cap).text, spill: null }
  }
  const footer =
    `\n\n[Overflow output (${spill.byteLength} bytes, ${spill.lineCount} lines, scrubbed) saved for this session at: ` +
    `${spill.filePath} -- use read_file(path=${JSON.stringify(spill.filePath)}, start_line=..., end_line=...) to inspect omitted sections.]`
  const previewBudget = Math.max(256, cap - Buffer.byteLength(footer, 'utf8'))
  return { text: `${boundUtf8HeadTail(scrubbed, previewBudget).text}${footer}`, spill }
}

/**
 * Enforces strict session-scoped read access for overflow store files.
 * Throws `PathSandboxError` on any cross-session or symlink traversal attempt.
 */
export async function resolveSessionOverflowReadPath(
  sessionId: string,
  rawPath: string,
  overflowBaseDir?: string
): Promise<SessionOverflowReadResolution> {
  const cleaned = assertCleanRawPath(rawPath)
  if (!isAbsolute(cleaned)) {
    return { kind: 'not-overflow' }
  }
  const baseDir = resolveDefaultOverflowBaseDir(overflowBaseDir)
  const baseAbs = resolve(windowsFsPath(baseDir))
  const realBase = await canonicalAcrossWsl(baseAbs).catch(() => baseAbs)
  const candidateAbs = resolve(windowsFsPath(cleaned))
  const realCandidate = await canonicalAcrossWsl(candidateAbs).catch(() => null)
  const underBase =
    isDescendantOrEqual(candidateAbs, baseAbs) ||
    isDescendantOrEqual(candidateAbs, realBase) ||
    (realCandidate !== null && isDescendantOrEqual(realCandidate, realBase))
  if (!underBase) {
    return { kind: 'not-overflow' }
  }
  if (!sessionId.trim()) {
    throw new PathSandboxError('Refusing overflow read without an active sessionId.')
  }
  const safeSessionId = toSafeOverflowSessionId(sessionId)
  const ownSessionDir = join(realBase, safeSessionId)
  const realOwnSessionDir = await canonicalAcrossWsl(ownSessionDir).catch(() => ownSessionDir)
  const targetForCheck = realCandidate ?? candidateAbs
  if (!isDescendantOrEqual(targetForCheck, realOwnSessionDir)) {
    throw new PathSandboxError(
      'Refusing cross-session overflow read: file does not belong to the active session.'
    )
  }
  const rel = relative(realOwnSessionDir, targetForCheck)
  if (!rel || rel === '.' || rel.includes('/') || rel.includes('\\') || rel === '..') {
    throw new PathSandboxError('Refusing invalid overflow file path.')
  }
  await assertNoSymlinkBetween(realBase, candidateAbs)
  const fsTarget = windowsFsPath(targetForCheck)
  const info = await lstat(fsTarget)
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new PathSandboxError('Refusing overflow read: target is not a regular file.')
  }
  return { kind: 'allowed', targetPath: fsTarget, displayPath: `overflow/${rel}` }
}

/** Programmatically retrieves a scrubbed overflow file strictly scoped to `sessionId`. */
export async function readSessionOverflowFile(args: {
  sessionId: string
  filePath: string
  overflowBaseDir?: string
  startLine?: number
  endLine?: number
}): Promise<{ text: string; totalLines: number; displayPath: string }> {
  const resolved = await resolveSessionOverflowReadPath(
    args.sessionId,
    args.filePath,
    args.overflowBaseDir
  )
  if (resolved.kind !== 'allowed') {
    throw new PathSandboxError('Path is not inside the active session overflow store.')
  }
  const full = await readDirectRegularTextFile(resolved.targetPath, resolved.displayPath)
  const lines = full ? full.split(/\r?\n/) : []
  const totalLines = lines.length
  if (args.startLine === undefined && args.endLine === undefined) {
    return { text: full, totalLines, displayPath: resolved.displayPath }
  }
  const start = Math.max(1, Math.floor(args.startLine ?? 1))
  const end = Math.min(totalLines, Math.floor(args.endLine ?? totalLines))
  if (end < start || start > totalLines) {
    return { text: '', totalLines, displayPath: resolved.displayPath }
  }
  return { text: lines.slice(start - 1, end).join('\n'), totalLines, displayPath: resolved.displayPath }
}

export async function pruneOverflowStore(options: {
  overflowBaseDir?: string
  ttlMs?: number
  nowMs?: number
  maxFilesPerSession?: number
  maxTotalFiles?: number
  maxTotalBytes?: number
} = {}): Promise<{ removedFiles: number; removedDirs: number }> {
  return pruneOverflowBaseDir(resolveDefaultOverflowBaseDir(options.overflowBaseDir), options)
}
