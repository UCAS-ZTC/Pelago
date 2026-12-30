// Target-directory boundary resolution and symlink-safe filesystem helpers for read-only `git` commands.
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import {
  isPathWithinFolderCaseAware,
  registeredProjectFolders,
  type RegisteredProjectScope
} from '../bots/pelago-registered-project-filter'
import { isDescendantOrEqual, isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { hasUnsafeWindowsSegment } from './pelago-direct-plain-read'
import { isSensitiveExternalPathSegment } from './pelago-direct-readonly-allowlist'

const WIN_DRIVE_PREFIX_RE = /^[a-z]:[\\/]/i
export const UNSAFE_RAW_DIR_RE = /[\p{Cc}*?[\]]|^~|^[\\/]{2}|(?:^|[\\/])\.\.(?:$|[\\/])/u

function normPosix(raw: string): string {
  return posix.normalize(raw.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
}

function isAbsPosix(p: string): boolean {
  return p.startsWith('/') || /^[a-z]:\//i.test(p)
}

function withinFolder(candidate: string, root: string, platform?: NodeJS.Platform): boolean {
  return isPathWithinFolderCaseAware(candidate, root, platform)
}

/** All folders an employee may inspect with `git -C`, including live owner-registered project roots. */
export function allReadableGitFolders(scope: RegisteredProjectScope): string[] {
  const raw =
    scope.actsForOwner === false
      ? [scope.launchDirectory]
      : [
          scope.launchDirectory,
          ...(scope.writableAllowedDirs ?? []),
          ...(scope.readonlyAllowedDirs ?? []),
          ...registeredProjectFolders(scope),
          ...(scope.subordinateHomes ?? []),
          ...(scope.sessionTempDirs ?? [])
        ]
  const seen = new Set<string>()
  const out: string[] = []
  const platform = scope.platform ?? process.platform
  for (const entry of raw) {
    const trimmed = entry?.trim()
    if (!trimmed) { continue }
    const norm = normPosix(trimmed)
    const key = platform === 'win32' || WIN_DRIVE_PREFIX_RE.test(norm) ? norm.toLowerCase() : norm
    if (!seen.has(key)) {
      seen.add(key)
      out.push(trimmed)
    }
  }
  return out
}

export type ResolvedReadOnlyGitDir = {
  targetDir: string
  matchedRoot: string
  allowedRoots: string[]
}

/** Validates and resolves a `git -C <dir>` (or `cwd`) target against the employee's readable folders. */
export function resolveReadOnlyGitTargetDir(
  rawDir: string | undefined,
  scope: RegisteredProjectScope,
  cwd?: string
): ResolvedReadOnlyGitDir | null {
  const allowedRoots = allReadableGitFolders(scope)
  if (allowedRoots.length === 0 || (rawDir !== undefined && scope.actsForOwner === false)) {
    return null
  }
  const dirToCheck = rawDir ?? cwd ?? scope.launchDirectory
  if (!dirToCheck) {
    return null
  }
  const isWinScope =
    (scope.platform ?? process.platform) === 'win32' ||
    allowedRoots.some((root) => WIN_DRIVE_PREFIX_RE.test(root))
  if (rawDir !== undefined || cwd !== undefined) {
    if (!dirToCheck || dirToCheck !== dirToCheck.trim() || dirToCheck.startsWith('-')) {
      return null
    }
    if (UNSAFE_RAW_DIR_RE.test(dirToCheck)) {
      return null
    }
    if (!isWinScope && (dirToCheck.includes('\\') || /^[a-z]:/i.test(dirToCheck))) {
      return null
    }
    const withoutDrive = isWinScope ? dirToCheck.replace(/^[a-z]:(?=[\\/])/i, '') : dirToCheck
    if (withoutDrive.includes(':') || hasUnsafeWindowsSegment(withoutDrive.replace(/[\\/]+$/, ''))) {
      return null
    }
  }
  const slashed = dirToCheck.replaceAll('\\', '/')
  let normalized: string
  if (isAbsPosix(slashed)) {
    normalized = normPosix(slashed)
  } else {
    const base =
      cwd && rawDir !== undefined
        ? resolveReadOnlyGitTargetDir(undefined, scope, cwd)?.targetDir
        : scope.launchDirectory
    if (!base) {
      return null
    }
    normalized = normPosix(`${base.replaceAll('\\', '/')}/${slashed}`)
  }
  const matchedRoot = allowedRoots.find((root) => withinFolder(normalized, root, scope.platform))
  if (!matchedRoot) {
    return null
  }
  const normRoot = normPosix(matchedRoot)
  const rel = normalized.length > normRoot.length ? normalized.slice(normRoot.length + 1) : ''
  if (rel && rel.split('/').filter(Boolean).some((seg) => seg === '..' || isSensitiveExternalPathSegment(seg))) {
    return null
  }
  const nativeTarget =
    isWinScope && process.platform !== 'win32' ? normalized : resolve(windowsFsPath(normalized))
  return { targetDir: nativeTarget, matchedRoot, allowedRoots }
}

export function lstatSafe(p: string) {
  try {
    return { status: 'exists' as const, stat: lstatSync(windowsFsPath(p)) }
  } catch (err) {
    return isENOENT(err) ? { status: 'missing' as const } : { status: 'error' as const }
  }
}

export function hasNoSymlinkBetweenSync(rootDir: string, targetPath: string): boolean {
  const rootNorm = resolve(windowsFsPath(rootDir))
  const targetNorm = resolve(windowsFsPath(targetPath))
  if (!isDescendantOrEqual(targetNorm, rootNorm)) {
    return false
  }
  const rel = targetNorm.slice(rootNorm.length).replace(/^[\\/]+/, '')
  if (!rel) {
    return true
  }
  let cur = rootNorm
  for (const seg of rel.split(/[\\/]+/).filter(Boolean)) {
    cur = join(cur, seg)
    const info = lstatSafe(cur)
    if (info.status === 'error') { return false }
    if (info.status === 'missing') { return true }
    if (info.stat.isSymbolicLink()) { return false }
  }
  return true
}

export type SafeFileReadResult =
  | { status: 'ok'; content: string }
  | { status: 'missing' }
  | { status: 'error' }

export function readSafeRegularFileSync(filePath: string, maxBytes: number): SafeFileReadResult {
  const info = lstatSafe(filePath)
  if (info.status === 'missing') { return { status: 'missing' } }
  if (info.status !== 'exists' || info.stat.isSymbolicLink() || !info.stat.isFile() || info.stat.size > maxBytes) {
    return { status: 'error' }
  }
  try {
    return { status: 'ok', content: readFileSync(windowsFsPath(filePath), 'utf8') }
  } catch {
    return { status: 'error' }
  }
}

export function resolveRealInsideRoots(candidate: string, realRoots: readonly string[]): string | null {
  const info = lstatSafe(candidate)
  if (info.status !== 'exists' || info.stat.isSymbolicLink() || !info.stat.isDirectory()) {
    return null
  }
  try {
    const real = resolve(realpathSync(windowsFsPath(candidate)))
    const parentRoot = realRoots.find((r) => isDescendantOrEqual(real, r))
    return parentRoot && hasNoSymlinkBetweenSync(parentRoot, candidate) ? real : null
  } catch {
    return null
  }
}
