// Localized blocked-reason formatter & check-row presentational helper for PelagoLocalBranchMergeDialog.
import { CheckCircle2, XCircle } from 'lucide-react'
import type { useTranslate } from '@/i18n/use-translate'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { getConnectionIdFromState } from '@/lib/workspace/ownership/connection-owner-resolution'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { getRuntimeGitStatus } from '@/runtime/source-control/git/runtime-git-status-client'
import { useAppStore } from '@/store/index'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { toast } from 'sonner'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type {
  LocalBranchMergeExecuteResult,
  LocalBranchMergePreviewResult
} from '../../../shared/git/local-branch-merge-types'

export type LocalMergeDialogAudience = 'engineering' | 'company'

export async function fetchLocalBranchMergePreview(
  worktreeId: string,
  fallbackMessage: string
): Promise<{ ok: true; preview: LocalBranchMergePreviewResult } | { ok: false; errorMessage: string }> {
  try {
    const envId = runtimeEnvironmentIdOrLocalUnlessTwin(useAppStore.getState(), worktreeId)
    const target = runtimeTargetForOwnerEnvironment(envId)
    const preview = await callRuntimeRpc<LocalBranchMergePreviewResult>(
      target,
      'git.previewLocalBranchMerge',
      { worktree: `id:${worktreeId}` }
    )
    return { ok: true, preview }
  } catch (err) {
    return { ok: false, errorMessage: err instanceof Error ? err.message : fallbackMessage }
  }
}

export async function runLocalBranchMergeAndCleanup({
  worktreeId,
  targetBranch,
  cleanupAfterMerge,
  resolvedHostId,
  repoId,
  fallbackMergeFailed,
  onDialogClose,
  onMergeSuccessToast,
  onCleanupSkippedToast
}: {
  worktreeId: string
  targetBranch: string
  cleanupAfterMerge: boolean
  resolvedHostId: ExecutionHostId
  repoId?: string
  fallbackMergeFailed: string
  onDialogClose: () => void
  onMergeSuccessToast: (res: LocalBranchMergeExecuteResult) => void
  onCleanupSkippedToast: () => void
}): Promise<{
  needsRefresh: boolean
  cleanedUp: boolean
  merged: boolean
  result?: LocalBranchMergeExecuteResult
}> {
  try {
    const envId = runtimeEnvironmentIdOrLocalUnlessTwin(useAppStore.getState(), worktreeId)
    const target = runtimeTargetForOwnerEnvironment(envId)
    const res = await callRuntimeRpc<LocalBranchMergeExecuteResult>(
      target,
      'git.mergeLocalBranch',
      {
        worktree: `id:${worktreeId}`,
        targetBranch,
        strategy: 'merge',
        keepTargetCheckedOut: cleanupAfterMerge
      }
    )
    if (!res.ok || !res.merged) {
      toast.error(res.error ?? fallbackMergeFailed)
      return { needsRefresh: true, cleanedUp: false, merged: false }
    }
    onMergeSuccessToast(res)
    const store = useAppStore.getState()
    onDialogClose()

    let cleanedUp = false
    if (cleanupAfterMerge) {
      const cleanupRes = await store
        .removeWorktree({ id: worktreeId, executionHostId: resolvedHostId }, false)
        .catch(() => ({ ok: false }))
      cleanedUp = cleanupRes.ok
      if (!cleanupRes.ok) {
        onCleanupSkippedToast()
      }
    }
    if (repoId) {
      await store
        .fetchWorktrees(repoId, { forceFresh: true, executionHostId: resolvedHostId })
        .catch(() => undefined)
    }
    // Look up mainWt AFTER fresh fetchWorktrees so activeWorktreeId never drops into null on cold caches.
    const freshState = useAppStore.getState()
    const mainWt = (repoId ? selectWorktreesByRepo(freshState)[repoId] : undefined)?.find(
      (w) => w.isMainWorktree
    )
    if (cleanupAfterMerge && mainWt && freshState.activeWorktreeId === null) {
      await activateWorktreeFromSidebar(mainWt.id, resolvedHostId).catch(() => undefined)
    }
    if (mainWt?.path) {
      const mainEnvId = runtimeEnvironmentIdOrLocalUnlessTwin(freshState, mainWt.id)
      const mainTarget = runtimeTargetForOwnerEnvironment(mainEnvId)
      const connectionId = getConnectionIdFromState(freshState, mainWt.id) ?? undefined
      const freshMain = await getRuntimeGitStatus({
        target: mainTarget,
        worktreeId: mainWt.id,
        worktreePath: mainWt.path,
        connectionId
      }).catch(() => null)
      if (freshMain && !freshMain.readError) {
        useAppStore.getState().setGitStatus(mainWt.id, freshMain)
      }
    }
    return { needsRefresh: false, cleanedUp, merged: true, result: res }
  } catch (err) {
    toast.error(err instanceof Error ? err.message : fallbackMergeFailed)
    return { needsRefresh: true, cleanedUp: false, merged: false }
  }
}

function formatCompanyMergeBlockedReason(
  preview: LocalBranchMergePreviewResult,
  t: ReturnType<typeof useTranslate>
): string {
  switch (preview.blockedCode) {
    case 'main_worktree':
      return t(
        'pelago.acceptCode.blockedMainWorktree',
        'These changes are already in your main project.'
      )
    case 'detached_head':
      return t(
        'pelago.acceptCode.blockedDetachedHead',
        'This copy is not on a named branch yet, so it cannot be applied automatically.'
      )
    case 'target_branch_missing':
      return t(
        'pelago.acceptCode.blockedTargetMissing',
        'Could not find the main version of this project to put these changes into.'
      )
    case 'same_branch':
      return t(
        'pelago.acceptCode.blockedSameBranch',
        'This copy is already on the main version of the project.'
      )
    case 'source_dirty':
      return t(
        'pelago.acceptCode.blockedSourceDirty',
        'This copy still has {{count}} unsaved change(s). Save them first, then use these changes.',
        { count: preview.sourceDirtyCount }
      )
    case 'target_dirty':
      return t(
        'pelago.acceptCode.blockedTargetDirty',
        'Your main project has {{count}} unsaved change(s). Handle them first, then use these changes.',
        { count: preview.targetDirtyCount }
      )
    case 'nothing_to_merge':
      return t(
        'pelago.acceptCode.blockedNothingToMerge',
        'There are no new changes to put into your project (they may already be applied).'
      )
    case 'missing_git_identity':
      return t(
        'pelago.acceptCode.blockedMissingIdentity',
        'Your name and email are not set for saving code yet. Set them up first, then try again.'
      )
    case 'merge_conflicts':
      return t(
        'pelago.acceptCode.blockedMergeConflicts',
        'Both your main project and this copy changed the same files. Go back to the chat and ask the employee who wrote the code to merge the latest changes from the main project and submit again.'
      )
    case 'unsupported_host':
      return t(
        'pelago.acceptCode.blockedUnsupportedHost',
        'Changes from a remote project cannot be applied directly here.'
      )
    case 'git_error':
    case undefined:
      return (
        preview.blockedReason ??
        t(
          'pelago.acceptCode.previewFailed',
          'Could not check whether these changes are ready to use.'
        )
      )
  }
}

export function formatLocalMergeBlockedReason(
  preview: LocalBranchMergePreviewResult,
  t: ReturnType<typeof useTranslate>,
  audience: LocalMergeDialogAudience = 'engineering'
): string | null {
  if (!preview.blockedCode && !preview.blockedReason) {
    return null
  }
  if (audience === 'company') {
    return formatCompanyMergeBlockedReason(preview, t)
  }
  switch (preview.blockedCode) {
    case 'main_worktree':
      return t('pelago.ide.localMerge.blockedMainWorktree', 'Cannot merge the main checkout into itself.')
    case 'detached_head':
      return t(
        'pelago.ide.localMerge.blockedDetachedHead',
        'Current isolated worktree is on a detached HEAD; create or switch to a branch first.'
      )
    case 'target_branch_missing':
      return t(
        'pelago.ide.localMerge.blockedTargetMissing',
        'Could not find a local base branch (e.g. main or master) in this repository.'
      )
    case 'same_branch':
      return t('pelago.ide.localMerge.blockedSameBranch', 'Worktree is already on "{{branch}}".', {
        branch: preview.targetBranch || 'main'
      })
    case 'source_dirty':
      return t(
        'pelago.ide.localMerge.blockedSourceDirty',
        'Isolated branch "{{branch}}" has {{count}} uncommitted change(s). Commit or stash them before merging.',
        { branch: preview.sourceBranch, count: preview.sourceDirtyCount }
      )
    case 'target_dirty':
      return t(
        'pelago.ide.localMerge.blockedTargetDirty',
        'Target branch checkout "{{branch}}" has {{count}} uncommitted change(s). Commit or stash them first.',
        { branch: preview.targetBranch, count: preview.targetDirtyCount }
      )
    case 'nothing_to_merge':
      return t(
        'pelago.ide.localMerge.blockedNothingToMerge',
        'Branch "{{source}}" has no new commits ahead of "{{target}}".',
        { source: preview.sourceBranch, target: preview.targetBranch }
      )
    case 'missing_git_identity':
      return t(
        'pelago.ide.localMerge.blockedMissingIdentity',
        'Git user.name / user.email is not configured. Configure your Git author identity before merging.'
      )
    case 'merge_conflicts':
      return t(
        'pelago.ide.localMerge.blockedMergeConflicts',
        'Merge conflicts detected with "{{target}}". Resolve them before merging.',
        { target: preview.targetBranch }
      )
    case 'git_error':
    case 'unsupported_host':
    case undefined:
      return (
        preview.blockedReason ??
        t('pelago.ide.localMerge.previewFailed', 'Failed to inspect merge readiness.')
      )
  }
}

export function LocalMergeCheckRow({
  ok,
  label,
  detail
}: {
  ok: boolean
  label: string
  detail: string
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-background/60 px-2.5 py-1.5">
      <span className="flex min-w-0 items-center gap-1.5 text-foreground">
        {ok ? (
          <CheckCircle2 className="size-3.5 shrink-0 text-status-success" aria-hidden />
        ) : (
          <XCircle className="size-3.5 shrink-0 text-destructive" aria-hidden />
        )}
        <span className="truncate">{label}</span>
      </span>
      <span
        className={
          ok ? 'shrink-0 text-2xs text-status-success' : 'shrink-0 text-2xs text-destructive'
        }
      >
        {detail}
      </span>
    </div>
  )
}
