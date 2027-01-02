// Strict writable external allowlist resolver for authorized Shared Deliverable Zones (symlink & sensitive-file safe).
import { lstat } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { isPelagoDataDirName } from '../../shared/app-lifecycle/pelago-data-places'
import {
  isDescendantOrEqual,
  isENOENT
} from '../filesystem/local-file-io/filesystem-path-containment'
import { assertWindowsUsableNewPath } from '../filesystem/windows-entry-name'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  assertCleanRawPath,
  assertNoSymlinkBetween,
  assertSafeRelativeSegments,
  canonicalAcrossWsl,
  PathSandboxError,
  toDisplayRelPath
} from './pelago-direct-path-primitives'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import { isOrdinaryDatabaseFile } from './pelago-direct-database-names'
import { hasSensitiveExternalRelativePath } from './pelago-direct-readonly-allowlist'

export type DirectWriteSandboxOptions = {
  /** Canonical directories outside `launchDirectory` authorized for read/write (e.g. Shared Deliverable Zones). */
  writableAllowedDirs?: readonly string[]
  /** Owner-named & chat-approved external write places (never mixed with `writableAllowedDirs`). */
  externalWriteScope?: ExternalWriteScope
}

const PROTECTED_WRITABLE_SEGMENTS = new Set([
  '.claude',
  '.agents',
  '.codex',
  '.cursor',
  '.gemini',
  '.vscode',
  '.github',
  '.husky',
  '.mcp.json',
  'bot-tools.json',
  'bot-tool-credentials.json',
  'agents.md',
  'claude.md',
  'soul.md',
  'memory.md',
  'bot.json'
])

/** Rejects agent/IDE configuration files and host-managed read-only `delegations/` report archives. */
export function hasProtectedWritableExternalPath(relPath: string): boolean {
  const segments = relPath
    .split(/[\\/]+/)
    .filter(Boolean)
    .map((segment) => segment.toLowerCase().replace(/[. ]+$/, ''))
  if (segments.length === 0) {
    return false
  }
  if (segments[0] === 'delegations') {
    return true
  }
  return segments.some(
    (segment) => PROTECTED_WRITABLE_SEGMENTS.has(segment) || isPelagoDataDirName(segment)
  )
}

/** These folders are the company's own, so an ordinary database there is somebody's work. */
const isClosedName = (rel: string): boolean =>
  (hasSensitiveExternalRelativePath(rel) && !isOrdinaryDatabaseFile(rel)) ||
  hasProtectedWritableExternalPath(rel)

function isSameCanonicalPath(a: string, b: string): boolean {
  return isDescendantOrEqual(a, b) && isDescendantOrEqual(b, a)
}

async function assertNoSymlinkUpToCanonicalDir(
  candidateAbs: string,
  realAllowedDir: string,
  rawLabel: string
): Promise<void> {
  let cur = candidateAbs
  for (let depth = 0; depth < 64; depth += 1) {
    const curReal = await canonicalAcrossWsl(cur).catch(() => null)
    if (curReal !== null && isSameCanonicalPath(curReal, realAllowedDir)) {
      return
    }
    const info = await lstat(windowsFsPath(cur)).catch((err: unknown) =>
      isENOENT(err) ? null : Promise.reject(err)
    )
    if (info?.isSymbolicLink()) {
      throw new PathSandboxError(`Refusing to traverse symbolic link "${rawLabel}".`)
    }
    const parent = dirname(cur)
    if (parent === cur) {
      return
    }
    cur = parent
  }
}

async function matchWritableAllowedTarget(
  cleaned: string,
  allowedDirs: readonly string[]
): Promise<{ realRoot: string; resolved: string; realTarget: string } | null> {
  const candidateAbs = resolve(windowsFsPath(cleaned))
  for (const allowedDir of allowedDirs) {
    if (!allowedDir || !isAbsolute(allowedDir)) {
      continue
    }
    const allowedRootAbs = resolve(windowsFsPath(allowedDir))
    const realRoot = await canonicalAcrossWsl(allowedRootAbs)
    let resolved: string | null = null
    if (isDescendantOrEqual(candidateAbs, realRoot)) {
      resolved = candidateAbs
    } else if (isDescendantOrEqual(candidateAbs, allowedRootAbs)) {
      const relFromRoot = relative(allowedRootAbs, candidateAbs)
      resolved = relFromRoot ? resolve(realRoot, relFromRoot) : realRoot
    }
    if (resolved === null) {
      continue
    }
    assertSafeRelativeSegments(realRoot, resolved)
    const rel = relative(realRoot, resolved)
    if (isClosedName(rel)) {
      throw new PathSandboxError(
        `Refusing to modify protected or sensitive file "${toDisplayRelPath(realRoot, resolved)}" in shared deliverable directory.`
      )
    }
    const realTarget = await canonicalAcrossWsl(resolved)
    if (!isDescendantOrEqual(realTarget, realRoot)) {
      throw new PathSandboxError(
        `Path "${cleaned}" escapes allowed shared deliverable directory "${allowedDir}".`
      )
    }
    assertSafeRelativeSegments(realRoot, realTarget)
    const realRel = relative(realRoot, realTarget)
    if (isClosedName(realRel)) {
      throw new PathSandboxError(
        `Refusing to modify protected or sensitive file "${toDisplayRelPath(realRoot, realTarget)}" in shared deliverable directory.`
      )
    }
    await assertNoSymlinkBetween(realRoot, resolved)
    await assertNoSymlinkBetween(realRoot, realTarget)
    await assertNoSymlinkUpToCanonicalDir(candidateAbs, realRoot, cleaned)
    return { realRoot, resolved, realTarget }
  }
  return null
}

/** Resolves an absolute path for creation or overwrite strictly inside `writableAllowedDirs`. */
export async function resolveAllowedExternalWritePath(
  rawPath: string,
  options?: DirectWriteSandboxOptions
): Promise<{ realRoot: string; targetPath: string; displayPath: string } | null> {
  if (!options?.writableAllowedDirs?.length) {
    return null
  }
  const cleaned = assertCleanRawPath(rawPath)
  if (!isAbsolute(cleaned)) {
    return null
  }
  const match = await matchWritableAllowedTarget(cleaned, options.writableAllowedDirs)
  if (!match) {
    return null
  }
  const { realRoot, resolved, realTarget } = match
  if (isSameCanonicalPath(realTarget, realRoot)) {
    throw new PathSandboxError('Cannot overwrite the shared deliverable root directory.')
  }
  try {
    await assertWindowsUsableNewPath(resolved)
  } catch (err) {
    throw err instanceof PathSandboxError
      ? err
      : new PathSandboxError(err instanceof Error ? err.message : String(err))
  }
  const fsTarget = windowsFsPath(resolved)
  const existingStat = await lstat(fsTarget).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (existingStat?.isSymbolicLink()) {
    throw new PathSandboxError(`Refusing to write through symbolic link "${cleaned}".`)
  }
  if (existingStat?.isDirectory()) {
    throw new PathSandboxError(`Path "${cleaned}" is a directory, not a file.`)
  }
  return { realRoot, targetPath: fsTarget, displayPath: toDisplayRelPath(realRoot, resolved) }
}

/** Resolves an existing regular file strictly inside `writableAllowedDirs` for deletion. */
export async function resolveAllowedExternalDeletePath(
  rawPath: string,
  options?: DirectWriteSandboxOptions
): Promise<{ realRoot: string; targetPath: string; displayPath: string } | null> {
  if (!options?.writableAllowedDirs?.length) {
    return null
  }
  const cleaned = assertCleanRawPath(rawPath)
  if (!isAbsolute(cleaned)) {
    return null
  }
  const match = await matchWritableAllowedTarget(cleaned, options.writableAllowedDirs)
  if (!match) {
    return null
  }
  const { realRoot, resolved, realTarget } = match
  if (isSameCanonicalPath(realTarget, realRoot)) {
    throw new PathSandboxError('Cannot delete the shared deliverable root directory.')
  }
  const fsTarget = windowsFsPath(resolved)
  const info = await lstat(fsTarget)
  if (info.isSymbolicLink()) {
    throw new PathSandboxError(`Refusing to delete symbolic link "${cleaned}".`)
  }
  if (!info.isFile()) {
    throw new PathSandboxError(`Path "${cleaned}" is not a regular file.`)
  }
  return { realRoot, targetPath: fsTarget, displayPath: toDisplayRelPath(realRoot, resolved) }
}
