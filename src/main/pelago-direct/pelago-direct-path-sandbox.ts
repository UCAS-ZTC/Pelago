// Strict `launchDirectory` path confinement: realpath/junction/symlink, cross-drive & Windows reserved names.
import { lstat, mkdir, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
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
import {
  resolveAllowedExternalReadDirPath,
  resolveAllowedExternalReadPath,
  type DirectReadSandboxOptions
} from './pelago-direct-readonly-allowlist'
import {
  resolveAllowedExternalDeletePath,
  resolveAllowedExternalWritePath,
  type DirectWriteSandboxOptions
} from './pelago-direct-writable-allowlist'

export {
  assertNoSymlinkBetween,
  PathSandboxError,
  toDisplayRelPath,
  type DirectReadSandboxOptions,
  type DirectWriteSandboxOptions
}
export {
  assertProtectedRemoteWorkspacePath,
  resolveRemotePosixPath
} from './workspace-bridge/direct-workspace-bridge'

function combinedExternalReadOptions(
  options?: DirectReadSandboxOptions & DirectWriteSandboxOptions
): DirectReadSandboxOptions | undefined {
  if (!options) {
    return undefined
  }
  const dirs = [...(options.readonlyAllowedDirs ?? []), ...(options.writableAllowedDirs ?? [])]
  return {
    ...(dirs.length > 0 ? { readonlyAllowedDirs: dirs } : {}),
    ...(options.readonlyAllowedFiles?.length
      ? { readonlyAllowedFiles: options.readonlyAllowedFiles }
      : {})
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

/** Resolves an existing regular file path for reading inside `launchDirectory` or explicit read-only allowlists. */
export async function resolveSandboxedReadPath(
  launchDirectory: string,
  rawPath: string,
  options?: DirectReadSandboxOptions & DirectWriteSandboxOptions
): Promise<{ realRoot: string; targetPath: string; displayPath: string }> {
  let rootResult: { realRoot: string; resolved: string; realTarget: string }
  try {
    rootResult = await resolveRootAndCandidate(launchDirectory, rawPath)
  } catch (error) {
    const extOptions = combinedExternalReadOptions(options)
    if (
      error instanceof PathSandboxError &&
      extOptions &&
      ((extOptions.readonlyAllowedDirs && extOptions.readonlyAllowedDirs.length > 0) ||
        (extOptions.readonlyAllowedFiles && extOptions.readonlyAllowedFiles.length > 0))
    ) {
      const allowed = await resolveAllowedExternalReadPath(rawPath, extOptions)
      if (allowed) {
        return allowed
      }
    }
    throw error
  }
  const { realRoot, resolved, realTarget } = rootResult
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

/** Resolves an existing directory inside `launchDirectory` or explicit read-only allowlists (defaults to workspace root). */
export async function resolveSandboxedDirPath(
  launchDirectory: string,
  rawPath?: string,
  options?: DirectReadSandboxOptions & DirectWriteSandboxOptions
): Promise<{
  realRoot: string
  dirPath: string
  displayPath: string
  isExternalReadonly?: boolean
}> {
  const rootAbs = resolve(windowsFsPath(launchDirectory))
  const realRoot = await canonicalAcrossWsl(rootAbs)
  if (rawPath === undefined || rawPath === '.') {
    return { realRoot, dirPath: windowsFsPath(realRoot), displayPath: '.' }
  }
  let rootResult: { realRoot: string; resolved: string; realTarget: string }
  try {
    rootResult = await resolveRootAndCandidate(launchDirectory, rawPath)
  } catch (error) {
    const extOptions = combinedExternalReadOptions(options)
    if (error instanceof PathSandboxError && extOptions?.readonlyAllowedDirs?.length) {
      const allowed = await resolveAllowedExternalReadDirPath(rawPath, extOptions)
      if (allowed) {
        return { ...allowed, isExternalReadonly: true }
      }
    }
    throw error
  }
  const { resolved, realTarget } = rootResult
  await assertNoSymlinkBetween(realRoot, resolved)
  const fsDir = windowsFsPath(realTarget)
  const info = await stat(fsDir)
  if (!info.isDirectory()) {
    throw new PathSandboxError(`Path "${rawPath}" is not a directory.`)
  }
  return { realRoot, dirPath: fsDir, displayPath: toDisplayRelPath(realRoot, realTarget) }
}

const ALWAYS_PROTECTED_PATH_SEGMENTS = new Set([
  '.git',
  '.orca',
  '.husky',
  '.githooks',
  '.gitattributes',
  '.gitmodules'
])

function assertNotProtectedBotToolsPath(
  realRoot: string,
  resolved: string,
  realTarget: string
): void {
  for (const candidate of [resolved, realTarget]) {
    const relPosix = toDisplayRelPath(realRoot, candidate).toLowerCase()
    if (relPosix === '.orca/bot-tools.json' || relPosix.startsWith('.orca/bot-tool-credentials')) {
      throw new PathSandboxError(
        'Cannot modify protected Pelago MCP tool configuration files from coding tools.'
      )
    }
    const segments = relPosix.split('/').filter(Boolean)
    if (segments.some((seg) => seg === '.orca')) {
      throw new PathSandboxError(
        'Cannot modify protected Pelago configuration files from coding tools.'
      )
    }
    if (segments.some((seg) => ALWAYS_PROTECTED_PATH_SEGMENTS.has(seg))) {
      throw new PathSandboxError(
        'Cannot modify protected git hook, git metadata, or git config files from coding tools.'
      )
    }
  }
}

/** Resolves a file path for creation or overwrite; forbids symlinks, junctions & unsafe Windows names. */
export async function resolveSandboxedWritePath(
  launchDirectory: string,
  rawPath: string,
  options?: DirectWriteSandboxOptions
): Promise<{ realRoot: string; targetPath: string; displayPath: string }> {
  let rootResult: { realRoot: string; resolved: string; realTarget: string }
  try {
    rootResult = await resolveRootAndCandidate(launchDirectory, rawPath)
  } catch (error) {
    if (error instanceof PathSandboxError && options?.writableAllowedDirs?.length) {
      const allowed = await resolveAllowedExternalWritePath(rawPath, options)
      if (allowed) {
        return allowed
      }
    }
    throw error
  }
  const { realRoot, resolved, realTarget } = rootResult
  if (realTarget === realRoot) {
    throw new PathSandboxError('Cannot overwrite the workspace root directory.')
  }
  assertNotProtectedBotToolsPath(realRoot, resolved, realTarget)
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
  rawPath: string,
  options?: DirectWriteSandboxOptions
): Promise<{ realRoot: string; targetPath: string; displayPath: string }> {
  let rootResult: { realRoot: string; resolved: string; realTarget: string }
  try {
    rootResult = await resolveRootAndCandidate(launchDirectory, rawPath)
  } catch (error) {
    if (error instanceof PathSandboxError && options?.writableAllowedDirs?.length) {
      const allowed = await resolveAllowedExternalDeletePath(rawPath, options)
      if (allowed) { return allowed }
    }
    throw error
  }
  const { realRoot, resolved, realTarget } = rootResult
  if (realTarget === realRoot) { throw new PathSandboxError('Cannot delete the workspace root directory.') }
  assertNotProtectedBotToolsPath(realRoot, resolved, realTarget)
  await assertNoSymlinkBetween(realRoot, resolved)
  const fsTarget = windowsFsPath(resolved)
  const info = await lstat(fsTarget)
  if (info.isSymbolicLink()) { throw new PathSandboxError(`Refusing to delete symbolic link "${rawPath}".`) }
  if (!info.isFile()) { throw new PathSandboxError(`Path "${rawPath}" is not a regular file.`) }
  return { realRoot, targetPath: fsTarget, displayPath: toDisplayRelPath(realRoot, resolved) }
}
