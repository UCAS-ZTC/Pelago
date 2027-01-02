// Low-level canonicalization, Windows name safety, and symlink-walk primitives for Pelago Direct sandboxing.
import { lstat, mkdir } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { toCurrentPelagoPath } from '../data-places/data-places-in-force'
import {
  isDescendantOrEqual,
  isENOENT
} from '../filesystem/local-file-io/filesystem-path-containment'
import { assertWindowsUsableEntryName } from '../filesystem/windows-entry-name'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

const CONTROL_CHAR_RE = /\p{Cc}/u
const UNC_OR_DEVICE_PATH_RE = /^[\\/]{2}/
const WIN_DRIVE_RELATIVE_RE = /^[A-Za-z]:(?![\\/])/

export class PathSandboxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PathSandboxError'
  }
}

export async function canonicalAcrossWsl(targetPath: string): Promise<string> {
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

export function assertCleanRawPath(rawPath: string): string {
  if (rawPath.length === 0 || rawPath.trim().length === 0) {
    throw new PathSandboxError('Path must be non-empty.')
  }
  if (rawPath !== rawPath.trim()) {
    throw new PathSandboxError('Path cannot have leading or trailing whitespace.')
  }
  if (rawPath.includes('\0') || CONTROL_CHAR_RE.test(rawPath)) {
    throw new PathSandboxError('Path cannot contain NUL or control characters.')
  }
  if (UNC_OR_DEVICE_PATH_RE.test(rawPath)) {
    throw new PathSandboxError('UNC, network share, and device paths are not allowed.')
  }
  if (process.platform === 'win32' && WIN_DRIVE_RELATIVE_RE.test(rawPath)) {
    throw new PathSandboxError('Drive-relative Windows paths are not allowed.')
  }
  // Every rule that follows judges the present place.
  return toCurrentPelagoPath(rawPath)
}

export function assertSafeRelativeSegments(realRoot: string, resolved: string): void {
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

export function toDisplayRelPath(rootDir: string, targetPath: string): string {
  const rel = relative(resolve(windowsFsPath(rootDir)), resolve(windowsFsPath(targetPath)))
  if (!rel || rel === '.') {
    return '.'
  }
  return sep === '\\' ? rel.replaceAll('\\', '/') : rel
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
