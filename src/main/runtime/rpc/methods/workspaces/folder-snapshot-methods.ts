import {
  getConnectionExecutionHostId,
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import {
  FolderSnapshotCreateCheckpointParams,
  FolderSnapshotDiscardParams,
  FolderSnapshotEnsureBaselineParams,
  FolderSnapshotRollbackParams,
  FolderSnapshotStatusDiffParams
} from '../../../../../shared/rpc-contract/filesystem/folder-snapshot-params'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { folderSnapshotService } from '../../../../filesystem/folder-snapshot/folder-snapshot-service'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { defineMethod, InvalidArgumentError } from '../../core'
import { assertHostDesktopOwner } from '../bots-caller-gates'

const FOLDER_SNAPSHOT_OWNER_REFUSAL =
  'Folder snapshot operations must be performed directly by the human owner on the desktop host.'

type ResolvedSnapshotTarget = {
  workspaceId: string
  sourceDir: string
  executionHostId: string
}

async function resolveFolderSnapshotTarget(
  runtime: OrcaRuntimeService,
  workspaceId: string,
  requestedHostId?: string
): Promise<ResolvedSnapshotTarget> {
  const requiredHost = requestedHostId ? (normalizeExecutionHostId(requestedHostId) ?? undefined) : undefined
  const scope = parseWorkspaceKey(workspaceId)
  if (scope?.type === 'folder') {
    const resolved =
      runtime.resolveManagedFolderWorkspace?.(workspaceId, requiredHost) ??
      runtime.resolveManagedFolderWorkspace?.(workspaceId)
    if (resolved) {
      const folderHost = resolved.hostId ?? getRepoExecutionHostId(resolved.workspace)
      return {
        workspaceId,
        sourceDir: resolved.workspace.folderPath ?? '',
        executionHostId:
          parseExecutionHostId(folderHost)?.kind === 'ssh'
            ? folderHost
            : (requestedHostId ?? folderHost)
      }
    }
    const folders = runtime.listFolderWorkspaces?.() ?? []
    const match = folders.find((f) => f.id === scope.folderWorkspaceId)
    if (match) {
      const folderHost = getRepoExecutionHostId(match)
      return {
        workspaceId,
        sourceDir: match.folderPath ?? '',
        executionHostId:
          parseExecutionHostId(folderHost)?.kind === 'ssh'
            ? folderHost
            : (requestedHostId ?? folderHost)
      }
    }
  }

  const selector = workspaceId.startsWith('id:') ? workspaceId : `id:${workspaceId}`
  const tryShow = async (hostId?: ExecutionHostId) =>
    runtime.showManagedWorktree(selector, hostId, { matchFolders: true }).catch(() => null)
  const worktree = (requiredHost ? await tryShow(requiredHost) : null) ?? (await tryShow())
  if (worktree) {
    const hostId = worktree.hostId ?? LOCAL_EXECUTION_HOST_ID
    return {
      workspaceId,
      sourceDir: worktree.path,
      executionHostId:
        parseExecutionHostId(hostId)?.kind === 'ssh' ? hostId : (requestedHostId ?? hostId)
    }
  }

  const fallback = await runtime
    .showTerminalWorkspaceLaunchScope(workspaceId)
    .catch(() => null)
  if (fallback?.path) {
    const hostId = fallback.folderWorkspace
      ? getRepoExecutionHostId(fallback.folderWorkspace)
      : fallback.repo
        ? getRepoExecutionHostId(fallback.repo)
        : getConnectionExecutionHostId(fallback.connectionId)
    return {
      workspaceId,
      sourceDir: fallback.path,
      executionHostId:
        parseExecutionHostId(hostId)?.kind === 'ssh' ? hostId : (requestedHostId ?? hostId)
    }
  }

  throw new InvalidArgumentError(`Workspace not found for folder snapshot: ${workspaceId}`)
}

export const FOLDER_SNAPSHOT_METHODS = [
  defineMethod({
    name: 'folderSnapshot.ensureBaseline',
    permission: 'workspace',
    params: FolderSnapshotEnsureBaselineParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, FOLDER_SNAPSHOT_OWNER_REFUSAL)
      const target = await resolveFolderSnapshotTarget(
        context.runtime,
        params.workspaceId,
        params.executionHostId
      )
      return folderSnapshotService.ensureBaseline(target.workspaceId, target.sourceDir, {
        executionHostId: target.executionHostId
      })
    }
  }),
  defineMethod({
    name: 'folderSnapshot.statusDiff',
    permission: 'workspace',
    params: FolderSnapshotStatusDiffParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, FOLDER_SNAPSHOT_OWNER_REFUSAL)
      const target = await resolveFolderSnapshotTarget(
        context.runtime,
        params.workspaceId,
        params.executionHostId
      )
      return folderSnapshotService.statusDiff(target.workspaceId, target.sourceDir, {
        executionHostId: target.executionHostId,
        ...(params.relativePath ? { relativePath: params.relativePath } : {})
      })
    }
  }),
  defineMethod({
    name: 'folderSnapshot.createCheckpoint',
    permission: 'workspace',
    params: FolderSnapshotCreateCheckpointParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, FOLDER_SNAPSHOT_OWNER_REFUSAL)
      const target = await resolveFolderSnapshotTarget(
        context.runtime,
        params.workspaceId,
        params.executionHostId
      )
      return folderSnapshotService.createCheckpoint(target.workspaceId, target.sourceDir, {
        executionHostId: target.executionHostId
      })
    }
  }),
  defineMethod({
    name: 'folderSnapshot.rollback',
    permission: 'workspace',
    params: FolderSnapshotRollbackParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, FOLDER_SNAPSHOT_OWNER_REFUSAL)
      const target = await resolveFolderSnapshotTarget(
        context.runtime,
        params.workspaceId,
        params.executionHostId
      )
      const result =
        params.restorePreRollbackBackup === true
          ? await folderSnapshotService.restorePreRollbackBackup(
              target.workspaceId,
              target.sourceDir,
              { executionHostId: target.executionHostId }
            )
          : await folderSnapshotService.rollback(target.workspaceId, target.sourceDir, {
              executionHostId: target.executionHostId,
              ...(params.relativePaths !== undefined ? { relativePaths: params.relativePaths } : {})
            })
      console.info(
        `[folder-snapshot-audit] rollback workspace=${target.workspaceId} scope=${params.relativePaths ? `files(${params.relativePaths.length})` : 'all'} restorePreRollbackBackup=${params.restorePreRollbackBackup === true} restored=${result.restoredCount} removed=${result.removedCount}`
      )
      return result
    }
  }),
  defineMethod({
    name: 'folderSnapshot.discard',
    permission: 'workspace',
    params: FolderSnapshotDiscardParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, FOLDER_SNAPSHOT_OWNER_REFUSAL)
      const target = await resolveFolderSnapshotTarget(
        context.runtime,
        params.workspaceId,
        params.executionHostId
      ).catch(() => null)
      return folderSnapshotService.discard(params.workspaceId, {
        executionHostId: target?.executionHostId ?? params.executionHostId ?? LOCAL_EXECUTION_HOST_ID
      })
    }
  })
] as const
