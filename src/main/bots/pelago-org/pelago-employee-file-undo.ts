// Single shared backend executor for employee file undo (used by Pelago Direct `undo_file_change`
// and Antigravity / Codex `pelago bot doc undo`). Never duplicates logic across engines.
import { rm, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { PelagoExecFileBeforeSnapshot } from '../../../shared/ztc-bots/pelago-governance-contract'
import { verifyDirectTargetBeforeMutate } from '../../pelago-direct/pelago-direct-file-io'
import { ensureSandboxedParentDir } from '../../pelago-direct/pelago-direct-path-sandbox'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { writeRollbackConflictBackup } from './pelago-exec-snapshot-backups'
import {
  writeContentAddressedBlob,
  writeExclusiveSecureFile
} from './pelago-exec-snapshot-blobs'
import { capturePostMutationFileState } from './pelago-exec-snapshot-store'
import {
  detectLiveMismatch,
  planEmployeeFileUndo,
  readLiveFileWithMtime,
  resolveAuthorizedUndoTarget,
  tryLoadBeforeBytes,
  type LiveFileCheck,
  type ResolvedUndoTarget
} from './pelago-employee-file-undo-plan'
import { undoDeletedFolder } from './pelago-employee-folder-undo'
import {
  formatByteSize,
  formatShortClock,
  overrideFlagHint,
  redoFlagHint,
  type EmployeeFileUndoInput,
  type EmployeeFileUndoResult,
  type ParsedFileAudit
} from './pelago-employee-file-undo-types'

export type { EmployeeFileUndoInput, EmployeeFileUndoResult }

type PreparedRestoreOp = {
  target: ResolvedUndoTarget
  selectedBatch: ParsedFileAudit[]
  targetAudit: ParsedFileAudit
  targetBytes: Buffer | null
  live: LiveFileCheck
  hasConflict: boolean
}

async function buildLivePreUndoSnapshot(
  op: PreparedRestoreOp,
  actorBotId: string
): Promise<PelagoExecFileBeforeSnapshot> {
  const { target, targetAudit, live } = op
  const workspaceBotId =
    targetAudit.before.zoneKind === 'bot_workspace'
      ? (targetAudit.before.workspaceBotId ?? actorBotId)
      : null
  const base = {
    kind: 'exec_file_before' as const,
    path: target.targetAbs,
    displayPath: target.displayPath,
    zoneKind: targetAudit.before.zoneKind,
    ...(targetAudit.before.worktreeId ? { worktreeId: targetAudit.before.worktreeId } : {}),
    ...(workspaceBotId ? { workspaceBotId } : {})
  }
  if (live.kind === 'missing') {
    return { ...base, existed: false, sha256: null, byteLength: 0 }
  }
  if (live.kind === 'oversized') {
    return {
      ...base,
      existed: true,
      sha256: null,
      byteLength: live.byteLength,
      irreversible: true,
      snapshotOmittedReason: 'exceeds_max_bytes'
    }
  }
  const blobId = await writeContentAddressedBlob(live.sha256, live.bytes).catch(() => null)
  return {
    ...base,
    existed: true,
    sha256: live.sha256,
    byteLength: live.bytes.byteLength,
    ...(blobId ? { blobId } : { irreversible: true, snapshotOmittedReason: 'blob_write_failed' })
  }
}

async function applyFileRestoreOp(
  runtime: OrcaRuntimeService,
  input: EmployeeFileUndoInput,
  actorBot: { id: string; name: string },
  op: PreparedRestoreOp,
  undoCallId: string,
  movePeerPath?: string
): Promise<{ backupDisplayPath?: string }> {
  const { target, selectedBatch, targetAudit, targetBytes, live, hasConflict } = op
  if (hasConflict && live.kind === 'oversized') {
    throw new Error(
      `Cannot safely back up "${target.displayPath}": current file exceeds the 100 MB safety backup limit.`
    )
  }

  let backupDir: string | undefined
  let backupDisplayPath: string | undefined
  if (hasConflict && live.kind === 'ok') {
    const saved = await writeRollbackConflictBackup(
      targetAudit.record.auditId,
      target.displayPath,
      live.bytes
    )
    backupDir = saved.backupDir
    backupDisplayPath = saved.backupDisplayPath
  }

  const preUndoSnapshot = await buildLivePreUndoSnapshot(op, actorBot.id)
  try {
    if (targetBytes === null) {
      if (live.kind !== 'missing') {
        await verifyDirectTargetBeforeMutate(target.realRoot, target.targetAbs)
        await unlink(windowsFsPath(target.targetAbs))
      }
    } else {
      const realParent = await ensureSandboxedParentDir(target.realRoot, target.targetAbs)
      const finalTarget = join(realParent, basename(target.targetAbs))
      await verifyDirectTargetBeforeMutate(target.realRoot, finalTarget)
      await writeExclusiveSecureFile(finalTarget, targetBytes)
    }
  } catch (error) {
    if (backupDir) {
      await rm(windowsFsPath(backupDir), { recursive: true, force: true }).catch(() => undefined)
    }
    throw error
  }

  const undoneIds = selectedBatch.map((entry) => entry.record.auditId)
  for (const auditId of undoneIds) {
    await runtime.pelagoOrg.markAuditRolledBack(auditId).catch(() => null)
  }

  const postRestore = await capturePostMutationFileState({
    absPath: target.targetAbs,
    displayPath: target.displayPath,
    zoneKind: targetAudit.before.zoneKind,
    worktreeId: targetAudit.before.worktreeId ?? null,
    op: targetBytes === null ? 'delete' : 'overwrite'
  }).catch(() => null)

  const shortTime = formatShortClock(targetAudit.record.createdAt)
  const summary =
    targetBytes === null
      ? `Removed newly created ${target.displayPath}`
      : `Restored ${target.displayPath} to ${shortTime} version`
  const reason = backupDisplayPath
    ? `Undone by ${actorBot.name} over a later change (backup: ${backupDisplayPath})`
    : `Undone by ${actorBot.name} (${undoneIds.length} change${undoneIds.length === 1 ? '' : 's'})`

  await runtime.pelagoOrg.recordAudit({
    actorKind: 'bot',
    actorBotId: actorBot.id,
    actorBotName: actorBot.name,
    delegationId: null,
    action: targetBytes === null ? 'exec.file_delete' : 'exec.file_write',
    targetId: target.displayPath.slice(0, 180),
    summary,
    reason,
    beforeJson: JSON.stringify(preUndoSnapshot),
    afterJson: JSON.stringify({
      ...(postRestore ?? {
        kind: 'exec_file_after',
        op: targetBytes === null ? 'delete' : 'overwrite',
        existed: targetBytes !== null,
        path: target.targetAbs,
        displayPath: target.displayPath,
        zoneKind: targetAudit.before.zoneKind,
        sha256: null,
        byteLength: targetBytes ? targetBytes.byteLength : 0
      }),
      sessionId: input.sessionId,
      ...(input.turnId ? { turnId: input.turnId } : {}),
      callId: undoCallId,
      ...(movePeerPath ? { movePeerPath } : {}),
      isUndo: true,
      ...(selectedBatch.some(({ after }) => after.isObserved) ? { isObserved: true } : {}),
      undoOfAuditIds: undoneIds,
      restoredToAt: targetAudit.record.createdAt,
      ...(hasConflict ? { conflictOverride: true } : {}),
      ...(backupDisplayPath ? { backupDisplayPath } : {})
    })
  })
  return backupDisplayPath ? { backupDisplayPath } : {}
}

/** Executes employee file undo (or `--list`) through one shared host path for all three engines. */
export async function executeEmployeeFileUndo(
  runtime: OrcaRuntimeService,
  input: EmployeeFileUndoInput
): Promise<EmployeeFileUndoResult> {
  if (!runtime.bots.enabled()) {
    return { isError: true, text: 'Undo is only available for an active company employee.' }
  }
  const actorBot = runtime.bots.list().find((entry) => entry.id === input.botId)
  if (!actorBot || actorBot.paused) {
    return { isError: true, text: 'Paused or unknown employees cannot undo file changes.' }
  }

  const folder = await undoDeletedFolder(runtime, input, (file) => executeEmployeeFileUndo(runtime, file))
  if (folder) {
    return folder
  }

  const plan = await planEmployeeFileUndo(runtime, { ...input, botName: actorBot.name })
  if (plan.kind === 'reply') {
    return plan.result
  }

  const ops: PreparedRestoreOp[] = [
    {
      target: plan.target,
      selectedBatch: plan.selectedBatch,
      targetAudit: plan.targetAudit,
      targetBytes: plan.targetBytes,
      live: plan.live,
      hasConflict: plan.hasConflict
    }
  ]

  // When undoing a recorded move/rename pair (e.g. Codex move_path), validate the peer path BEFORE mutating either file.
  if (plan.pairedMovePeer) {
    const peerAudit = plan.pairedMovePeer
    let peerTarget: ResolvedUndoTarget
    try {
      peerTarget = await resolveAuthorizedUndoTarget(
        input.launchDirectory,
        peerAudit.canonicalPath,
        input.writableAllowedDirs
      )
    } catch (error) {
      return {
        isError: true,
        text: `Cannot undo move for ${plan.target.displayPath}: ${error instanceof Error ? error.message : String(error)}`
      }
    }
    let peerLive: LiveFileCheck
    try {
      peerLive = await readLiveFileWithMtime(peerTarget.targetAbs)
    } catch (error) {
      return {
        isError: true,
        text: error instanceof Error ? error.message : String(error)
      }
    }
    const peerMismatch = detectLiveMismatch(peerAudit, peerLive)
    if (peerMismatch && !input.evenIfChanged) {
      return {
        isError: true,
        text: `Cannot undo move involving ${peerTarget.displayPath} without confirmation: ${peerMismatch}. Ask the owner first, then re-run with ${overrideFlagHint(input.invokedViaEmployeeCli)}.`
      }
    }
    const peerLoaded = await tryLoadBeforeBytes(peerAudit.before)
    if (!peerLoaded.ok) {
      return {
        isError: true,
        text: `Cannot restore ${peerTarget.displayPath}: ${peerLoaded.reason}.`
      }
    }
    ops.push({
      target: peerTarget,
      selectedBatch: [peerAudit],
      targetAudit: peerAudit,
      targetBytes: peerLoaded.bytes,
      live: peerLive,
      hasConflict: peerMismatch !== null
    })
    // Crash-safe order: write restored source bytes BEFORE unlinking destination file.
    ops.sort((a, b) => (a.targetBytes === null ? 1 : 0) - (b.targetBytes === null ? 1 : 0))
  }

  const undoCallId = `undo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const backups: string[] = []
  try {
    for (let i = 0; i < ops.length; i += 1) {
      const op = ops[i]!
      const peerPath = ops.length === 2 ? ops[1 - i]!.target.targetAbs : undefined
      const applied = await applyFileRestoreOp(runtime, input, actorBot, op, undoCallId, peerPath)
      if (applied.backupDisplayPath) {
        backups.push(applied.backupDisplayPath)
      }
    }
  } catch (error) {
    return { isError: true, text: error instanceof Error ? error.message : String(error) }
  }

  const backupNote =
    backups.length > 0 ? ` Backed up the previous version first (${backups.join(', ')}).` : ''
  const leftNote = plan.leftInTurn > 0 ? ` Earlier changes of this same turn stay (${plan.leftInTurn}); undo again to go further back.` : ''
  const redoNote = `${leftNote} To bring back what was undone, use ${redoFlagHint(input.invokedViaEmployeeCli)}.`
  const count = plan.selectedBatch.filter((entry) => input.redo === true || entry.after.isUndo !== true).length
  const countWords = `${count} change${count === 1 ? '' : 's'}`

  if (ops.length === 2) {
    const restoredOp = ops.find((op) => op.targetBytes !== null) ?? ops[0]!
    const removedOp = ops.find((op) => op.targetBytes === null)
    const timeLabel = formatShortClock(restoredOp.targetAudit.record.createdAt)
    const sizeLabel = restoredOp.targetBytes ? formatByteSize(restoredOp.targetBytes.byteLength) : '0 B'
    return {
      isError: false,
      text: `Restored ${restoredOp.target.displayPath} to its ${timeLabel} version${removedOp ? ` and removed ${removedOp.target.displayPath}` : ''} (undid move; ${sizeLabel}, exact original bytes).${backupNote}${redoNote}`
    }
  }

  if (plan.targetBytes === null) {
    return {
      isError: false,
      text: `Removed newly created ${plan.target.displayPath} (undid ${countWords}).${backupNote}${redoNote}`
    }
  }
  const timeLabel = formatShortClock(plan.targetAudit.record.createdAt)
  const sizeLabel = formatByteSize(plan.targetBytes.byteLength)
  return {
    isError: false,
    text: `Restored ${plan.target.displayPath} to its ${timeLabel} version (undid ${countWords}; ${sizeLabel}, exact original bytes).${backupNote}${redoNote}`
  }
}
