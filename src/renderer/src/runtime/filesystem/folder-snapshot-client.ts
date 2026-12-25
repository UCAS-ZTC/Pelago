import type { GitDiffResult } from '../../../../shared/git/diff/git-diff-compare-types'
import {
  getConnectionExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId,
  parseExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  FolderSnapshotDiscardResult,
  FolderSnapshotRollbackResult,
  FolderSnapshotStatusDiffResult,
  FolderSnapshotSummary
} from '../../../../shared/rpc-contract/filesystem/folder-snapshot-params'
import { callRuntimeRpc } from '../rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '../rpc/calls/runtime-rpc-result'
import { ipcOrRuntimeTargetForHostId } from '../rpc/targets/runtime-client-target'

export type FolderSnapshotTargetArgs = {
  workspaceId: string
  sourceDir?: string
  executionHostId?: string | null
  runtimeEnvironmentId?: string | null
  connectionId?: string | null
}

function resolveSnapshotRpcRoute(args: FolderSnapshotTargetArgs): {
  target: RuntimeClientTarget
  executionHostId: string
  isUnservedSsh: boolean
} {
  const envId = args.runtimeEnvironmentId?.trim()
  if (envId) {
    const executionHostId = args.executionHostId?.trim() || `runtime:${encodeURIComponent(envId)}`
    return {
      target: { kind: 'environment', environmentId: envId },
      executionHostId,
      isUnservedSsh: false
    }
  }
  const hostId =
    args.executionHostId?.trim() ||
    (args.connectionId ? getConnectionExecutionHostId(args.connectionId) : LOCAL_EXECUTION_HOST_ID)
  const parsed = parseExecutionHostId(hostId)
  if (parsed?.kind === 'ssh') {
    return {
      target: { kind: 'local' },
      executionHostId: hostId,
      isUnservedSsh: true
    }
  }
  return {
    target: ipcOrRuntimeTargetForHostId(normalizeExecutionHostId(hostId)) ?? { kind: 'local' },
    executionHostId: hostId,
    isUnservedSsh: false
  }
}

function buildRemoteUnavailableSummary(
  args: FolderSnapshotTargetArgs,
  executionHostId: string,
  message: string
): FolderSnapshotSummary {
  return {
    workspaceKey: `${executionHostId}:${args.workspaceId}`,
    executionHostId,
    workspaceId: args.workspaceId,
    sourceDir: args.sourceDir ?? '',
    hasBaseline: false,
    hasPreRollbackBackup: false,
    createdAt: null,
    updatedAt: null,
    fileCount: 0,
    totalBytes: 0,
    skippedSymlinks: 0,
    available: false,
    unavailableReason: 'remote_unserved',
    unavailableMessage: message
  }
}

export async function ensureFolderSnapshotBaseline(
  args: FolderSnapshotTargetArgs
): Promise<FolderSnapshotSummary> {
  const route = resolveSnapshotRpcRoute(args)
  if (route.isUnservedSsh) {
    return buildRemoteUnavailableSummary(
      args,
      route.executionHostId,
      'Non-Git folder snapshots require a local folder or Pelago runtime service.'
    )
  }
  try {
    return await callRuntimeRpc<FolderSnapshotSummary>(
      route.target,
      'folderSnapshot.ensureBaseline',
      {
        workspaceId: args.workspaceId,
        ...(args.sourceDir ? { sourceDir: args.sourceDir } : {}),
        executionHostId: route.executionHostId
      },
      { timeoutMs: 20_000 }
    )
  } catch (error) {
    if (error instanceof RuntimeRpcCallError && route.target.kind === 'environment') {
      return buildRemoteUnavailableSummary(args, route.executionHostId, error.message)
    }
    throw error
  }
}

export async function getFolderSnapshotStatusDiff(
  args: FolderSnapshotTargetArgs & { relativePath?: string }
): Promise<FolderSnapshotStatusDiffResult> {
  const route = resolveSnapshotRpcRoute(args)
  if (route.isUnservedSsh) {
    return {
      summary: buildRemoteUnavailableSummary(
        args,
        route.executionHostId,
        'Non-Git folder snapshots require a local folder or Pelago runtime service.'
      ),
      changedFileCount: 0,
      addedCount: 0,
      modifiedCount: 0,
      deletedCount: 0,
      addedLines: 0,
      removedLines: 0,
      changes: []
    }
  }
  try {
    return await callRuntimeRpc<FolderSnapshotStatusDiffResult>(
      route.target,
      'folderSnapshot.statusDiff',
      {
        workspaceId: args.workspaceId,
        ...(args.sourceDir ? { sourceDir: args.sourceDir } : {}),
        ...(args.relativePath ? { relativePath: args.relativePath } : {}),
        executionHostId: route.executionHostId
      },
      { timeoutMs: 20_000 }
    )
  } catch (error) {
    if (error instanceof RuntimeRpcCallError && route.target.kind === 'environment') {
      return {
        summary: buildRemoteUnavailableSummary(args, route.executionHostId, error.message),
        changedFileCount: 0,
        addedCount: 0,
        modifiedCount: 0,
        deletedCount: 0,
        addedLines: 0,
        removedLines: 0,
        changes: []
      }
    }
    throw error
  }
}

export async function getFolderSnapshotFileDiff(
  args: FolderSnapshotTargetArgs & { relativePath: string }
): Promise<GitDiffResult> {
  const normalizedPath = args.relativePath.replaceAll('\\', '/').replace(/^\/+/, '')
  const result = await getFolderSnapshotStatusDiff({ ...args, relativePath: normalizedPath })
  if (!result.summary.available) {
    throw new Error(result.summary.unavailableMessage ?? 'Folder snapshot diff is unavailable.')
  }
  const entry = result.changes.find((c) => c.path === normalizedPath) ?? result.changes[0]
  if (!entry) {
    return {
      kind: 'text',
      originalContent: '',
      modifiedContent: '',
      originalIsBinary: false,
      modifiedIsBinary: false
    }
  }
  if (entry.sensitive) {
    const masked = '[diff masked for sensitive file]'
    return {
      kind: 'text',
      originalContent: masked,
      modifiedContent: masked,
      originalIsBinary: false,
      modifiedIsBinary: false
    }
  }
  if (entry.isBinary) {
    return entry.originalIsBinary === true
      ? {
          kind: 'binary',
          originalContent: '',
          modifiedContent: '',
          originalIsBinary: true,
          modifiedIsBinary: Boolean(entry.modifiedIsBinary)
        }
      : {
          kind: 'binary',
          originalContent: '',
          modifiedContent: '',
          originalIsBinary: Boolean(entry.originalIsBinary),
          modifiedIsBinary: true
        }
  }
  return {
    kind: 'text',
    originalContent: entry.originalContent ?? '',
    modifiedContent: entry.modifiedContent ?? '',
    originalIsBinary: false,
    modifiedIsBinary: false
  }
}

export async function createFolderSnapshotCheckpoint(
  args: FolderSnapshotTargetArgs
): Promise<FolderSnapshotSummary> {
  const route = resolveSnapshotRpcRoute(args)
  return callRuntimeRpc<FolderSnapshotSummary>(
    route.target,
    'folderSnapshot.createCheckpoint',
    {
      workspaceId: args.workspaceId,
      ...(args.sourceDir ? { sourceDir: args.sourceDir } : {}),
      executionHostId: route.executionHostId
    },
    { timeoutMs: 20_000 }
  )
}

export async function rollbackFolderSnapshot(
  args: FolderSnapshotTargetArgs & {
    restorePreRollbackBackup?: boolean
    relativePaths?: readonly string[]
  }
): Promise<FolderSnapshotRollbackResult> {
  const route = resolveSnapshotRpcRoute(args)
  return callRuntimeRpc<FolderSnapshotRollbackResult>(
    route.target,
    'folderSnapshot.rollback',
    {
      workspaceId: args.workspaceId,
      ...(args.sourceDir ? { sourceDir: args.sourceDir } : {}),
      executionHostId: route.executionHostId,
      ...(args.restorePreRollbackBackup ? { restorePreRollbackBackup: true } : {}),
      ...(args.relativePaths && args.relativePaths.length > 0
        ? { relativePaths: [...args.relativePaths] }
        : {})
    },
    { timeoutMs: 25_000 }
  )
}

export async function discardFolderSnapshot(
  args: FolderSnapshotTargetArgs
): Promise<FolderSnapshotDiscardResult> {
  const route = resolveSnapshotRpcRoute(args)
  return callRuntimeRpc<FolderSnapshotDiscardResult>(
    route.target,
    'folderSnapshot.discard',
    {
      workspaceId: args.workspaceId,
      executionHostId: route.executionHostId
    },
    { timeoutMs: 15_000 }
  )
}
