// Bounded content-addressed file snapshot store & conflict-safe restore for execution-layer audit rollback.
import { rm, unlink } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type {
  PelagoExecFileAfterSnapshot,
  PelagoExecFileBeforeSnapshot,
  PelagoRollbackDetail
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { verifyDirectTargetBeforeMutate } from '../../pelago-direct/pelago-direct-file-io'
import { canonicalAcrossWsl } from '../../pelago-direct/pelago-direct-path-primitives'
import { ensureSandboxedParentDir } from '../../pelago-direct/pelago-direct-path-sandbox'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  BLOB_SNAPSHOT_MAX_BYTES,
  normalizeSnapshotWorktreeId,
  readRegularFileBytesSafe,
  writeContentAddressedBlob,
  writeExclusiveSecureFile
} from './pelago-exec-snapshot-blobs'
import {
  recordConflictOverrideAudit,
  writeRollbackConflictBackup
} from './pelago-exec-snapshot-backups'
import {
  loadRollbackTargetBytes,
  validateFileRollbackContext
} from './pelago-exec-snapshot-conflict'

export { BLOB_SNAPSHOT_MAX_BYTES } from './pelago-exec-snapshot-blobs'
export { previewFileAuditRollback } from './pelago-exec-snapshot-conflict'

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

export type RestoreFileAuditOptions = {
  auditId?: string
  conflictStrategy?: 'abort' | 'backup_and_restore'
  expectedLiveSha256?: string | null
}

/** Conflict-checked, path-sandboxed real file rollback with optional safe backup-then-restore override. */
export async function restoreFileFromAuditSnapshot(
  runtime: OrcaRuntimeService,
  rawBefore: Record<string, unknown>,
  rawAfter: Record<string, unknown>,
  actorBotId?: string | null,
  options?: RestoreFileAuditOptions
): Promise<PelagoRollbackDetail> {
  const { before, after, containingRoot, targetAbs } = await validateFileRollbackContext(
    runtime,
    rawBefore,
    rawAfter,
    actorBotId
  )
  const payload = await loadRollbackTargetBytes(before)
  const live = await readRegularFileBytesSafe(targetAbs, BLOB_SNAPSHOT_MAX_BYTES)
  const allowBackupOverride = options?.conflictStrategy === 'backup_and_restore'

  let hasConflict = false
  let conflictMsg = `Cannot roll back "${before.displayPath}": file was modified externally after this audited write.`
  if (after.op === 'delete') {
    if (live.kind !== 'missing') {
      hasConflict = true
      conflictMsg = `Cannot roll back delete of "${before.displayPath}": a new file now exists at that path.`
    }
  } else if (typeof after.sha256 !== 'string' || !after.sha256) {
    throw new InvalidArgumentError(
      `Cannot safely roll back "${before.displayPath}": missing post-write integrity hash.`
    )
  } else if (live.kind !== 'ok' || live.sha256 !== after.sha256) {
    hasConflict = true
  }

  if (hasConflict && !allowBackupOverride) {
    throw new InvalidArgumentError(conflictMsg)
  }

  let backupPath: string | undefined
  let backupDir: string | undefined
  let backupDisplayPath: string | undefined
  let preRollbackSnapshot: PelagoExecFileBeforeSnapshot | null = null
  const workspaceBotId =
    before.zoneKind === 'bot_workspace' ? (before.workspaceBotId ?? actorBotId ?? null) : null
  if (hasConflict && allowBackupOverride) {
    if (live.kind === 'oversized') {
      throw new InvalidArgumentError(
        `Cannot safely back up "${before.displayPath}": current file exceeds the 2 MiB safety backup limit.`
      )
    }
    // Mandatory TOCTOU pin: caller MUST pass expectedLiveSha256 from rollbackPreview.
    if (options?.expectedLiveSha256 === undefined) {
      throw new InvalidArgumentError(
        `Conflict override rollback for "${before.displayPath}" requires expectedLiveSha256 from rollbackPreview.`
      )
    }
    const currentLiveSha = live.kind === 'ok' ? live.sha256 : null
    if (options.expectedLiveSha256 !== currentLiveSha) {
      throw new InvalidArgumentError(
        `File "${before.displayPath}" changed again while reviewing the conflict. Please refresh the conflict diff before restoring.`
      )
    }
    if (live.kind === 'ok') {
      const saved = await writeRollbackConflictBackup(
        options?.auditId ?? 'rollback',
        before.displayPath,
        live.bytes
      )
      backupPath = saved.backupPath
      backupDir = saved.backupDir
      backupDisplayPath = saved.backupDisplayPath
      // Persist content-addressed blob directly from already-verified `live.bytes` (zero second disk read!).
      const blobId = await writeContentAddressedBlob(live.sha256, live.bytes).catch(() => null)
      preRollbackSnapshot = {
        kind: 'exec_file_before',
        path: targetAbs,
        displayPath: before.displayPath,
        zoneKind: before.zoneKind,
        ...(before.worktreeId ? { worktreeId: before.worktreeId } : {}),
        ...(workspaceBotId ? { workspaceBotId } : {}),
        existed: true,
        sha256: live.sha256,
        byteLength: live.bytes.byteLength,
        ...(blobId ? { blobId } : { irreversible: true, snapshotOmittedReason: 'blob_write_failed' })
      }
    } else if (payload) {
      preRollbackSnapshot = {
        kind: 'exec_file_before',
        path: targetAbs,
        displayPath: before.displayPath,
        zoneKind: before.zoneKind,
        ...(before.worktreeId ? { worktreeId: before.worktreeId } : {}),
        ...(workspaceBotId ? { workspaceBotId } : {}),
        existed: false,
        sha256: null,
        byteLength: 0
      }
    }
  }

  let detail: PelagoRollbackDetail
  try {
    if (!payload) {
      if (live.kind !== 'missing') {
        await verifyDirectTargetBeforeMutate(containingRoot, targetAbs)
        await unlink(windowsFsPath(targetAbs))
      }
      detail = {
        kind: 'file_removed',
        path: before.displayPath,
        ...(backupPath ? { backupPath, backupDisplayPath } : {}),
        summary: `Removed newly created file ${before.displayPath}`
      }
    } else {
      const realParent = await ensureSandboxedParentDir(containingRoot, targetAbs)
      const finalTarget = join(realParent, basename(targetAbs))
      await verifyDirectTargetBeforeMutate(containingRoot, finalTarget)
      await writeExclusiveSecureFile(finalTarget, payload)
      detail = {
        kind: 'file_restored',
        path: before.displayPath,
        ...(backupPath ? { backupPath, backupDisplayPath } : {}),
        summary: `Restored previous version of ${before.displayPath}`
      }
    }
  } catch (err) {
    if (backupDir) {
      await rm(windowsFsPath(backupDir), { recursive: true, force: true }).catch(() => undefined)
    }
    throw err
  }

  // Skip recording a no-op delete audit when file was already missing on disk and target is delete.
  if (hasConflict && allowBackupOverride && preRollbackSnapshot) {
    const postRestore = await capturePostMutationFileState({
      absPath: targetAbs,
      displayPath: before.displayPath,
      zoneKind: before.zoneKind,
      worktreeId: before.worktreeId ?? null,
      op: payload ? 'overwrite' : 'delete'
    }).catch(() => null)
    const auditId = await recordConflictOverrideAudit(runtime, {
      displayPath: before.displayPath,
      hasPayload: Boolean(payload),
      workspaceBotId,
      auditId: options?.auditId,
      backupDisplayPath,
      preRollbackSnapshot,
      postRestore
    })
    if (auditId) {
      detail.rollbackAuditId = auditId
    }
  }

  return detail
}
