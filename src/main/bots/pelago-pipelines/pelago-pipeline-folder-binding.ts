// Isolated folder-snapshot binding & code-delivery helper shared by FolderWorkspace and Repo.kind='folder'.
import { realpath, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  buildFolderSnapshotDeliverySummary,
  isInsideRealRoot
} from './pelago-pipeline-folder-diff'
import {
  createFolderRunSnapshot,
  inspectFolderSnapshotDiff,
  pelagoPipelineSnapshotsRootReal,
  readFolderSnapshotManifest
} from './pelago-pipeline-folder-snapshot'
import { isBotOwnedOrHiddenWorkspace } from './pelago-pipeline-host-wiring'
import { analyzePipelineSecurityScope } from './pelago-pipeline-security-scope'
import type {
  PelagoPipelineCodeDeliveryPayload,
  PelagoPipelineWorkspaceContext
} from './pelago-pipeline-workspace-binding'

async function isLiveDir(dirPath: string): Promise<boolean> {
  try {
    return (await stat(windowsFsPath(dirPath))).isDirectory()
  } catch {
    return false
  }
}

/** Resolves a plain non-Git folder (FolderWorkspace or Repo.kind='folder') with pre-run copy-on-write snapshot isolation. */
export async function resolvePipelineFolderBinding(args: {
  runtime: OrcaRuntimeService
  run: PelagoPipelineRun
  def: PelagoPipelineDefinition
  requestedId: string
  effectiveWorktreeId: string
  workspaceSelector: string
  folderName: string
  sourcePath: string
  folderWorkspaceId?: string
  repoId?: string | null
  repoName?: string | null
  skipShellGates?: boolean
}): Promise<PelagoPipelineWorkspaceContext | null> {
  const { runtime, run, def } = args
  if (!(await isLiveDir(args.sourcePath))) {
    return null
  }
  if (
    await isBotOwnedOrHiddenWorkspace(runtime, {
      ...(args.folderWorkspaceId ? { folderWorkspaceId: args.folderWorkspaceId } : {}),
      folderPath: args.sourcePath
    })
  ) {
    throw new Error('Pipeline workspace cannot target a protected bot home directory.')
  }

  // Reuse an already-provisioned folder snapshot across pause/resume; fail closed if tampered or missing.
  const persistedSnap = run.cursor.folderSnapshot ?? null
  if (persistedSnap) {
    const snapRootReal = await pelagoPipelineSnapshotsRootReal()
    const sandboxReal = await realpath(windowsFsPath(persistedSnap.sandboxDir)).catch(() => '')
    if (
      !sandboxReal ||
      !isInsideRealRoot(snapRootReal, resolve(sandboxReal)) ||
      !(await isLiveDir(sandboxReal))
    ) {
      throw new Error(
        `Previously provisioned folder snapshot sandbox for run "${run.runId}" is missing or invalid and cannot be resumed safely.`
      )
    }
    if (persistedSnap.status === 'discarded') {
      throw new Error(
        `Folder snapshot sandbox for run "${run.runId}" was discarded and cannot be resumed.`
      )
    }
    const manifest = await readFolderSnapshotManifest(persistedSnap)
    return {
      worktreeId: args.requestedId,
      effectiveWorktreeId: args.effectiveWorktreeId,
      workspaceSelector: args.workspaceSelector,
      name: args.folderName || basename(args.sourcePath),
      path: manifest.sandboxDir,
      sourcePath: manifest.sourceDir,
      branch: 'folder-snapshot',
      baseRef: 'baseline-snapshot',
      baseCommit: null,
      repoId: args.repoId ?? null,
      repoName: args.repoName ?? null,
      isGitWorktree: false,
      isMainWorktree: false,
      isIsolatedBranch: true,
      isFolderSnapshot: true,
      folderSnapshot: {
        ...persistedSnap,
        sourceDir: manifest.sourceDir,
        sandboxDir: manifest.sandboxDir,
        status: manifest.status
      }
    }
  }

  const allDefs = await runtime.pelagoPipelines.listDefinitions(false).catch(() => [def])
  const scope = analyzePipelineSecurityScope(allDefs, def.rootNode, def.pipelineId)
  if (run.dryRunSinks && !args.skipShellGates && scope.hasShell) {
    throw new Error('Dry-run evaluation with active shell gates cannot run directly on a live folder workspace.')
  }

  const needsIsolatedSandbox =
    !run.dryRunSinks &&
    (scope.hasToolCapableAgentStep ||
      scope.hasWriteFile ||
      scope.hasShell ||
      scope.unresolvedChildIds.length > 0)

  if (needsIsolatedSandbox) {
    const snapshot = await createFolderRunSnapshot({
      runId: run.runId,
      sourceDir: args.sourcePath
    })
    return {
      worktreeId: args.requestedId,
      effectiveWorktreeId: args.effectiveWorktreeId,
      workspaceSelector: args.workspaceSelector,
      name: args.folderName || basename(args.sourcePath),
      path: snapshot.sandboxDir,
      sourcePath: snapshot.sourceDir,
      branch: 'folder-snapshot',
      baseRef: 'baseline-snapshot',
      baseCommit: null,
      repoId: args.repoId ?? null,
      repoName: args.repoName ?? null,
      isGitWorktree: false,
      isMainWorktree: false,
      isIsolatedBranch: true,
      isFolderSnapshot: true,
      folderSnapshot: snapshot
    }
  }

  return {
    worktreeId: args.requestedId,
    effectiveWorktreeId: args.effectiveWorktreeId,
    workspaceSelector: args.workspaceSelector,
    name: args.folderName || basename(args.sourcePath),
    path: args.sourcePath,
    sourcePath: args.sourcePath,
    branch: null,
    baseRef: null,
    baseCommit: null,
    repoId: args.repoId ?? null,
    repoName: args.repoName ?? null,
    isGitWorktree: false,
    isMainWorktree: false,
    isIsolatedBranch: false,
    isFolderSnapshot: false,
    folderSnapshot: null
  }
}

export async function collectFolderSnapshotCodeDelivery(args: {
  workspace: PelagoPipelineWorkspaceContext
  vaultSecrets: readonly string[]
}): Promise<PelagoPipelineCodeDeliveryPayload | null> {
  if (!args.workspace.isFolderSnapshot || !args.workspace.folderSnapshot) {
    return null
  }
  const { diff } = await inspectFolderSnapshotDiff({
    snapshot: args.workspace.folderSnapshot,
    vaultSecrets: args.vaultSecrets
  })
  return buildFolderSnapshotDeliverySummary({
    worktreeId: args.workspace.effectiveWorktreeId,
    sandboxDir: args.workspace.path,
    folderName: args.workspace.name,
    diff
  })
}
