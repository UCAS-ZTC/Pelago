// Records unasked (and outside-folder) file mutations from other engines with verified pre-mutation snapshots.
import { isAbsolute, resolve } from 'node:path'
import type { PelagoExecFileBeforeSnapshot } from '../../shared/ztc-bots/pelago-governance-contract'
import {
  buildRecoveredPreMutationFileSnapshot,
  normalizeSnapshotWorktreeId,
  readRegularFileBytesSafe,
  type RecoveredPreFileState
} from '../bots/pelago-org/pelago-exec-snapshot-blobs'
import { buildBoundedDirectDiff } from '../pelago-direct/pelago-direct-file-io'
import {
  resolveAuthorizedSharedDeliverableFlags,
  type DirectToolDispatchContext
} from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { resolveFileTargetForAudit } from '../pelago-direct/pelago-direct-tool-exec-audit'
import { recordPostExecutionAudit } from '../pelago-direct/pelago-direct-tool-exec-gate'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { partsOf, type EmployeeActionResult } from './employee-action'
import {
  collectNormalizedFileMutations,
  recoverFromAcpDiff,
  recoverFromCodexAdd,
  recoverFromCodexDelete,
  recoverFromCodexUpdate,
  type NormalizedFileMutation
} from './employee-file-diff-recover'
import {
  decodeStrictUtf8,
  irreversibleBefore,
  type LiveFileSample
} from './employee-file-patch-reverse'
import type { EmployeeSession } from './employee-tool-context'

/** Here the old text is worked out from a diff, in memory; more than this is no text somebody wrote. */
const TEXT_RECOVERY_MAX_BYTES = 2 * 1024 * 1024

async function sampleLiveFile(absPath: string): Promise<LiveFileSample> {
  try {
    const read = await readRegularFileBytesSafe(absPath, TEXT_RECOVERY_MAX_BYTES)
    return read.kind === 'ok' ? { kind: 'ok', bytes: read.bytes } : read
  } catch {
    return { kind: 'non_regular' }
  }
}

async function recoverBeforeState(
  mutation: NormalizedFileMutation,
  live: LiveFileSample,
  ctx: DirectToolDispatchContext
): Promise<RecoveredPreFileState> {
  const ev = mutation.evidence
  if (!ev) {
    const byteLength =
      live.kind === 'ok' ? live.bytes.byteLength : live.kind === 'oversized' ? live.byteLength : 0
    return irreversibleBefore(
      mutation.tool === 'delete_file' || live.kind !== 'missing',
      byteLength,
      'not_seen_before'
    )
  }
  switch (ev.kind) {
    case 'acp_diff':
      return recoverFromAcpDiff(ev, live, mutation.tool === 'delete_file', TEXT_RECOVERY_MAX_BYTES)
    case 'codex_add':
      return recoverFromCodexAdd(ev.diff, live, TEXT_RECOVERY_MAX_BYTES)
    case 'codex_delete':
      return recoverFromCodexDelete(ev.diff, live, TEXT_RECOVERY_MAX_BYTES)
    case 'codex_update':
      return recoverFromCodexUpdate(ev.diff, live, TEXT_RECOVERY_MAX_BYTES)
    case 'codex_move_dest': {
      if (live.kind === 'oversized') {
        return irreversibleBefore(false, live.byteLength, 'exceeds_max_bytes')
      }
      if (live.kind !== 'ok') {
        return irreversibleBefore(false, 0, 'diff_mismatch')
      }
      if (!decodeStrictUtf8(live.bytes)) {
        return irreversibleBefore(false, live.bytes.byteLength, 'not_text')
      }
      if (ev.diff.trim() !== '') {
        const rev = recoverFromCodexUpdate(ev.diff, live, TEXT_RECOVERY_MAX_BYTES)
        if (rev.kind !== 'bytes') {
          return irreversibleBefore(
            false,
            live.bytes.byteLength,
            rev.kind === 'irreversible' ? rev.reason : 'diff_mismatch'
          )
        }
      }
      return { kind: 'missing' }
    }
    case 'codex_move_src': {
      if (live.kind !== 'missing') {
        return irreversibleBefore(
          true,
          live.kind === 'ok' ? live.bytes.byteLength : 0,
          'diff_mismatch'
        )
      }
      const dest = await resolveFileTargetForAudit('write_file', { path: ev.destPath }, ctx)
      if (!dest.ok) {
        return irreversibleBefore(true, 0, 'outside_workspace')
      }
      const destLive = await sampleLiveFile(dest.absPath)
      if (destLive.kind === 'oversized') {
        return irreversibleBefore(true, destLive.byteLength, 'exceeds_max_bytes')
      }
      if (destLive.kind !== 'ok') {
        return irreversibleBefore(true, 0, 'diff_mismatch')
      }
      if (ev.diff.trim() === '') {
        return decodeStrictUtf8(destLive.bytes)
          ? { kind: 'bytes', bytes: destLive.bytes }
          : irreversibleBefore(true, destLive.bytes.byteLength, 'not_text')
      }
      return recoverFromCodexUpdate(ev.diff, destLive, TEXT_RECOVERY_MAX_BYTES)
    }
  }
}

function buildDiffPreview(
  displayPath: string,
  recovered: RecoveredPreFileState,
  live: LiveFileSample
): string | undefined {
  const beforeText =
    recovered.kind === 'bytes'
      ? decodeStrictUtf8(recovered.bytes)?.text
      : recovered.kind === 'missing'
        ? ''
        : null
  const afterText =
    live.kind === 'ok'
      ? decodeStrictUtf8(live.bytes)?.text
      : live.kind === 'missing'
        ? ''
        : null
  if (
    beforeText === null ||
    beforeText === undefined ||
    afterText === null ||
    afterText === undefined
  ) {
    return undefined
  }
  return buildBoundedDirectDiff(
    displayPath,
    recovered.kind === 'missing' ? '/dev/null' : `a/${displayPath}`,
    beforeText,
    afterText
  )?.patch
}

export function hasFileMutationParts(result: EmployeeActionResult): boolean {
  return (
    (result.fileChanges?.length ?? 0) > 0 ||
    partsOf(result.action).some((part) => part.kind === 'write' || part.kind === 'delete')
  )
}

export async function recordRecoveredFileChanges(
  result: EmployeeActionResult,
  ctx: DirectToolDispatchContext,
  employee: EmployeeSession,
  options?: { approvedProposalId?: string; skipAbsPaths?: ReadonlySet<string> }
): Promise<void> {
  const mutations = collectNormalizedFileMutations(result, ctx.launchDirectory)
  const bridge = ctx.pelagoDirectCollab?.executionGovernance
  for (const mutation of mutations) {
    const absGuess = isAbsolute(mutation.rawPath)
      ? resolve(windowsFsPath(mutation.rawPath))
      : resolve(windowsFsPath(ctx.launchDirectory), mutation.rawPath)
    const guessKey = process.platform === 'win32' ? absGuess.toLowerCase() : absGuess
    if (options?.skipAbsPaths?.has(guessKey)) {
      continue
    }
    // Use write_file resolution even for deletes because an unasked delete has already removed the file on disk.
    const resolved = await resolveFileTargetForAudit('write_file', { path: mutation.rawPath }, ctx)
    const call = {
      callId: result.callId,
      name: mutation.tool,
      argsJson: JSON.stringify({ path: mutation.rawPath })
    }
    if (!resolved.ok) {
      const existed =
        mutation.tool === 'delete_file' ||
        (mutation.evidence?.kind === 'acp_diff'
          ? mutation.evidence.oldText != null
          : mutation.evidence?.kind !== 'codex_add' &&
            mutation.evidence?.kind !== 'codex_move_dest')
      const worktreeId = normalizeSnapshotWorktreeId(ctx.worktreeId)
      const before: PelagoExecFileBeforeSnapshot = {
        kind: 'exec_file_before',
        existed,
        path: absGuess,
        displayPath: mutation.rawPath,
        zoneKind: employee.isIsolatedStep ? 'worktree' : 'bot_workspace',
        ...(worktreeId ? { worktreeId } : {}),
        sha256: null,
        byteLength: 0,
        irreversible: true,
        snapshotOmittedReason: 'outside_workspace'
      }
      await recordPostExecutionAudit(
        call,
        { path: mutation.rawPath },
        ctx,
        {
          ...(options?.approvedProposalId ? { approvedProposalId: options.approvedProposalId } : {}),
          fileTarget: { absPath: absGuess, displayPath: mutation.rawPath, before }
        },
        { isError: false }
      )
      continue
    }
    const resolvedKey =
      process.platform === 'win32' ? resolved.absPath.toLowerCase() : resolved.absPath
    if (options?.skipAbsPaths?.has(resolvedKey)) {
      continue
    }
    const shared = await resolveAuthorizedSharedDeliverableFlags(
      'write_file',
      { path: mutation.rawPath },
      ctx
    )
    const live = await sampleLiveFile(resolved.absPath)
    const recovered = await recoverBeforeState(mutation, live, ctx)
    const before =
      (bridge?.captureRecoveredFileSnapshot
        ? await bridge.captureRecoveredFileSnapshot({
            absPath: resolved.absPath,
            displayPath: resolved.displayPath,
            isExternalSharedMutation: shared.isAuthorizedSharedDeliverableMutation,
            ...(resolved.isExternalOwnerPlace ? { isExternalOwnerPlace: true } : {}),
            isBotHomeSession: ctx.isBotHomeSession === true,
            worktreeId: ctx.worktreeId,
            recovered
          })
        : await buildRecoveredPreMutationFileSnapshot({
            absPath: resolved.absPath,
            displayPath: resolved.displayPath,
            zoneKind: resolved.isExternalOwnerPlace
              ? 'owner_named_place'
              : employee.isIsolatedStep
                ? 'worktree'
                : 'bot_workspace',
            worktreeId: ctx.worktreeId,
            recovered
          })) ?? {
        kind: 'exec_file_before',
        existed: mutation.tool === 'delete_file' || live.kind !== 'missing',
        path: resolved.absPath,
        displayPath: resolved.displayPath,
        zoneKind: resolved.isExternalOwnerPlace
          ? 'owner_named_place'
          : employee.isIsolatedStep
            ? 'worktree'
            : 'bot_workspace',
        sha256: null,
        byteLength: 0,
        irreversible: true,
        snapshotOmittedReason: 'blob_write_failed'
      }
    const diffPatch = buildDiffPreview(resolved.displayPath, recovered, live)
    const rawPeer =
      mutation.evidence?.kind === 'codex_move_dest'
        ? mutation.evidence.srcPath
        : mutation.evidence?.kind === 'codex_move_src'
          ? mutation.evidence.destPath
          : undefined
    const movePeerPath = rawPeer
      ? isAbsolute(rawPeer)
        ? resolve(windowsFsPath(rawPeer))
        : resolve(windowsFsPath(ctx.launchDirectory), rawPeer)
      : undefined
    await recordPostExecutionAudit(
      call,
      { path: mutation.rawPath },
      ctx,
      {
        ...(options?.approvedProposalId ? { approvedProposalId: options.approvedProposalId } : {}),
        fileTarget: {
          absPath: resolved.absPath,
          displayPath: resolved.displayPath,
          before,
          ...(movePeerPath ? { movePeerPath } : {})
        }
      },
      { isError: false, ...(diffPatch ? { diffPatch } : {}) }
    )
  }
}
