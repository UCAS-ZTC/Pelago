// Unified external write/delete access evaluator shared by Pelago Direct, Antigravity, and Codex.
import { lstat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import type { PelagoExternalWriteGrant } from '../../../shared/ztc-bots/pelago-governance-contract'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import { assertWindowsUsableNewPath } from '../../filesystem/windows-entry-name'
import { checkWriteTargetLockedOrReadOnly } from '../../pelago-direct/pelago-direct-file-lock-check'
import {
  assertCleanRawPath,
  canonicalAcrossWsl,
  PathSandboxError
} from '../../pelago-direct/pelago-direct-path-primitives'
import { formatAllowedFoldersRefusal } from '../../pelago-direct/pelago-direct-path-refusal'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import type { ReadOnlySessionMode } from '../bot-look-around-policy'
import { writeGrantTargetForExternalPath } from './approved-external-write-places'
import {
  evaluateExternalReadAccess,
  isInsideAnyDir,
  matchVerifiedExternalDir,
  matchVerifiedExternalFile,
  type ExternalReadEvalResult
} from './external-read-evaluate'
import type { OwnerNamedPathPolicyOptions } from './owner-named-path-policy'
import {
  explainForbiddenOwnerNamedPath,
  isAutoRunOrExecutableWriteTargetAsync,
  isForbiddenOwnerNamedWritePath,
  type ExternalWriteScope
} from './owner-named-write-policy'

export { evaluateExternalReadAccess, type ExternalReadEvalResult }

export type ExternalWriteEvalResult =
  | { kind: 'internal' }
  | { kind: 'forbidden'; reason: string }
  | { kind: 'blocked_lock_or_readonly'; reason: string }
  | { kind: 'missing'; reason: string }
  | { kind: 'auto'; canonicalPath: string; displayPath: string; existed: boolean }
  | {
      kind: 'ask_write_grant'
      canonicalPath: string
      displayPath: string
      existed: boolean
      grant: PelagoExternalWriteGrant
    }
  | {
      kind: 'ask_once'
      canonicalPath: string
      displayPath: string
      existed: boolean
      reasonKind: 'executable' | 'empty_file' | 'traversal' | 'no_safe_folder'
    }
  | { kind: 'ask_delete'; canonicalPath: string; displayPath: string; existed: true }

/** Evaluates an external write or delete request uniformly across Pelago Direct, Antigravity, and Codex. */
export async function evaluateExternalWriteAccess(input: {
  rawPath: string
  launchDirectory: string
  writableAllowedDirs?: readonly string[]
  sessionTempDirs?: readonly string[]
  externalWriteScope?: ExternalWriteScope
  actsForOwner?: boolean
  readOnlyMode?: ReadOnlySessionMode | null
  access: 'write' | 'delete'
  emptiesFile?: boolean
  allowTraversalAskOnce?: boolean
  policyOptions?: OwnerNamedPathPolicyOptions
}): Promise<ExternalWriteEvalResult> {
  const { rawPath, launchDirectory, policyOptions } = input
  const internalDirs = [launchDirectory, ...(input.writableAllowedDirs ?? [])]
  if (await isInsideAnyDir(rawPath, launchDirectory, internalDirs)) {
    return { kind: 'internal' }
  }
  const allowedHint = formatAllowedFoldersRefusal({
    rawPath,
    access: 'write',
    launchDirectory,
    writableAllowedDirs: input.writableAllowedDirs
  })
  const forbiddenWithHint = (target: string): ExternalWriteEvalResult => ({
    kind: 'forbidden',
    reason: `${explainForbiddenOwnerNamedPath(target, 'write', policyOptions)} ${allowedHint}`
  })
  if (input.sessionTempDirs?.length && (await isInsideAnyDir(rawPath, launchDirectory, input.sessionTempDirs))) {
    return { kind: 'forbidden', reason: allowedHint }
  }
  if (input.actsForOwner !== true || input.readOnlyMode != null) {
    return {
      kind: 'forbidden',
      reason: 'External file changes require an owner-acting interactive turn.'
    }
  }
  let cleaned: string
  try {
    cleaned = assertCleanRawPath(rawPath)
  } catch (err) {
    return {
      kind: 'forbidden',
      reason:
        err instanceof PathSandboxError
          ? err.message
          : `${explainForbiddenOwnerNamedPath(rawPath, 'write', policyOptions)} ${allowedHint}`
    }
  }
  const hasTraversal = /(?:^|[\\/])\.\.(?:$|[\\/])/.test(cleaned)
  if (!isAbsolute(cleaned) || hasTraversal) {
    const resolvedCand = isAbsolute(cleaned)
      ? resolve(windowsFsPath(cleaned))
      : resolve(windowsFsPath(launchDirectory), cleaned)
    if (isForbiddenOwnerNamedWritePath(resolvedCand, policyOptions)) {
      return forbiddenWithHint(resolvedCand)
    }
    if (!input.allowTraversalAskOnce) {
      return forbiddenWithHint(cleaned)
    }
    const existingInfo = await lstat(windowsFsPath(resolvedCand)).catch(() => null)
    return {
      kind: 'ask_once',
      canonicalPath: resolvedCand,
      displayPath: resolvedCand,
      existed: Boolean(existingInfo),
      reasonKind: 'traversal'
    }
  }

  if (isForbiddenOwnerNamedWritePath(cleaned, policyOptions)) {
    return forbiddenWithHint(cleaned)
  }
  const absTarget = resolve(windowsFsPath(cleaned))
  const rawInfo = await lstat(windowsFsPath(absTarget)).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (rawInfo?.isSymbolicLink()) {
    return {
      kind: 'forbidden',
      reason: `\u4e0d\u80fd\u901a\u8fc7\u8f6f\u94fe\u63a5\u4fee\u6539\u6587\u4ef6 "${cleaned}"\u3002(Refusing to write through symbolic link "${cleaned}".)`
    }
  }
  if (rawInfo?.isDirectory()) {
    return { kind: 'forbidden', reason: `Path "${cleaned}" is a directory, not a file.` }
  }
  let canonicalPath: string
  try {
    canonicalPath = await canonicalAcrossWsl(absTarget)
  } catch {
    return forbiddenWithHint(cleaned)
  }
  if (isForbiddenOwnerNamedWritePath(canonicalPath, policyOptions)) {
    return forbiddenWithHint(canonicalPath)
  }
  try {
    await assertWindowsUsableNewPath(canonicalPath)
  } catch (err) {
    return {
      kind: 'forbidden',
      reason:
        err instanceof Error
          ? err.message
          : explainForbiddenOwnerNamedPath(cleaned, 'write', policyOptions)
    }
  }
  const canonInfo = await lstat(windowsFsPath(canonicalPath)).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (canonInfo?.isSymbolicLink()) {
    return {
      kind: 'forbidden',
      reason: `\u4e0d\u80fd\u901a\u8fc7\u8f6f\u94fe\u63a5\u4fee\u6539\u6587\u4ef6 "${cleaned}"\u3002(Refusing to write through symbolic link "${cleaned}".)`
    }
  }
  if (canonInfo?.isDirectory()) {
    return { kind: 'forbidden', reason: `Path "${cleaned}" is a directory, not a file.` }
  }
  const existed = canonInfo !== null && canonInfo.isFile()

  if (existed && input.access === 'write') {
    const lockIssue = await checkWriteTargetLockedOrReadOnly(canonicalPath, canonicalPath)
    if (lockIssue) {
      return { kind: 'blocked_lock_or_readonly', reason: lockIssue.message }
    }
  }
  if (input.access === 'delete') {
    if (!existed) {
      return { kind: 'missing', reason: `There is no file "${canonicalPath}" to delete.` }
    }
    return { kind: 'ask_delete', canonicalPath, displayPath: canonicalPath, existed: true }
  }
  if (await isAutoRunOrExecutableWriteTargetAsync(canonicalPath, policyOptions)) {
    return {
      kind: 'ask_once',
      canonicalPath,
      displayPath: canonicalPath,
      existed,
      reasonKind: 'executable'
    }
  }
  if (input.emptiesFile === true && existed && (canonInfo?.size ?? 0) > 0) {
    return {
      kind: 'ask_once',
      canonicalPath,
      displayPath: canonicalPath,
      existed: true,
      reasonKind: 'empty_file'
    }
  }

  const scope = input.externalWriteScope
  if (
    (await matchVerifiedExternalFile(canonicalPath, scope?.oneShotApprovedPaths, existed, policyOptions)) ||
    (await matchVerifiedExternalFile(canonicalPath, scope?.ownerNamedFiles, existed, policyOptions)) ||
    (await matchVerifiedExternalFile(canonicalPath, scope?.approvedFiles, existed, policyOptions)) ||
    (await matchVerifiedExternalDir(absTarget, canonicalPath, scope?.approvedDirs, policyOptions)) !== null
  ) {
    return { kind: 'auto', canonicalPath, displayPath: canonicalPath, existed }
  }
  const matchedNamedDir = await matchVerifiedExternalDir(
    absTarget,
    canonicalPath,
    scope?.ownerNamedDirs,
    policyOptions
  )
  if (matchedNamedDir !== null) {
    if (!existed) {
      return { kind: 'auto', canonicalPath, displayPath: canonicalPath, existed: false }
    }
    return {
      kind: 'ask_write_grant',
      canonicalPath,
      displayPath: canonicalPath,
      existed: true,
      grant: { kind: 'dir', path: matchedNamedDir }
    }
  }

  const grant = await writeGrantTargetForExternalPath(canonicalPath, existed, policyOptions)
  if (grant) {
    return { kind: 'ask_write_grant', canonicalPath, displayPath: canonicalPath, existed, grant }
  }
  return {
    kind: 'ask_once',
    canonicalPath,
    displayPath: canonicalPath,
    existed,
    reasonKind: 'no_safe_folder'
  }
}
