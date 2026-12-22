// Bounded content-addressed file snapshot store & conflict-safe restore for execution-layer audit rollback.
import { unlink } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import type {
  PelagoExecFileAfterSnapshot,
  PelagoExecFileBeforeSnapshot,
  PelagoRollbackDetail
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { isDescendantOrEqual } from '../../filesystem/local-file-io/filesystem-path-containment'
import { assertWindowsUsableNewPath } from '../../filesystem/windows-entry-name'
import { verifyDirectTargetBeforeMutate } from '../../pelago-direct/pelago-direct-file-io'
import {
  assertSafeRelativeSegments,
  canonicalAcrossWsl
} from '../../pelago-direct/pelago-direct-path-primitives'
import {
  assertNoSymlinkBetween,
  ensureSandboxedParentDir
} from '../../pelago-direct/pelago-direct-path-sandbox'
import { hasSensitiveExternalRelativePath } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { hasProtectedWritableExternalPath } from '../../pelago-direct/pelago-direct-writable-allowlist'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  BLOB_SNAPSHOT_MAX_BYTES,
  normalizeSnapshotWorktreeId,
  readContentAddressedBlob,
  readRegularFileBytesSafe,
  sha256Hex,
  writeContentAddressedBlob,
  writeExclusiveSecureFile
} from './pelago-exec-snapshot-blobs'
import { collectAuthorizedRollbackRoots } from './pelago-exec-snapshot-roots'

export { BLOB_SNAPSHOT_MAX_BYTES } from './pelago-exec-snapshot-blobs'

/** Captures a bounded, verifiable pre-mutation file snapshot before write/edit/delete. */
export async function capturePreMutationFileSnapshot(input: {
  absPath: string
  displayPath: string
  zoneKind: PelagoExecFileBeforeSnapshot['zoneKind']
  worktreeId?: string | null
  isMainWorktree?: boolean
  /** When true, computes SHA-256 & byteLength only without persisting a rollback blob to disk. */
  readOnlyHashOnly?: boolean
}): Promise<PelagoExecFileBeforeSnapshot> {
  const canonicalPath = await canonicalAcrossWsl(input.absPath).catch(() =>
    resolve(windowsFsPath(input.absPath))
  )
  const normWorktreeId =
    input.zoneKind === 'worktree' ? normalizeSnapshotWorktreeId(input.worktreeId) : null
  const read = await readRegularFileBytesSafe(canonicalPath, BLOB_SNAPSHOT_MAX_BYTES)
  if (input.isMainWorktree === true) {
    return {
      kind: 'exec_file_before',
      existed: read.kind !== 'missing',
      path: canonicalPath,
      displayPath: input.displayPath,
      zoneKind: input.zoneKind,
      ...(normWorktreeId ? { worktreeId: normWorktreeId } : {}),
      sha256: read.kind === 'ok' ? read.sha256 : null,
      byteLength:
        read.kind === 'ok' ? read.bytes.byteLength : read.kind === 'oversized' ? read.byteLength : 0,
      irreversible: true,
      snapshotOmittedReason: 'main_worktree'
    }
  }
  if (read.kind === 'missing') {
    return {
      kind: 'exec_file_before',
      existed: false,
      path: canonicalPath,
      displayPath: input.displayPath,
      zoneKind: input.zoneKind,
      ...(normWorktreeId ? { worktreeId: normWorktreeId } : {}),
      sha256: null,
      byteLength: 0
    }
  }
  if (read.kind === 'oversized') {
    return {
      kind: 'exec_file_before',
      existed: true,
      path: canonicalPath,
      displayPath: input.displayPath,
      zoneKind: input.zoneKind,
      ...(normWorktreeId ? { worktreeId: normWorktreeId } : {}),
      sha256: null,
      byteLength: read.byteLength,
      irreversible: true,
      snapshotOmittedReason: 'exceeds_max_bytes'
    }
  }
  // Store all pre-mutation bytes in mode-0600 server-side blobs (never inline raw file contents into SQLite/RPC).
  const blobId = input.readOnlyHashOnly
    ? undefined
    : await writeContentAddressedBlob(read.sha256, read.bytes)
  return {
    kind: 'exec_file_before',
    existed: true,
    path: canonicalPath,
    displayPath: input.displayPath,
    zoneKind: input.zoneKind,
    ...(normWorktreeId ? { worktreeId: normWorktreeId } : {}),
    sha256: read.sha256,
    byteLength: read.bytes.byteLength,
    ...(blobId ? { blobId } : {})
  }
}

/** Captures post-mutation file hash & metadata for conflict detection on rollback. */
export async function capturePostMutationFileState(input: {
  absPath: string
  displayPath: string
  zoneKind: PelagoExecFileAfterSnapshot['zoneKind']
  worktreeId?: string | null
  op: PelagoExecFileAfterSnapshot['op']
  diffPreview?: string
}): Promise<PelagoExecFileAfterSnapshot> {
  const canonicalPath = await canonicalAcrossWsl(input.absPath).catch(() =>
    resolve(windowsFsPath(input.absPath))
  )
  const normWorktreeId =
    input.zoneKind === 'worktree' ? normalizeSnapshotWorktreeId(input.worktreeId) : null
  if (input.op === 'delete') {
    return {
      kind: 'exec_file_after',
      op: 'delete',
      existed: false,
      path: canonicalPath,
      displayPath: input.displayPath,
      zoneKind: input.zoneKind,
      ...(normWorktreeId ? { worktreeId: normWorktreeId } : {}),
      sha256: null,
      byteLength: 0,
      ...(input.diffPreview ? { diffPreview: input.diffPreview.slice(0, 2000) } : {})
    }
  }
  const read = await readRegularFileBytesSafe(canonicalPath, BLOB_SNAPSHOT_MAX_BYTES * 2).catch(
    () => ({ kind: 'missing' as const })
  )
  return {
    kind: 'exec_file_after',
    op: input.op,
    existed: read.kind !== 'missing',
    path: canonicalPath,
    displayPath: input.displayPath,
    zoneKind: input.zoneKind,
    ...(normWorktreeId ? { worktreeId: normWorktreeId } : {}),
    sha256: read.kind === 'ok' ? read.sha256 : null,
    byteLength:
      read.kind === 'ok' ? read.bytes.byteLength : read.kind === 'oversized' ? read.byteLength : 0,
    ...(input.diffPreview ? { diffPreview: input.diffPreview.slice(0, 2000) } : {})
  }
}

/** Conflict-checked, path-sandboxed real file rollback from captured `beforeJson` / `afterJson` snapshots. */
export async function restoreFileFromAuditSnapshot(
  runtime: OrcaRuntimeService,
  rawBefore: Record<string, unknown>,
  rawAfter: Record<string, unknown>,
  actorBotId?: string | null
): Promise<PelagoRollbackDetail> {
  if (rawBefore.kind !== 'exec_file_before' || typeof rawBefore.path !== 'string') {
    throw new InvalidArgumentError('Audit entry is missing a valid pre-mutation file snapshot.')
  }
  const before = rawBefore as unknown as PelagoExecFileBeforeSnapshot
  if (before.irreversible === true) {
    throw new InvalidArgumentError(
      before.snapshotOmittedReason === 'main_worktree'
        ? 'Changes inside a main worktree cannot be automatically rolled back.'
        : 'This file change exceeded the rollback snapshot size limit and cannot be automatically rolled back.'
    )
  }
  if (rawAfter.kind !== 'exec_file_after') {
    throw new InvalidArgumentError('Audit entry is missing post-mutation metadata for conflict verification.')
  }
  const after = rawAfter as unknown as PelagoExecFileAfterSnapshot

  const targetAbs = await canonicalAcrossWsl(before.path).catch(() =>
    resolve(windowsFsPath(before.path))
  )
  const authorizedRoots = await collectAuthorizedRollbackRoots(runtime, before, actorBotId)
  const containingRoot = authorizedRoots.find((root) => isDescendantOrEqual(targetAbs, root))
  if (!containingRoot || targetAbs === containingRoot) {
    throw new InvalidArgumentError(
      'Target file is no longer inside an authorized Pelago delivery folder or isolated worktree.'
    )
  }
  const relPosix = relative(containingRoot, targetAbs).replaceAll('\\', '/')
  assertSafeRelativeSegments(containingRoot, targetAbs)
  await assertWindowsUsableNewPath(targetAbs)
  if (
    !relPosix ||
    relPosix.startsWith('..') ||
    hasProtectedWritableExternalPath(relPosix) ||
    hasSensitiveExternalRelativePath(relPosix)
  ) {
    throw new InvalidArgumentError(`Refusing rollback on protected or sensitive path "${relPosix}".`)
  }
  await assertNoSymlinkBetween(containingRoot, targetAbs)

  // Fail-closed conflict protection: verify file state still matches the audited post-mutation hash.
  const live = await readRegularFileBytesSafe(targetAbs, BLOB_SNAPSHOT_MAX_BYTES * 2)
  if (after.op === 'delete') {
    if (live.kind !== 'missing') {
      throw new InvalidArgumentError(
        `Cannot roll back delete of "${before.displayPath}": a new file now exists at that path.`
      )
    }
  } else {
    if (typeof after.sha256 !== 'string' || !after.sha256) {
      throw new InvalidArgumentError(
        `Cannot safely roll back "${before.displayPath}": missing post-write integrity hash.`
      )
    }
    if (live.kind !== 'ok' || live.sha256 !== after.sha256) {
      throw new InvalidArgumentError(
        `Cannot roll back "${before.displayPath}": file was modified externally after this audited write.`
      )
    }
  }

  if (!before.existed) {
    if (live.kind !== 'missing') {
      await verifyDirectTargetBeforeMutate(containingRoot, targetAbs)
      await unlink(windowsFsPath(targetAbs))
    }
    return {
      kind: 'file_removed',
      path: before.displayPath,
      summary: `Removed newly created file ${before.displayPath}`
    }
  }

  let payload: Buffer
  if (typeof before.blobId === 'string' && typeof before.sha256 === 'string') {
    payload = await readContentAddressedBlob(before.blobId, before.sha256)
  } else if (typeof before.inlineText === 'string') {
    // Legacy compatibility if an older audit entry stored inlineText.
    payload = Buffer.from(before.inlineText, 'utf8')
    if (before.sha256 && sha256Hex(payload) !== before.sha256) {
      throw new InvalidArgumentError('Inline rollback snapshot failed SHA-256 integrity check.')
    }
  } else {
    throw new InvalidArgumentError('Audit snapshot is missing its rollback blob.')
  }

  const realParent = await ensureSandboxedParentDir(containingRoot, targetAbs)
  const finalTarget = join(realParent, basename(targetAbs))
  await verifyDirectTargetBeforeMutate(containingRoot, finalTarget)
  await writeExclusiveSecureFile(finalTarget, payload)
  return {
    kind: 'file_restored',
    path: before.displayPath,
    summary: `Restored previous version of ${before.displayPath}`
  }
}
