// Workspace path resolution and run diff inspection helpers for `pelago.pipelines.{detectTestCommand,runs.diff}`.
import { basename } from 'node:path'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { inspectFolderSnapshotDiff } from '../../../bots/pelago-pipelines/pelago-pipeline-folder-snapshot'
import { isBotOwnedOrHiddenWorkspace } from '../../../bots/pelago-pipelines/pelago-pipeline-host-wiring'
import { collectPipelineStepCodeDelivery } from '../../../bots/pelago-pipelines/pelago-pipeline-workspace-binding'
import { collectActiveModelFabricVaultSecrets } from '../../../pelago-direct/pelago-direct-model-catalog'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { InvalidArgumentError } from '../core'

export async function resolveOwnerPipelineWorkspacePath(
  runtime: OrcaRuntimeService,
  worktreeId: string
): Promise<string | null> {
  const trimmed = worktreeId.trim()
  const parsed = parseWorkspaceKey(trimmed)
  if (parsed?.type === 'folder') {
    const folder = (runtime.listFolderWorkspaces?.() ?? []).find(
      (entry) => entry.id === parsed.folderWorkspaceId
    )
    if (!folder || folder.isArchived || folder.orcadRetained || folder.connectionId || !folder.folderPath) {
      return null
    }
    if (await isBotOwnedOrHiddenWorkspace(runtime, { folderWorkspaceId: folder.id, folderPath: folder.folderPath })) {
      throw new InvalidArgumentError('Cannot inspect a protected bot home directory.')
    }
    return folder.folderPath
  }
  const targetId = parsed?.type === 'worktree' ? parsed.worktreeId : trimmed
  const { worktrees } = await runtime
    .listManagedWorktrees(undefined, Number.MAX_SAFE_INTEGER)
    .catch(() => ({ worktrees: [] }))
  const hit = worktrees.find((wt) => wt.id === targetId || wt.id === trimmed)
  if (!hit?.path || hit.isArchived || (hit.hostId && hit.hostId !== LOCAL_EXECUTION_HOST_ID)) {
    return null
  }
  if (await isBotOwnedOrHiddenWorkspace(runtime, { folderPath: hit.path })) {
    throw new InvalidArgumentError('Cannot inspect a protected bot home directory.')
  }
  return hit.path
}

export async function inspectPipelineRunWorkspaceDiff(
  runtime: OrcaRuntimeService,
  run: PelagoPipelineRun
) {
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const snap = run.cursor.folderSnapshot ?? null
  if (snap) {
    if (snap.status === 'discarded') {
      return {
        kind: 'folder_snapshot' as const,
        runId: run.runId,
        status: snap.status,
        sourceDir: snap.sourceDir,
        sandboxDir: snap.sandboxDir,
        changedFileCount: 0,
        addedLines: 0,
        removedLines: 0,
        files: [],
        conflicts: [],
        diffPreview: '(snapshot sandbox discarded)',
        appliedAt: snap.appliedAt ?? null,
        rolledBackAt: snap.rolledBackAt ?? null,
        discardedAt: snap.discardedAt ?? null
      }
    }
    const inspected = await inspectFolderSnapshotDiff({ snapshot: snap, vaultSecrets })
    return {
      kind: 'folder_snapshot' as const,
      runId: run.runId,
      status: inspected.manifest.status,
      sourceDir: inspected.manifest.sourceDir,
      sandboxDir: inspected.manifest.sandboxDir,
      changedFileCount: inspected.diff.changedFileCount,
      addedLines: inspected.diff.addedLines,
      removedLines: inspected.diff.removedLines,
      files: inspected.diff.files,
      conflicts: inspected.conflicts,
      diffPreview: inspected.diff.diffPreview,
      appliedAt: inspected.manifest.appliedAt ?? null,
      rolledBackAt: inspected.manifest.rolledBackAt ?? null,
      discardedAt: inspected.manifest.discardedAt ?? null
    }
  }

  const isoId = run.cursor.isolatedWorktreeId?.trim() || null
  if (isoId) {
    const { worktrees } = await runtime
      .listManagedWorktrees(undefined, Number.MAX_SAFE_INTEGER)
      .catch(() => ({ worktrees: [] }))
    const wt = worktrees.find((entry) => entry.id === isoId)
    if (!wt?.path || wt.isArchived) {
      return {
        kind: 'git_worktree' as const,
        runId: run.runId,
        worktreeId: isoId,
        branch: null,
        missing: true,
        changedFileCount: 0,
        addedLines: 0,
        removedLines: 0,
        files: [],
        diffPreview: '(isolated Git worktree is no longer present)'
      }
    }
    const delivery = await collectPipelineStepCodeDelivery({
      workspace: {
        worktreeId: run.worktreeId ?? isoId,
        effectiveWorktreeId: wt.id,
        workspaceSelector: `id:${wt.id}`,
        name: wt.displayName?.trim() || basename(wt.path),
        path: wt.path,
        branch: wt.branch ?? null,
        baseRef: null,
        baseCommit: run.cursor.isolatedWorktreeBaseCommit ?? null,
        repoId: wt.repoId ?? null,
        repoName: null,
        isGitWorktree: true,
        isMainWorktree: false,
        isIsolatedBranch: true
      },
      sessionId: null,
      vaultSecrets
    })
    return {
      kind: 'git_worktree' as const,
      runId: run.runId,
      worktreeId: wt.id,
      repoId: wt.repoId ?? null,
      branch: wt.branch ?? null,
      missing: false,
      changedFileCount: delivery?.changedFileCount ?? 0,
      addedLines: delivery?.addedLines ?? 0,
      removedLines: delivery?.removedLines ?? 0,
      files: delivery?.files ?? [],
      diffPreview: delivery?.diffPreview ?? '(empty git diff)'
    }
  }

  return { kind: 'none' as const, runId: run.runId }
}
