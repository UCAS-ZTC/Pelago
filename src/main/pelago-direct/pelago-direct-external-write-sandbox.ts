// Sandboxed external owner-named & chat-approved write/delete resolver (separate from Shared Deliverables).
import { lstat } from 'node:fs/promises'
import { dirname, isAbsolute, resolve } from 'node:path'
import {
  isDescendantOrEqual,
  isENOENT
} from '../filesystem/local-file-io/filesystem-path-containment'
import { assertWindowsUsableNewPath } from '../filesystem/windows-entry-name'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { reverifyOwnerNamedPlace } from '../bots/owner-named-places/owner-named-path-extract'
import {
  mergeExternalWriteScopes,
  isForbiddenOwnerNamedWritePath,
  normalizeComparablePath,
  type ExternalWriteScope
} from '../bots/owner-named-places/owner-named-write-policy'
import type {
  PelagoExternalReadGrant,
  PelagoExternalWriteGrant
} from '../../shared/ztc-bots/pelago-governance-contract'
import {
  assertCleanRawPath,
  assertNoSymlinkBetween,
  assertSafeRelativeSegments,
  canonicalAcrossWsl,
  PathSandboxError
} from './pelago-direct-path-primitives'
import {
  resolveAllowedExternalDeletePath,
  resolveAllowedExternalWritePath,
  type DirectWriteSandboxOptions
} from './pelago-direct-writable-allowlist'

export type ResolvedExternalOwnerWrite = {
  realRoot: string
  targetPath: string
  displayPath: string
  isExternalOwnerPlace: true
}

function samePath(a: string, b: string): boolean {
  return normalizeComparablePath(a) === normalizeComparablePath(b)
}

/** Collects readable external dirs/files implied by an `ExternalWriteScope` (for in-place edits). */
export function collectExternalWriteReadablePlaces(scope?: ExternalWriteScope): {
  dirs: string[]
  files: string[]
} {
  if (!scope) {
    return { dirs: [], files: [] }
  }
  const dirs = [...new Set([...(scope.ownerNamedDirs ?? []), ...(scope.approvedDirs ?? [])])]
  const files = [
    ...new Set([
      ...(scope.ownerNamedFiles ?? []),
      ...(scope.approvedFiles ?? []),
      ...(scope.oneShotApprovedPaths ?? [])
    ])
  ]
  return { dirs, files }
}

async function matchCanonicalFileEntry(
  canonicalTarget: string,
  entries: readonly string[] | undefined,
  requireLiveFile: boolean
): Promise<boolean> {
  if (!entries?.length) {
    return false
  }
  for (const entry of entries) {
    if (!entry || !isAbsolute(entry)) {
      continue
    }
    const realEntry = await canonicalAcrossWsl(entry).catch(() => resolve(windowsFsPath(entry)))
    if (!samePath(canonicalTarget, realEntry)) {
      continue
    }
    if (requireLiveFile && !(await reverifyOwnerNamedPlace({ kind: 'file', path: realEntry }))) {
      return false
    }
    return true
  }
  return false
}

async function matchCanonicalDirEntry(
  canonicalTarget: string,
  dirs: readonly string[] | undefined
): Promise<string | null> {
  if (!dirs?.length) {
    return null
  }
  for (const dir of dirs) {
    if (!dir || !isAbsolute(dir)) {
      continue
    }
    const realDir = await canonicalAcrossWsl(dir).catch(() => null)
    if (!realDir || !isDescendantOrEqual(canonicalTarget, realDir) || samePath(canonicalTarget, realDir)) {
      continue
    }
    if (!(await reverifyOwnerNamedPlace({ kind: 'dir', path: realDir }))) {
      continue
    }
    assertSafeRelativeSegments(realDir, canonicalTarget)
    await assertNoSymlinkBetween(realDir, canonicalTarget)
    return realDir
  }
  return null
}

/**
 * Resolves an absolute path strictly inside an authorized `externalWriteScope`:
 * - `oneShotApprovedPaths`, `ownerNamedFiles`, `approvedFiles` (exact match),
 * - `approvedDirs` (new or existing files),
 * - `ownerNamedDirs` (ONLY brand-new non-existent files; existing files require `approvedDirs` or one-shot).
 */
export async function resolveAllowedExternalOwnerWritePath(
  rawPath: string,
  scope?: ExternalWriteScope
): Promise<ResolvedExternalOwnerWrite | null> {
  if (!scope) {
    return null
  }
  const cleaned = assertCleanRawPath(rawPath)
  if (!isAbsolute(cleaned) || isForbiddenOwnerNamedWritePath(cleaned)) {
    return null
  }
  const absTarget = resolve(windowsFsPath(cleaned))
  const rawInfo = await lstat(windowsFsPath(absTarget)).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (rawInfo?.isSymbolicLink()) {
    throw new PathSandboxError(`Refusing to write through symbolic link "${cleaned}".`)
  }
  if (rawInfo?.isDirectory()) {
    throw new PathSandboxError(`Path "${cleaned}" is a directory, not a file.`)
  }
  const canonicalTarget = await canonicalAcrossWsl(absTarget)
  if (isForbiddenOwnerNamedWritePath(canonicalTarget)) {
    return null
  }
  try {
    await assertWindowsUsableNewPath(canonicalTarget)
  } catch (err) {
    throw err instanceof PathSandboxError
      ? err
      : new PathSandboxError(err instanceof Error ? err.message : String(err))
  }
  const fsTarget = windowsFsPath(canonicalTarget)
  const existing = await lstat(fsTarget).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (existing?.isSymbolicLink()) {
    throw new PathSandboxError(`Refusing to write through symbolic link "${cleaned}".`)
  }
  if (existing?.isDirectory()) {
    throw new PathSandboxError(`Path "${cleaned}" is a directory, not a file.`)
  }
  const existed = existing !== null

  const isOneShot = await matchCanonicalFileEntry(canonicalTarget, scope.oneShotApprovedPaths, false)
  if (isOneShot) {
    const parent = resolve(dirname(canonicalTarget))
    await assertNoSymlinkBetween(parent, canonicalTarget)
    return { realRoot: parent, targetPath: fsTarget, displayPath: canonicalTarget, isExternalOwnerPlace: true }
  }
  const isNamedOrApprovedFile =
    (await matchCanonicalFileEntry(canonicalTarget, scope.ownerNamedFiles, existed)) ||
    (await matchCanonicalFileEntry(canonicalTarget, scope.approvedFiles, existed))
  if (isNamedOrApprovedFile) {
    const parent = resolve(dirname(canonicalTarget))
    await assertNoSymlinkBetween(parent, canonicalTarget)
    return { realRoot: parent, targetPath: fsTarget, displayPath: canonicalTarget, isExternalOwnerPlace: true }
  }
  const approvedDir = await matchCanonicalDirEntry(canonicalTarget, scope.approvedDirs)
  if (approvedDir) {
    return { realRoot: approvedDir, targetPath: fsTarget, displayPath: canonicalTarget, isExternalOwnerPlace: true }
  }
  if (!existed) {
    const namedDir = await matchCanonicalDirEntry(canonicalTarget, scope.ownerNamedDirs)
    if (namedDir) {
      return { realRoot: namedDir, targetPath: fsTarget, displayPath: canonicalTarget, isExternalOwnerPlace: true }
    }
  }
  return null
}

/** Resolves an external file for deletion ONLY when explicitly approved via `oneShotApprovedPaths`. */
export async function resolveAllowedExternalOwnerDeletePath(
  rawPath: string,
  scope?: ExternalWriteScope
): Promise<ResolvedExternalOwnerWrite | null> {
  if (!scope?.oneShotApprovedPaths?.length) {
    return null
  }
  const cleaned = assertCleanRawPath(rawPath)
  if (!isAbsolute(cleaned) || isForbiddenOwnerNamedWritePath(cleaned)) {
    return null
  }
  const canonicalTarget = await canonicalAcrossWsl(resolve(windowsFsPath(cleaned)))
  if (isForbiddenOwnerNamedWritePath(canonicalTarget)) {
    return null
  }
  if (!(await matchCanonicalFileEntry(canonicalTarget, scope.oneShotApprovedPaths, false))) {
    return null
  }
  const fsTarget = windowsFsPath(canonicalTarget)
  const info = await lstat(fsTarget)
  if (info.isSymbolicLink()) {
    throw new PathSandboxError(`Refusing to delete symbolic link "${cleaned}".`)
  }
  if (!info.isFile()) {
    throw new PathSandboxError(`Path "${cleaned}" is not a regular file.`)
  }
  const parent = resolve(dirname(canonicalTarget))
  await assertNoSymlinkBetween(parent, canonicalTarget)
  return { realRoot: parent, targetPath: fsTarget, displayPath: canonicalTarget, isExternalOwnerPlace: true }
}

/** Resolves an outside-workspace write path via shared deliverables or owner-named/approved write scope. */
export async function resolveExternalWriteFallback(
  rawPath: string,
  options?: DirectWriteSandboxOptions
): Promise<{
  realRoot: string
  targetPath: string
  displayPath: string
  isExternalOwnerPlace?: boolean
} | null> {
  if (options?.writableAllowedDirs?.length) {
    const shared = await resolveAllowedExternalWritePath(rawPath, options)
    if (shared) {
      return shared
    }
  }
  return options?.externalWriteScope
    ? resolveAllowedExternalOwnerWritePath(rawPath, options.externalWriteScope)
    : null
}

/** Resolves an outside-workspace delete path via shared deliverables or explicit one-shot owner approval. */
export async function resolveExternalDeleteFallback(
  rawPath: string,
  options?: DirectWriteSandboxOptions
): Promise<{
  realRoot: string
  targetPath: string
  displayPath: string
  isExternalOwnerPlace?: boolean
} | null> {
  if (options?.writableAllowedDirs?.length) {
    const shared = await resolveAllowedExternalDeletePath(rawPath, options)
    if (shared) {
      return shared
    }
  }
  return options?.externalWriteScope?.oneShotApprovedPaths?.length
    ? resolveAllowedExternalOwnerDeletePath(rawPath, options.externalWriteScope)
    : null
}

/** Merges newly approved external read/write/one-shot grants into a live dispatch context. */
export function applyGrantedExternalAccess<
  T extends {
    readonlyAllowedDirs?: readonly string[]
    readonlyAllowedFiles?: readonly string[]
    externalWriteScope?: ExternalWriteScope
  }
>(
  ctx: T,
  grant?: {
    grantedExternalRead?: PelagoExternalReadGrant
    grantedExternalWrite?: PelagoExternalWriteGrant
    grantedOneShotWritePath?: string
    grantedOneShotDeletePath?: string
  }
): T {
  if (
    !grant ||
    (!grant.grantedExternalRead &&
      !grant.grantedExternalWrite &&
      !grant.grantedOneShotWritePath &&
      !grant.grantedOneShotDeletePath)
  ) {
    return ctx
  }
  const nextDirs =
    grant.grantedExternalRead?.kind === 'dir'
      ? [...new Set([...(ctx.readonlyAllowedDirs ?? []), grant.grantedExternalRead.path])]
      : ctx.readonlyAllowedDirs
  const nextFiles =
    grant.grantedExternalRead?.kind === 'file'
      ? [...new Set([...(ctx.readonlyAllowedFiles ?? []), grant.grantedExternalRead.path])]
      : ctx.readonlyAllowedFiles
  const extraWrite: ExternalWriteScope | undefined =
    grant.grantedExternalWrite || grant.grantedOneShotWritePath || grant.grantedOneShotDeletePath
      ? {
          ...(grant.grantedExternalWrite?.kind === 'dir'
            ? { approvedDirs: [grant.grantedExternalWrite.path] }
            : {}),
          ...(grant.grantedExternalWrite?.kind === 'file'
            ? { approvedFiles: [grant.grantedExternalWrite.path] }
            : {}),
          ...(grant.grantedOneShotWritePath || grant.grantedOneShotDeletePath
            ? {
                oneShotApprovedPaths: [
                  ...(grant.grantedOneShotWritePath ? [grant.grantedOneShotWritePath] : []),
                  ...(grant.grantedOneShotDeletePath ? [grant.grantedOneShotDeletePath] : [])
                ]
              }
            : {})
        }
      : undefined
  return {
    ...ctx,
    ...(nextDirs ? { readonlyAllowedDirs: nextDirs } : {}),
    ...(nextFiles ? { readonlyAllowedFiles: nextFiles } : {}),
    ...(extraWrite ? { externalWriteScope: mergeExternalWriteScopes(ctx.externalWriteScope, extraWrite) } : {})
  }
}
