// Strict `launchDirectory` path confinement: realpath/junction/symlink, cross-drive & Windows reserved names.
import { lstat, mkdir, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  isDescendantOrEqual,
  isENOENT
} from '../filesystem/local-file-io/filesystem-path-containment'
import {
  assertWindowsUsableEntryName,
  assertWindowsUsableNewPath
} from '../filesystem/windows-entry-name'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

const CONTROL_CHAR_RE = /\p{Cc}/u
const DEVICE_OR_VERBATIM_RE = /^[\\/]{2}[?.](?:[\\/]|$)/
const WIN_DRIVE_RELATIVE_RE = /^[A-Za-z]:(?![\\/])/

export class PathSandboxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PathSandboxError'
  }
}

async function canonicalAcrossWsl(targetPath: string): Promise<string> {
  const normalized = resolve(windowsFsPath(targetPath))
  const tail: string[] = []
  let cur = normalized
  for (;;) {
    try {
      const real = await realpathAcrossWslDriveMount(cur)
      return tail.length === 0 ? resolve(real) : resolve(real, ...tail.toReversed())
    } catch (error) {
      if (!isENOENT(error)) {
        throw error
      }
      const parent = dirname(cur)
      if (parent === cur) {
        return normalized
      }
      tail.push(relative(parent, cur))
      cur = parent
    }
  }
}

function assertCleanRawPath(rawPath: string): string {
  if (rawPath.length === 0 || rawPath.trim().length === 0) {
    throw new PathSandboxError('Path must be non-empty.')
  }
  if (rawPath !== rawPath.trim()) {
    throw new PathSandboxError('Path cannot have leading or trailing whitespace.')
  }
  if (rawPath.includes('\0') || CONTROL_CHAR_RE.test(rawPath)) {
    throw new PathSandboxError('Path cannot contain NUL or control characters.')
  }
  if (DEVICE_OR_VERBATIM_RE.test(rawPath)) {
    throw new PathSandboxError('Device or verbatim UNC paths are not allowed.')
  }
  if (process.platform === 'win32' && WIN_DRIVE_RELATIVE_RE.test(rawPath)) {
    throw new PathSandboxError('Drive-relative Windows paths are not allowed.')
  }
  return rawPath
}

function assertSafeRelativeSegments(realRoot: string, resolved: string): void {
  const rel = relative(realRoot, resolved)
  if (!rel || rel === '.') {
    return
  }
  const segments = rel.split(/[\\/]+/).filter(Boolean)
  for (const segment of segments) {
    if (segment === '..') {
      throw new PathSandboxError('Path escapes workspace directory.')
    }
    if (process.platform === 'win32') {
      try {
        if (segment.includes(':')) {
          throw new PathSandboxError(`Alternate data stream syntax is forbidden: "${segment}".`)
        }
        assertWindowsUsableEntryName(segment)
      } catch (err) {
        throw err instanceof PathSandboxError
          ? err
          : new PathSandboxError(err instanceof Error ? err.message : String(err))
      }
    }
  }
}

async function resolveRootAndCandidate(
  launchDirectory: string,
  rawPath: string
): Promise<{ realRoot: string; resolved: string; realTarget: string }> {
  const cleaned = assertCleanRawPath(rawPath)
  const rootAbs = resolve(windowsFsPath(launchDirectory))
  const realRoot = await canonicalAcrossWsl(rootAbs)
  let resolved = isAbsolute(cleaned) ? resolve(windowsFsPath(cleaned)) : resolve(realRoot, cleaned)
  // Rebase absolute paths rooted under a symlinked `launchDirectory` (e.g. macOS `/var` -> `/private/var`).
  if (!isDescendantOrEqual(resolved, realRoot) && isDescendantOrEqual(resolved, rootAbs)) {
    const relFromRoot = relative(rootAbs, resolved)
    resolved = relFromRoot ? resolve(realRoot, relFromRoot) : realRoot
  }
  if (!isDescendantOrEqual(resolved, realRoot)) {
    throw new PathSandboxError(
      `Path "${rawPath}" escapes workspace directory "${launchDirectory}".`
    )
  }
  assertSafeRelativeSegments(realRoot, resolved)
  const realTarget = await canonicalAcrossWsl(resolved)
  if (!isDescendantOrEqual(realTarget, realRoot)) {
    throw new PathSandboxError(
      `Path "${rawPath}" escapes workspace directory "${launchDirectory}".`
    )
  }
  return { realRoot, resolved, realTarget }
}

/** Walks every existing segment strictly below `realRoot` with `lstat` (immune to NFD/NFC prefix skips). */
export async function assertNoSymlinkBetween(realRoot: string, targetPath: string): Promise<void> {
  const rootNorm = resolve(windowsFsPath(realRoot))
  const targetNorm = resolve(windowsFsPath(targetPath))
  if (!isDescendantOrEqual(targetNorm, rootNorm)) {
    throw new PathSandboxError('Target path escapes workspace directory.')
  }
  const rel = relative(rootNorm, targetNorm)
  if (!rel || rel === '.') {
    return
  }
  const segments = rel.split(/[\\/]+/).filter(Boolean)
  let cur = rootNorm
  for (const seg of segments) {
    cur = join(cur, seg)
    try {
      const info = await lstat(windowsFsPath(cur))
      if (info.isSymbolicLink()) {
        throw new PathSandboxError(
          `Refusing operation through symbolic link or junction "${toDisplayRelPath(rootNorm, cur)}".`
        )
      }
    } catch (error) {
      if (isENOENT(error)) {
        return
      }
      throw error
    }
  }
}

export function toDisplayRelPath(rootDir: string, targetPath: string): string {
  const rel = relative(resolve(windowsFsPath(rootDir)), resolve(windowsFsPath(targetPath)))
  if (!rel || rel === '.') {
    return '.'
  }
  return sep === '\\' ? rel.replaceAll('\\', '/') : rel
}

/** Resolves an existing regular file path for reading strictly inside `launchDirectory`. */
export async function resolveSandboxedReadPath(
  launchDirectory: string,
  rawPath: string
): Promise<{ realRoot: string; targetPath: string; displayPath: string }> {
  const { realRoot, resolved, realTarget } = await resolveRootAndCandidate(launchDirectory, rawPath)
  if (realTarget === realRoot) {
    throw new PathSandboxError('Cannot read the workspace root directory as a file.')
  }
  await assertNoSymlinkBetween(realRoot, resolved)
  const fsTarget = windowsFsPath(resolved)
  const info = await lstat(fsTarget)
  if (info.isSymbolicLink()) {
    throw new PathSandboxError(`Refusing to read through symbolic link "${rawPath}".`)
  }
  if (!info.isFile()) {
    throw new PathSandboxError(`Path "${rawPath}" is not a regular file.`)
  }
  return { realRoot, targetPath: fsTarget, displayPath: toDisplayRelPath(realRoot, resolved) }
}

/** Resolves an existing directory strictly inside `launchDirectory` (defaults to workspace root). */
export async function resolveSandboxedDirPath(
  launchDirectory: string,
  rawPath?: string
): Promise<{ realRoot: string; dirPath: string; displayPath: string }> {
  const rootAbs = resolve(windowsFsPath(launchDirectory))
  const realRoot = await canonicalAcrossWsl(rootAbs)
  if (rawPath === undefined || rawPath === '.') {
    return { realRoot, dirPath: windowsFsPath(realRoot), displayPath: '.' }
  }
  const { resolved, realTarget } = await resolveRootAndCandidate(launchDirectory, rawPath)
  await assertNoSymlinkBetween(realRoot, resolved)
  const fsDir = windowsFsPath(realTarget)
  const info = await stat(fsDir)
  if (!info.isDirectory()) {
    throw new PathSandboxError(`Path "${rawPath}" is not a directory.`)
  }
  return { realRoot, dirPath: fsDir, displayPath: toDisplayRelPath(realRoot, realTarget) }
}

/** Resolves a file path for creation or overwrite; forbids symlinks, junctions & unsafe Windows names. */
export async function resolveSandboxedWritePath(
  launchDirectory: string,
  rawPath: string
): Promise<{ realRoot: string; targetPath: string; displayPath: string }> {
  const { realRoot, resolved, realTarget } = await resolveRootAndCandidate(launchDirectory, rawPath)
  if (realTarget === realRoot) {
    throw new PathSandboxError('Cannot overwrite the workspace root directory.')
  }
  const relPosix = toDisplayRelPath(realRoot, resolved).toLowerCase()
  if (relPosix === '.orca/bot-tools.json' || relPosix.startsWith('.orca/bot-tool-credentials')) {
    throw new PathSandboxError(
      'Cannot modify protected Pelago MCP tool configuration files from coding tools.'
    )
  }
  await assertNoSymlinkBetween(realRoot, resolved)
  try {
    await assertWindowsUsableNewPath(resolved)
  } catch (err) {
    throw err instanceof PathSandboxError
      ? err
      : new PathSandboxError(err instanceof Error ? err.message : String(err))
  }
  const fsTarget = windowsFsPath(resolved)
  const existingStat = await lstat(fsTarget).catch((err: unknown) => {
    if (isENOENT(err)) {
      return null
    }
    throw err
  })
  if (existingStat?.isSymbolicLink()) {
    throw new PathSandboxError(`Refusing to write through symbolic link "${rawPath}".`)
  }
  if (existingStat?.isDirectory()) {
    throw new PathSandboxError(`Path "${rawPath}" is a directory, not a file.`)
  }
  return { realRoot, targetPath: fsTarget, displayPath: toDisplayRelPath(realRoot, resolved) }
}

/** Creates missing parent directories segment-by-segment, checking non-symlink at every step. */
export async function ensureSandboxedParentDir(
  realRoot: string,
  targetPath: string
): Promise<string> {
  const rootNorm = resolve(windowsFsPath(realRoot))
  const parent = dirname(resolve(windowsFsPath(targetPath)))
  if (!isDescendantOrEqual(parent, rootNorm)) {
    throw new PathSandboxError('Target parent directory escapes workspace directory.')
  }
  const rel = relative(rootNorm, parent)
  if (rel && rel !== '.') {
    let cur = rootNorm
    for (const seg of rel.split(/[\\/]+/).filter(Boolean)) {
      cur = join(cur, seg)
      const fsCur = windowsFsPath(cur)
      let info = await lstat(fsCur).catch((err: unknown) =>
        isENOENT(err) ? null : Promise.reject(err)
      )
      if (!info) {
        try {
          await mkdir(fsCur)
        } catch (err) {
          const code = err && typeof err === 'object' && 'code' in err ? err.code : undefined
          if (code !== 'EEXIST') {
            throw err
          }
        }
        info = await lstat(fsCur)
      }
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new PathSandboxError(
          `Refusing to traverse non-directory or symlink "${toDisplayRelPath(rootNorm, cur)}".`
        )
      }
    }
  }
  const realParent = await canonicalAcrossWsl(parent)
  if (!isDescendantOrEqual(realParent, rootNorm)) {
    throw new PathSandboxError('Created parent directory escapes workspace directory.')
  }
  return windowsFsPath(realParent)
}

/** Resolves an existing regular file for deletion; forbids root, directories, symlinks & junctions. */
export async function resolveSandboxedDeletePath(
  launchDirectory: string,
  rawPath: string
): Promise<{ realRoot: string; targetPath: string; displayPath: string }> {
  const { realRoot, resolved, realTarget } = await resolveRootAndCandidate(launchDirectory, rawPath)
  if (realTarget === realRoot) {
    throw new PathSandboxError('Cannot delete the workspace root directory.')
  }
  await assertNoSymlinkBetween(realRoot, resolved)
  const fsTarget = windowsFsPath(resolved)
  const info = await lstat(fsTarget)
  if (info.isSymbolicLink()) {
    throw new PathSandboxError(`Refusing to delete symbolic link "${rawPath}".`)
  }
  if (!info.isFile()) {
    throw new PathSandboxError(`Path "${rawPath}" is not a regular file.`)
  }
  return { realRoot, targetPath: fsTarget, displayPath: toDisplayRelPath(realRoot, resolved) }
}
