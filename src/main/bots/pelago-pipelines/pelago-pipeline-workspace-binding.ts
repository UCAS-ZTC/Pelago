// Workspace resolution, fail-closed run-scoped isolated git branch provisioning, and code diff collection for SOP Pipelines.
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../shared/repository/repo-kind'
import { folderWorkspaceKey, parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineFolderSnapshotMeta,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { runGitSafe } from '../pelago-org/pelago-code-delivery-git'
import { resolvePipelineFolderBinding } from './pelago-pipeline-folder-binding'
import { isBotOwnedOrHiddenWorkspace } from './pelago-pipeline-host-wiring'
import { analyzePipelineSecurityScope } from './pelago-pipeline-security-scope'
import { isUntrustedEventPipelineRun } from './pelago-pipeline-signals'

export {
  collectPipelineStepCodeDelivery,
  type PelagoPipelineCodeDeliveryPayload
} from './pelago-pipeline-code-delivery'

export type PelagoPipelineWorkspaceContext = {
  worktreeId: string
  effectiveWorktreeId: string
  workspaceSelector: string
  name: string
  path: string
  branch: string | null
  baseRef: string | null
  baseCommit: string | null
  repoId: string | null
  repoName: string | null
  isGitWorktree: boolean
  isMainWorktree: boolean
  /** True ONLY when this worktree is a run-scoped isolated branch OR non-Git folder snapshot sandbox. */
  isIsolatedBranch: boolean
  /** True when backed by a pre-run non-Git folder copy-on-write snapshot sandbox. */
  isFolderSnapshot?: boolean
  /** Original live folder path when `isFolderSnapshot` is true. */
  sourcePath?: string | null
  folderSnapshot?: PelagoPipelineFolderSnapshotMeta | null
}

export function buildPipelineWorkspaceEvalObject(
  ws: PelagoPipelineWorkspaceContext | null | undefined
): Record<string, unknown> {
  if (!ws) {
    return {}
  }
  return {
    worktreeId: ws.effectiveWorktreeId,
    requestedWorktreeId: ws.worktreeId,
    name: ws.name,
    path: ws.path,
    branch: ws.branch ?? '',
    repoId: ws.repoId ?? '',
    repoName: ws.repoName ?? '',
    isGitWorktree: ws.isGitWorktree,
    isIsolatedBranch: ws.isIsolatedBranch,
    isFolderSnapshot: ws.isFolderSnapshot === true,
    sourcePath: ws.sourcePath ?? ''
  }
}

async function isLiveDirectory(dirPath: string): Promise<boolean> {
  try {
    return (await stat(windowsFsPath(dirPath))).isDirectory()
  } catch {
    return false
  }
}

/** Resolves the active local project workspace for a trusted owner pipeline run, failing closed on protected or unavailable main-worktree isolation. */
export async function resolvePipelineRunWorkspaceContext(
  runtime: OrcaRuntimeService,
  run: PelagoPipelineRun,
  def: PelagoPipelineDefinition,
  options?: { skipShellGates?: boolean }
): Promise<PelagoPipelineWorkspaceContext | null> {
  if (
    !run.worktreeId?.trim() ||
    run.provenance !== 'owner' ||
    !run.actsForOwner ||
    run.triggerKind === 'a2a' ||
    isUntrustedEventPipelineRun(run)
  ) {
    return null
  }
  const requestedId = run.worktreeId.trim()
  const parsed = parseWorkspaceKey(requestedId)
  if (parsed?.type === 'folder') {
    const folder = (runtime.listFolderWorkspaces?.() ?? []).find(
      (entry) => entry.id === parsed.folderWorkspaceId
    )
    if (
      !folder ||
      folder.isArchived ||
      folder.orcadRetained ||
      folder.connectionId ||
      !folder.folderPath?.trim()
    ) {
      return null
    }
    const effectiveId = folderWorkspaceKey(folder.id)
    return resolvePipelineFolderBinding({
      runtime,
      run,
      def,
      requestedId,
      effectiveWorktreeId: effectiveId,
      workspaceSelector: `id:${effectiveId}`,
      folderName: folder.name?.trim() || basename(folder.folderPath),
      sourcePath: folder.folderPath,
      folderWorkspaceId: folder.id,
      skipShellGates: options?.skipShellGates
    })
  }

  const targetId = parsed?.type === 'worktree' ? parsed.worktreeId : requestedId
  const { worktrees } = await runtime
    .listManagedWorktrees(undefined, Number.MAX_SAFE_INTEGER)
    .catch(() => ({ worktrees: [] }))
  const repos = runtime.requireStore?.().getRepos?.() ?? []
  const repoNameById = new Map(repos.map((r) => [r.id, r.displayName || basename(r.path)]))

  // Reuse previously provisioned isolated branch across pause/resume; fail closed if missing/archived!
  const persistedIsoId = run.cursor.isolatedWorktreeId?.trim() || null
  if (persistedIsoId) {
    const resumedIso = worktrees.find((wt) => wt.id === persistedIsoId)
    if (
      !resumedIso ||
      resumedIso.isArchived ||
      resumedIso.isMainWorktree ||
      (resumedIso.hostId && resumedIso.hostId !== LOCAL_EXECUTION_HOST_ID) ||
      !resumedIso.path ||
      !(await isLiveDirectory(resumedIso.path))
    ) {
      throw new Error(
        `Previously provisioned isolated pipeline worktree "${persistedIsoId}" is missing or archived and cannot be resumed safely.`
      )
    }
    if (await isBotOwnedOrHiddenWorkspace(runtime, { folderPath: resumedIso.path })) {
      throw new Error('Pipeline isolated worktree resolves inside a protected bot home directory.')
    }
    return {
      worktreeId: requestedId, effectiveWorktreeId: resumedIso.id, workspaceSelector: `id:${resumedIso.id}`,
      name: resumedIso.displayName?.trim() || basename(resumedIso.path), path: resumedIso.path,
      branch: resumedIso.branch ?? null, baseRef: null,
      baseCommit: run.cursor.isolatedWorktreeBaseCommit ?? null,
      repoId: resumedIso.repoId ?? null,
      repoName: resumedIso.repoId ? (repoNameById.get(resumedIso.repoId) ?? null) : null,
      isGitWorktree: true, isMainWorktree: false, isIsolatedBranch: true
    }
  }

  const hit = worktrees.find((wt) => wt.id === targetId || wt.id === requestedId)
  if (
    !hit?.path ||
    hit.isArchived ||
    (hit.hostId && hit.hostId !== LOCAL_EXECUTION_HOST_ID)
  ) {
    return null
  }
  // Fix Repo.kind === 'folder' regression: plain folders projected as synthetic worktrees MUST use snapshot isolation!
  const matchedRepo = hit.repoId ? repos.find((r) => r.id === hit.repoId) : undefined
  if (matchedRepo && isFolderRepo(matchedRepo)) {
    return resolvePipelineFolderBinding({
      runtime,
      run,
      def,
      requestedId,
      effectiveWorktreeId: hit.id,
      workspaceSelector: `id:${hit.id}`,
      folderName: hit.displayName?.trim() || matchedRepo.displayName || basename(hit.path),
      sourcePath: hit.path,
      repoId: matchedRepo.id,
      repoName: repoNameById.get(matchedRepo.id) ?? null,
      skipShellGates: options?.skipShellGates
    })
  }
  if (!(await isLiveDirectory(hit.path))) {
    return null
  }
  if (await isBotOwnedOrHiddenWorkspace(runtime, { folderPath: hit.path })) {
    throw new Error('Pipeline workspace cannot target a protected bot home directory.')
  }

  const allDefs = await runtime.pelagoPipelines.listDefinitions(false).catch(() => [def])
  const scope = analyzePipelineSecurityScope(allDefs, def.rootNode, def.pipelineId)
  if (run.dryRunSinks && !options?.skipShellGates && hit.isMainWorktree && scope.hasShell) {
    throw new Error('Dry-run evaluation with active shell gates cannot run directly on the main worktree.')
  }
  const needsIsolatedBranch =
    hit.isMainWorktree &&
    !run.dryRunSinks &&
    (scope.hasToolCapableAgentStep || scope.hasWriteFile || scope.hasShell || scope.unresolvedChildIds.length > 0)

  if (needsIsolatedBranch) {
    if (!hit.repoId || typeof runtime.createManagedWorktree !== 'function') {
      throw new Error(
        'Cannot run a mutating/shell pipeline directly on the main worktree because isolated Git worktree creation is unavailable.'
      )
    }
    const shortRun = run.runId.replace(/[^a-z0-9]/gi, '').slice(-8) || 'run'
    const created = await runtime.createManagedWorktree({
      repoSelector: hit.repoId, name: `pipe-${shortRun}`,
      displayName: `${def.name.slice(0, 40)} · ${shortRun}`,
      baseBranch: hit.branch || undefined, runHooks: false, activate: false,
      setupDecision: 'skip', allowLocalBaseFallback: true
    })
    const iso = created.worktree
    const baseCommit = (await runGitSafe(iso.path, ['rev-parse', 'HEAD']))?.trim() || null
    return {
      worktreeId: requestedId, effectiveWorktreeId: iso.id, workspaceSelector: `id:${iso.id}`,
      name: iso.displayName?.trim() || basename(iso.path), path: iso.path,
      branch: iso.branch ?? null, baseRef: hit.branch ?? null, baseCommit,
      repoId: iso.repoId ?? hit.repoId,
      repoName: repoNameById.get(iso.repoId ?? hit.repoId) ?? null,
      isGitWorktree: true, isMainWorktree: false, isIsolatedBranch: true
    }
  }

  return {
    worktreeId: requestedId, effectiveWorktreeId: hit.id, workspaceSelector: `id:${hit.id}`,
    name: hit.displayName?.trim() || basename(hit.path), path: hit.path,
    branch: hit.branch ?? null, baseRef: null, baseCommit: null,
    repoId: hit.repoId ?? null,
    repoName: hit.repoId ? (repoNameById.get(hit.repoId) ?? null) : null,
    isGitWorktree: true, isMainWorktree: Boolean(hit.isMainWorktree), isIsolatedBranch: false
  }
}
