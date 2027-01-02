// Shared path-containment helpers and external read access evaluator across all three engines.
import { lstat } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import type { PelagoExternalReadGrant } from '../../../shared/ztc-bots/pelago-governance-contract'
import {
  isDescendantOrEqual,
  isENOENT
} from '../../filesystem/local-file-io/filesystem-path-containment'
import {
  assertNoSymlinkBetween,
  canonicalAcrossWsl
} from '../../pelago-direct/pelago-direct-path-primitives'
import { formatAllowedFoldersRefusal } from '../../pelago-direct/pelago-direct-path-refusal'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import type { ReadOnlySessionMode } from '../bot-look-around-policy'
import { grantTargetForResolvedExternalPath } from './approved-external-read-places'
import { handBackFolderOnce } from './folder-beside-named-file'
import {
  resolveOwnerNamedPlace,
  reverifyOwnerNamedPlace
} from './owner-named-path-extract'
import {
  isForbiddenOwnerNamedPath,
  normalizeComparablePath,
  type OwnerNamedPathPolicyOptions
} from './owner-named-path-policy'
import {
  explainForbiddenOwnerNamedPath,
  type ExternalWriteScope
} from './owner-named-write-policy'

export type ExternalReadEvalResult =
  | { kind: 'internal' }
  | { kind: 'forbidden'; reason: string }
  | { kind: 'missing'; reason: string }
  | { kind: 'ask_read_grant'; grant: PelagoExternalReadGrant; resolvedPath: string }

export function sameExternalPath(a: string, b: string, platform = process.platform): boolean {
  return normalizeComparablePath(a, platform) === normalizeComparablePath(b, platform)
}

export async function isInsideAnyDir(
  rawPath: string,
  launchDirectory: string,
  dirs: readonly string[]
): Promise<boolean> {
  const cleaned = rawPath.trim()
  if (!cleaned) {
    return false
  }
  const rootAbs = resolve(windowsFsPath(launchDirectory))
  const candidateAbs = isAbsolute(cleaned) ? resolve(windowsFsPath(cleaned)) : resolve(rootAbs, cleaned)
  const realCandidate = await canonicalAcrossWsl(candidateAbs).catch(() => candidateAbs)
  for (const dir of dirs) {
    if (!dir?.trim()) {
      continue
    }
    const dirAbs = resolve(windowsFsPath(dir))
    const realDir = await canonicalAcrossWsl(dirAbs).catch(() => dirAbs)
    if (isDescendantOrEqual(candidateAbs, dirAbs) || isDescendantOrEqual(realCandidate, realDir)) {
      return true
    }
  }
  return false
}

export async function matchVerifiedExternalDir(
  absTarget: string,
  canonicalTarget: string,
  dirs: readonly string[] | undefined,
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<string | null> {
  if (!dirs?.length) {
    return null
  }
  for (const dir of dirs) {
    if (!dir || !isAbsolute(dir)) {
      continue
    }
    const dirAbs = resolve(windowsFsPath(dir))
    const realDir = await canonicalAcrossWsl(dirAbs).catch(() => null)
    if (
      !realDir ||
      !isDescendantOrEqual(canonicalTarget, realDir) ||
      sameExternalPath(canonicalTarget, realDir, policyOptions?.platform)
    ) {
      continue
    }
    if (!(await reverifyOwnerNamedPlace({ kind: 'dir', path: realDir }, policyOptions))) {
      continue
    }
    try {
      await assertNoSymlinkBetween(realDir, canonicalTarget)
      if (isDescendantOrEqual(absTarget, dirAbs)) {
        const rel = relative(dirAbs, absTarget)
        if (rel) {
          await assertNoSymlinkBetween(realDir, resolve(realDir, rel))
        }
      }
    } catch {
      return null
    }
    return realDir
  }
  return null
}

export async function matchVerifiedExternalFile(
  canonicalTarget: string,
  files: readonly string[] | undefined,
  existed: boolean,
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<boolean> {
  if (!files?.length) {
    return false
  }
  const platform = policyOptions?.platform ?? process.platform
  for (const file of files) {
    if (!file || !isAbsolute(file)) {
      continue
    }
    const realFile = await canonicalAcrossWsl(file).catch(() => resolve(windowsFsPath(file)))
    if (!sameExternalPath(canonicalTarget, realFile, platform)) {
      continue
    }
    if (existed && !(await reverifyOwnerNamedPlace({ kind: 'file', path: canonicalTarget }, policyOptions))) {
      return false
    }
    return true
  }
  return false
}

/** Evaluates an external read request outside workspace + allowed read folders/files. */
export async function evaluateExternalReadAccess(input: {
  rawPath: string
  launchDirectory: string
  writableAllowedDirs?: readonly string[]
  readonlyAllowedDirs?: readonly string[]
  readonlyAllowedFiles?: readonly string[]
  externalWriteScope?: ExternalWriteScope
  subordinateHomes?: readonly string[]
  sessionTempDirs?: readonly string[]
  actsForOwner?: boolean
  readOnlyMode?: ReadOnlySessionMode | null
  /** The chat that looks. */
  sessionId?: string
  allowTraversalAskOnce?: boolean
  policyOptions?: OwnerNamedPathPolicyOptions
}): Promise<ExternalReadEvalResult> {
  const { rawPath, launchDirectory, policyOptions } = input
  const platform = policyOptions?.platform ?? process.platform
  const allReadDirs = [
    launchDirectory,
    ...(input.writableAllowedDirs ?? []),
    ...(input.readonlyAllowedDirs ?? []),
    ...(input.externalWriteScope?.ownerNamedDirs ?? []),
    ...(input.externalWriteScope?.approvedDirs ?? []),
    ...(input.subordinateHomes ?? []),
    ...(input.sessionTempDirs ?? [])
  ]
  if (await isInsideAnyDir(rawPath, launchDirectory, allReadDirs)) {
    return { kind: 'internal' }
  }
  const allReadFiles = [
    ...(input.readonlyAllowedFiles ?? []),
    ...(input.externalWriteScope?.ownerNamedFiles ?? []),
    ...(input.externalWriteScope?.approvedFiles ?? []),
    ...(input.externalWriteScope?.oneShotApprovedPaths ?? [])
  ]
  if (allReadFiles.some((f) => sameExternalPath(f, rawPath, platform))) {
    return { kind: 'internal' }
  }
  if (input.actsForOwner !== true || input.readOnlyMode != null) {
    return {
      kind: 'forbidden',
      reason: 'External read approval requires an owner-acting interactive turn.'
    }
  }
  const trimmed = rawPath.trim()
  const hasTraversal = !isAbsolute(trimmed) || /(?:^|[\\/])\.\.(?:$|[\\/])/.test(trimmed)
  const abs = isAbsolute(trimmed)
    ? resolve(windowsFsPath(trimmed))
    : resolve(windowsFsPath(launchDirectory), trimmed)
  const forbiddenWithHint = (target: string): ExternalReadEvalResult => ({
    kind: 'forbidden',
    reason: `${explainForbiddenOwnerNamedPath(target, 'read', policyOptions)} ${formatAllowedFoldersRefusal({
      rawPath: trimmed,
      access: 'read',
      launchDirectory,
      writableAllowedDirs: input.writableAllowedDirs,
      readonlyAllowedDirs: input.readonlyAllowedDirs,
      readonlyAllowedFiles: input.readonlyAllowedFiles,
      subordinateHomes: input.subordinateHomes,
      sessionTempDirs: input.sessionTempDirs
    })}`
  })
  if (isForbiddenOwnerNamedPath(trimmed, policyOptions) || isForbiddenOwnerNamedPath(abs, policyOptions)) {
    return forbiddenWithHint(abs)
  }
  if (hasTraversal && !input.allowTraversalAskOnce) {
    return forbiddenWithHint(trimmed)
  }
  const info = await lstat(windowsFsPath(abs)).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (!info) {
    return { kind: 'missing', reason: `There is no file or folder at "${trimmed}".` }
  }
  const resolved = await resolveOwnerNamedPlace({ raw: abs, quoted: true }, policyOptions)
  if (!resolved) {
    return forbiddenWithHint(abs)
  }
  const grant = await grantTargetForResolvedExternalPath(resolved, policyOptions)
  if (!grant) {
    return forbiddenWithHint(resolved.path)
  }
  const handedBack =
    resolved.kind === 'dir' ? handBackFolderOnce(input.sessionId, resolved.path, allReadFiles, platform) : null
  if (handedBack) {
    return { kind: 'forbidden', reason: handedBack }
  }
  return { kind: 'ask_read_grant', grant, resolvedPath: resolved.path }
}
