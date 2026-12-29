// Strict read-only external allowlist resolver for Pelago Direct (`read_file`/`list_files`/`grep`/`extract_grounded` ONLY; never writes/deletes).
import { lstat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import {
  isDescendantOrEqual,
  isENOENT
} from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { isSecretBehindLink } from './pelago-direct-plain-read'
import {
  assertCleanRawPath,
  assertNoSymlinkBetween,
  assertSafeRelativeSegments,
  canonicalAcrossWsl,
  PathSandboxError,
  toDisplayRelPath
} from './pelago-direct-path-primitives'

export type DirectReadSandboxOptions = {
  /** Canonical directories allowed ONLY for read-only inspection (e.g. skill dirs, registered workspaces). */
  readonlyAllowedDirs?: readonly string[]
  /** Those of `readonlyAllowedDirs` that are homes of employees below this one. */
  subordinateHomes?: readonly string[]
  /** Exact canonical regular file paths allowed ONLY for read-only inspection (e.g. session attachments). */
  readonlyAllowedFiles?: readonly string[]
}

export type AllowedExternalRead = {
  realRoot: string
  targetPath: string
  displayPath: string
  /** The same file under the folder as it was granted, which may be a link to the real one. */
  grantedPath?: string
}

const SENSITIVE_EXTERNAL_NAMES = new Set([
  '.env', '.envrc', '.npmrc', '.netrc', '.pypirc', '.pgpass', '.gitconfig',
  '.ssh', '.aws', '.kube', '.docker', '.gnupg', '.history', 'consolehost_history.txt',
  'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa',
  'credentials', 'auth.json', 'bot-tool-credentials.json',
  'orca-runtime.json', 'pelago-model-providers.json', 'pelago-web-search-config.json'
])

const SENSITIVE_EXTERNAL_EXTS = [
  '.pem', '.key', '.p12', '.pfx', '.p8', '.ppk',
  '.kdbx', '.jks', '.keystore', '.sqlite', '.sqlite3', '.db', '.enc', '.enc.bak'
]

export const EXTERNAL_SEARCH_EXCLUDE_PATTERN =
  '.env,.env.*,.envrc,.npmrc,.netrc,.pypirc,.pgpass,.gitconfig,.ssh/**,.aws/**,.kube/**,.docker/**,.gnupg/**,' +
  'id_rsa,id_ed25519,id_ecdsa,id_dsa,credentials,auth.json,bot-tool-credentials*,pelago-model-fabric-keys*,' +
  'pelago-web-search-keys*,pelago-web-search-config.json,pelago-credential-vault*,pelago-im-bridge-keys*,pelago-a2a-keys*,' +
  'model-fabric-vault*,pelago-secrets*,pelago-vault*,runtime-auth*,orca-runtime.json,pelago-model-providers.json,' +
  '*_history,*_history.txt,*.pem,*.key,*.p12,*.pfx,*.p8,*.ppk,*.kdbx,*.jks,*.keystore,*.sqlite,*.sqlite3,*.db,*.enc,*.enc.bak'

export function isSensitiveExternalPathSegment(segment: string): boolean {
  const lower = segment.toLowerCase()
  return (
    lower === '.git' ||
    lower.startsWith('.env.') ||
    lower.startsWith('bot-tool-credentials') ||
    lower.startsWith('pelago-model-fabric-keys') ||
    lower.startsWith('pelago-web-search-keys') ||
    lower.startsWith('pelago-credential-vault') ||
    lower.startsWith('pelago-im-bridge-keys') ||
    lower.startsWith('pelago-a2a-keys') ||
    lower.startsWith('model-fabric-vault') ||
    lower.startsWith('pelago-secrets') ||
    lower.startsWith('pelago-vault') ||
    lower.startsWith('runtime-auth') ||
    lower.endsWith('_history') ||
    lower.endsWith('_history.txt') ||
    SENSITIVE_EXTERNAL_NAMES.has(lower) ||
    SENSITIVE_EXTERNAL_EXTS.some((ext) => lower.endsWith(ext))
  )
}

export function hasSensitiveExternalRelativePath(relPath: string): boolean {
  const segments = relPath.split(/[\\/]+/).filter(Boolean)
  return segments.some(isSensitiveExternalPathSegment)
}

function assertSafeExternalReadSegments(realRoot: string, targetPath: string): void {
  const rel = relative(realRoot, targetPath)
  if (hasSensitiveExternalRelativePath(rel)) {
    throw new PathSandboxError(
      `Refusing to read sensitive file "${toDisplayRelPath(realRoot, targetPath)}" from external read-only directory.`
    )
  }
}

function isSameCanonicalPath(a: string, b: string): boolean {
  return isDescendantOrEqual(a, b) && isDescendantOrEqual(b, a)
}

/** Rejects any symlink segment strictly below `realAllowedDir` even when entered via a symlinked ancestor (e.g. `/var`). */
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
      throw new PathSandboxError(`Refusing to read through symbolic link "${rawLabel}".`)
    }
    const parent = dirname(cur)
    if (parent === cur) {
      return
    }
    cur = parent
  }
}

async function tryResolveAllowedFile(
  cleaned: string,
  allowedFiles: readonly string[]
): Promise<{ realRoot: string; targetPath: string; displayPath: string } | null> {
  if (/^[\\/]{2}/.test(cleaned)) {
    return null
  }
  const candidateAbs = resolve(windowsFsPath(cleaned))
  if (/^[\\/]{2}/.test(candidateAbs)) {
    return null
  }
  const realCandidate = await canonicalAcrossWsl(candidateAbs).catch(() => null)
  for (const allowedFile of allowedFiles) {
    if (!allowedFile || !isAbsolute(allowedFile)) {
      continue
    }
    const allowedAbs = resolve(windowsFsPath(allowedFile))
    const realAllowed = await canonicalAcrossWsl(allowedAbs)
    const matched =
      (realCandidate !== null && isSameCanonicalPath(realCandidate, realAllowed)) ||
      isSameCanonicalPath(candidateAbs, realAllowed) ||
      isSameCanonicalPath(candidateAbs, allowedAbs)
    if (!matched) {
      continue
    }
    const candInfo = await lstat(windowsFsPath(candidateAbs)).catch((err: unknown) =>
      isENOENT(err) ? null : Promise.reject(err)
    )
    if (candInfo?.isSymbolicLink()) {
      throw new PathSandboxError(`Refusing to read through symbolic link "${cleaned}".`)
    }
    const realTarget = realCandidate ?? (await canonicalAcrossWsl(candidateAbs))
    if (!isSameCanonicalPath(realTarget, realAllowed)) {
      throw new PathSandboxError(`Path "${cleaned}" escapes allowed attachment file boundary.`)
    }
    const realParent = dirname(realAllowed)
    assertSafeRelativeSegments(realParent, realTarget)
    await assertNoSymlinkBetween(realParent, realTarget)
    const fsTarget = windowsFsPath(realTarget)
    const info = await lstat(fsTarget)
    if (info.isSymbolicLink()) {
      throw new PathSandboxError(`Refusing to read through symbolic link "${cleaned}".`)
    }
    if (!info.isFile()) {
      throw new PathSandboxError(`Path "${cleaned}" is not a regular file.`)
    }
    return { realRoot: realParent, targetPath: fsTarget, displayPath: basename(realTarget) }
  }
  return null
}

async function matchAllowedDirCandidate(
  cleaned: string,
  allowedDirs: readonly string[]
): Promise<{
  allowedDir: string
  realAllowedDir: string
  realTarget: string
  fsTarget: string
} | null> {
  if (/^[\\/]{2}/.test(cleaned)) {
    return null
  }
  const candidateAbs = resolve(windowsFsPath(cleaned))
  if (/^[\\/]{2}/.test(candidateAbs)) {
    return null
  }
  const realCandidate = await canonicalAcrossWsl(candidateAbs).catch(() => null)
  for (const allowedDir of allowedDirs) {
    if (!allowedDir || !isAbsolute(allowedDir)) {
      continue
    }
    const allowedRootAbs = resolve(windowsFsPath(allowedDir))
    const realAllowedDir = await canonicalAcrossWsl(allowedRootAbs)
    let rebased: string | null = null
    if (isDescendantOrEqual(candidateAbs, realAllowedDir)) {
      rebased = candidateAbs
    } else if (isDescendantOrEqual(candidateAbs, allowedRootAbs)) {
      const relFromRoot = relative(allowedRootAbs, candidateAbs)
      rebased = relFromRoot ? resolve(realAllowedDir, relFromRoot) : realAllowedDir
    }
    const matchedCanonical =
      realCandidate !== null && isDescendantOrEqual(realCandidate, realAllowedDir)
    if (rebased === null && !matchedCanonical) {
      continue
    }
    if (rebased !== null) {
      assertSafeRelativeSegments(realAllowedDir, rebased)
    }
    const realTarget =
      rebased !== null ? await canonicalAcrossWsl(rebased) : (realCandidate as string)
    if (!isDescendantOrEqual(realTarget, realAllowedDir)) {
      throw new PathSandboxError(
        `Path "${cleaned}" escapes allowed read-only directory "${allowedDir}".`
      )
    }
    assertSafeRelativeSegments(realAllowedDir, realTarget)
    await assertNoSymlinkBetween(realAllowedDir, realTarget)
    assertSafeExternalReadSegments(realAllowedDir, realTarget)
    if (rebased !== null) {
      await assertNoSymlinkBetween(realAllowedDir, rebased)
      assertSafeExternalReadSegments(realAllowedDir, rebased)
    }
    await assertNoSymlinkUpToCanonicalDir(candidateAbs, realAllowedDir, cleaned)
    return { allowedDir, realAllowedDir, realTarget, fsTarget: windowsFsPath(realTarget) }
  }
  return null
}

async function tryResolveAllowedDir(
  cleaned: string,
  allowedDirs: readonly string[]
): Promise<AllowedExternalRead | null> {
  const match = await matchAllowedDirCandidate(cleaned, allowedDirs)
  if (!match) {
    return null
  }
  const { allowedDir, realAllowedDir, realTarget, fsTarget } = match
  if (isSameCanonicalPath(realTarget, realAllowedDir)) {
    throw new PathSandboxError('Cannot read an allowed read-only directory as a file.')
  }
  const info = await lstat(fsTarget)
  if (info.isSymbolicLink()) {
    throw new PathSandboxError(`Refusing to read through symbolic link "${cleaned}".`)
  }
  if (!info.isFile()) {
    throw new PathSandboxError(`Path "${cleaned}" is not a regular file.`)
  }
  return {
    realRoot: realAllowedDir,
    targetPath: fsTarget,
    displayPath: toDisplayRelPath(realAllowedDir, realTarget),
    grantedPath: isSecretBehindLink(realTarget)
      ? undefined
      : join(allowedDir, relative(realAllowedDir, realTarget))
  }
}

/** Resolves an absolute directory strictly inside `readonlyAllowedDirs` (never follows symlinks or sensitive dirs). */
export async function resolveAllowedExternalReadDirPath(
  rawPath: string,
  options: DirectReadSandboxOptions
): Promise<{ realRoot: string; dirPath: string; displayPath: string } | null> {
  const cleaned = assertCleanRawPath(rawPath)
  if (!isAbsolute(cleaned) || !options.readonlyAllowedDirs?.length) {
    return null
  }
  const match = await matchAllowedDirCandidate(cleaned, options.readonlyAllowedDirs)
  if (!match) {
    return null
  }
  const { realAllowedDir, realTarget, fsTarget } = match
  const info = await lstat(fsTarget)
  if (info.isSymbolicLink()) {
    throw new PathSandboxError(`Refusing to inspect through symbolic link "${cleaned}".`)
  }
  if (!info.isDirectory()) {
    throw new PathSandboxError(`Path "${cleaned}" is not a directory.`)
  }
  return {
    realRoot: realAllowedDir,
    dirPath: fsTarget,
    displayPath: toDisplayRelPath(realAllowedDir, realTarget)
  }
}

/** Resolves an absolute path strictly inside an explicit read-only file or directory allowlist. */
export async function resolveAllowedExternalReadPath(
  rawPath: string,
  options: DirectReadSandboxOptions
): Promise<AllowedExternalRead | null> {
  const cleaned = assertCleanRawPath(rawPath)
  if (!isAbsolute(cleaned)) {
    return null
  }
  if (options.readonlyAllowedFiles && options.readonlyAllowedFiles.length > 0) {
    const fileMatch = await tryResolveAllowedFile(cleaned, options.readonlyAllowedFiles)
    if (fileMatch) {
      return fileMatch
    }
  }
  if (options.readonlyAllowedDirs && options.readonlyAllowedDirs.length > 0) {
    const dirMatch = await tryResolveAllowedDir(cleaned, options.readonlyAllowedDirs)
    if (dirMatch) {
      return dirMatch
    }
  }
  return null
}
