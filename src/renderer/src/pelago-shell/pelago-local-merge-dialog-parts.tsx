// Localized blocked-reason formatter & check-row presentational helper for PelagoLocalBranchMergeDialog.
import { CheckCircle2, XCircle } from 'lucide-react'
import type { useTranslate } from '@/i18n/use-translate'
import type { LocalBranchMergePreviewResult } from '../../../shared/git/local-branch-merge-types'

export function formatLocalMergeBlockedReason(
  preview: LocalBranchMergePreviewResult,
  t: ReturnType<typeof useTranslate>
): string | null {
  if (!preview.blockedCode && !preview.blockedReason) {
    return null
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
    default:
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
