// Zero-shell, conflict-prechecked, atomic-abort local isolated branch merge service for Engineering Mode.
import { resolve } from 'node:path'
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import type {
  LocalBranchMergeBlockedCode,
  LocalBranchMergeExecuteResult,
  LocalBranchMergePreviewResult,
  LocalBranchMergeStrategy
} from '../../../shared/git/local-branch-merge-types'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { runWithGitReadCacheInvalidation } from '../source-control/git-read-cache-invalidation'
import {
  computeBranchDiffStats,
  countDirtyEntries,
  detectNonMutatingMergeConflicts,
  hasGitCommitterIdentity,
  inspectDirtyEntries,
  listPorcelainWorktrees,
  localBranchExists,
  resolveLocalTargetBranch,
  runGitRaw
} from './local-branch-merge-helpers'

const repoMergeLocks = new Map<string, Promise<void>>()

function normalizedRepoLockKey(repoPath: string): string {
  const canonical = resolve(windowsFsPath(repoPath))
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical
}

function basePreviewFail(
  input: { worktreeId: string; repoPath: string; targetBranch?: string | null },
  blockedCode: LocalBranchMergeBlockedCode,
  blockedReason: string,
  partial?: Partial<LocalBranchMergePreviewResult>
): LocalBranchMergePreviewResult {
  return {
    ok: true,
    worktreeId: input.worktreeId,
    repoPath: input.repoPath,
    sourceBranch: '',
    targetBranch: input.targetBranch?.trim() ?? '',
    targetCheckoutPath: null,
    sourceClean: true,
    sourceDirtyCount: 0,
    targetClean: true,
    targetDirtyCount: 0,
    aheadCount: 0,
    behindCount: 0,
    changedFileCount: 0,
    addedLines: 0,
    removedLines: 0,
    files: [],
    hasConflicts: false,
    conflictFiles: [],
    canMerge: false,
    blockedCode,
    blockedReason,
    ...partial
  }
}

export async function previewLocalBranchMerge(input: {
  worktreeId: string
  worktreePath: string
  repoPath: string
  isMainWorktree: boolean
  worktreeBaseRef?: string | null
  repoBaseRef?: string | null
  targetBranch?: string | null
}): Promise<LocalBranchMergePreviewResult> {
  if (input.isMainWorktree) {
    return basePreviewFail(input, 'main_worktree', 'Cannot merge the main checkout into itself.')
  }

  const headRes = await runGitRaw(input.worktreePath, ['symbolic-ref', '--short', 'HEAD'])
  const sourceBranch = headRes.ok ? headRes.stdout.trim() : ''
  if (!sourceBranch || !(await localBranchExists(input.repoPath, sourceBranch))) {
    return basePreviewFail(
      input,
      'detached_head',
      'Current isolated worktree is on a detached HEAD; create or switch to a branch first.'
    )
  }

  const targetBranch = await resolveLocalTargetBranch({
    repoPath: input.repoPath,
    requestedTarget: input.targetBranch,
    worktreeBaseRef: input.worktreeBaseRef,
    repoBaseRef: input.repoBaseRef
  })
  if (!targetBranch) {
    return basePreviewFail(
      input,
      'target_branch_missing',
      'Could not find a local base branch (e.g. main or master) in this repository.',
      { sourceBranch }
    )
  }
  if (sourceBranch === targetBranch) {
    return basePreviewFail(input, 'same_branch', `Worktree is already on "${targetBranch}".`, {
      sourceBranch,
      targetBranch
    })
  }

  const worktrees = await listPorcelainWorktrees(input.repoPath)
  const targetWt = worktrees.find((w) => !w.bare && !w.prunable && w.branch === targetBranch)
  const mainCheckout = worktrees.find((w) => !w.bare && !w.prunable)
  const targetCheckoutPath = targetWt?.path ?? mainCheckout?.path ?? null
  if (!targetCheckoutPath) {
    return basePreviewFail(input, 'git_error', 'Repository has no active non-bare checkout available for local merge.', { sourceBranch, targetBranch })
  }

  const [sourceDirtyCount, targetDirty, stats, hasIdentity] = await Promise.all([
    countDirtyEntries(input.worktreePath),
    inspectDirtyEntries(targetCheckoutPath),
    computeBranchDiffStats(input.repoPath, targetBranch, sourceBranch),
    hasGitCommitterIdentity(input.repoPath)
  ])
  const { count: targetDirtyCount, files: targetDirtyFiles } = targetDirty
  const sourceClean = sourceDirtyCount === 0
  const targetClean = targetDirtyCount === 0

  const conflictCheck =
    stats.aheadCount > 0 && sourceDirtyCount >= 0 && targetDirtyCount >= 0
      ? await detectNonMutatingMergeConflicts(input.repoPath, targetBranch, sourceBranch)
      : { hasConflicts: false, conflictFiles: [] }

  let blockedCode: LocalBranchMergeBlockedCode | undefined
  let blockedReason: string | undefined
  if (sourceDirtyCount < 0) {
    blockedCode = 'git_error'
    blockedReason = `Could not inspect git status for isolated branch "${sourceBranch}".`
  } else if (targetDirtyCount < 0) {
    blockedCode = 'git_error'
    blockedReason = `Could not inspect git status for target checkout "${targetBranch}".`
  } else if (!targetClean) {
    blockedCode = 'target_dirty'
    blockedReason = `Target branch checkout "${targetBranch}" has ${targetDirtyCount} uncommitted change(s). Commit or stash them first.`
  } else if (!hasIdentity) {
    blockedCode = 'missing_git_identity'
    blockedReason =
      'Git user.name / user.email is not configured. Configure your Git author identity before merging.'
  } else if (conflictCheck.gitError) {
    blockedCode = 'git_error'
    blockedReason = conflictCheck.gitError
  } else if (conflictCheck.hasConflicts) {
    blockedCode = 'merge_conflicts'
    blockedReason = `Merge conflicts detected with "${targetBranch}"${conflictCheck.conflictFiles.length > 0 ? ` (${conflictCheck.conflictFiles.slice(0, 5).join(', ')})` : ''}.`
  } else if (!sourceClean) {
    blockedCode = 'source_dirty'
    blockedReason = `Isolated branch "${sourceBranch}" has ${sourceDirtyCount} uncommitted change(s). Commit or stash them before merging.`
  } else if (stats.aheadCount === 0) {
    blockedCode = 'nothing_to_merge'
    blockedReason = `Branch "${sourceBranch}" has no new commits ahead of "${targetBranch}".`
  }

  return {
    ok: true,
    worktreeId: input.worktreeId,
    repoPath: input.repoPath,
    sourceBranch,
    targetBranch,
    targetCheckoutPath,
    sourceClean,
    sourceDirtyCount: Math.max(0, sourceDirtyCount),
    targetClean,
    targetDirtyCount: Math.max(0, targetDirtyCount),
    ...(targetDirtyFiles.length > 0 ? { targetDirtyFiles } : {}),
    hasIdentity,
    aheadCount: stats.aheadCount,
    behindCount: stats.behindCount,
    changedFileCount: stats.changedFileCount,
    addedLines: stats.addedLines,
    removedLines: stats.removedLines,
    files: stats.files,
    hasConflicts: conflictCheck.hasConflicts,
    conflictFiles: conflictCheck.conflictFiles,
    canMerge: !blockedCode,
    ...(blockedCode ? { blockedCode, blockedReason } : {})
  }
}

export async function executeLocalBranchMerge(input: {
  worktreeId: string
  worktreePath: string
  repoPath: string
  isMainWorktree: boolean
  worktreeBaseRef?: string | null
  repoBaseRef?: string | null
  targetBranch?: string | null
  strategy?: LocalBranchMergeStrategy
  commitMessage?: string | null
  keepTargetCheckedOut?: boolean
}): Promise<LocalBranchMergeExecuteResult> {
  const lockKey = normalizedRepoLockKey(input.repoPath)
  return runKeyedSerializedOperation(repoMergeLocks, lockKey, () =>
    runWithGitReadCacheInvalidation(async () => {
      const preview = await previewLocalBranchMerge(input)
      const failResult = (
        blockedCode: LocalBranchMergeBlockedCode,
        error: string,
        extra?: Partial<LocalBranchMergeExecuteResult>
      ): LocalBranchMergeExecuteResult => ({
        ok: false,
        merged: false,
        aborted: false,
        sourceBranch: preview.sourceBranch,
        targetBranch: preview.targetBranch,
        targetCheckoutPath: preview.targetCheckoutPath,
        aheadCount: preview.aheadCount,
        hasConflicts: false,
        conflictFiles: [],
        blockedCode,
        error,
        ...extra
      })
      if (!preview.canMerge || !preview.targetCheckoutPath) {
        return failResult(
          preview.blockedCode ?? 'git_error',
          preview.blockedReason ?? 'Cannot merge this branch right now.',
          { hasConflicts: preview.hasConflicts, conflictFiles: preview.conflictFiles }
        )
      }

      const checkoutPath = preview.targetCheckoutPath
      const [prevBranchRes, prevShaRes] = await Promise.all([
        runGitRaw(checkoutPath, ['symbolic-ref', '--short', 'HEAD']),
        runGitRaw(checkoutPath, ['rev-parse', 'HEAD'])
      ])
      const previousBranch = prevBranchRes.ok ? prevBranchRes.stdout.trim() : ''
      const previousHeadSha = prevShaRes.ok ? prevShaRes.stdout.trim() : ''
      let switchedCheckout = false
      let mergeSucceeded = false

      const restoreCheckoutIfSwitched = async () => {
        if (!switchedCheckout || (mergeSucceeded && input.keepTargetCheckedOut === true)) {
          return
        }
        if (previousBranch) {
          await runGitRaw(checkoutPath, ['checkout', previousBranch, '--'])
        } else if (previousHeadSha) {
          await runGitRaw(checkoutPath, ['checkout', '--detach', previousHeadSha])
        }
      }

      try {
        if (previousBranch !== preview.targetBranch) {
          const checkoutRes = await runGitRaw(checkoutPath, ['checkout', preview.targetBranch, '--'])
          if (!checkoutRes.ok) {
            return failResult(
              'git_error',
              checkoutRes.stderr.trim() || `Could not check out target branch "${preview.targetBranch}".`
            )
          }
          switchedCheckout = true
        }

        const strategy: LocalBranchMergeStrategy = input.strategy === 'squash' ? 'squash' : 'merge'
        const commitMsg =
          input.commitMessage?.trim() ||
          `Merge branch '${preview.sourceBranch}' into ${preview.targetBranch}`
        const sourceFullRef = `refs/heads/${preview.sourceBranch}`
        const mergeArgs =
          strategy === 'squash'
            ? ['-c', 'merge.ff=true', 'merge', '--squash', '--', sourceFullRef]
            : ['merge', '--no-ff', '--no-gpg-sign', '-m', commitMsg, '--', sourceFullRef]

        const mergeRes = await runGitRaw(checkoutPath, mergeArgs)
        if (!mergeRes.ok) {
          if (!(await runGitRaw(checkoutPath, ['merge', '--abort'])).ok) {
            await runGitRaw(checkoutPath, ['reset', '--merge'])
          }
          const isConflict = /CONFLICT/i.test(`${mergeRes.stdout}\n${mergeRes.stderr}`)
          return failResult(
            isConflict ? 'merge_conflicts' : 'git_error',
            mergeRes.stderr.trim() ||
              mergeRes.stdout.trim() ||
              'Merge aborted safely without modifying the target branch.',
            { aborted: true, hasConflicts: isConflict }
          )
        }

        if (strategy === 'squash') {
          const commitRes = await runGitRaw(checkoutPath, ['commit', '--no-gpg-sign', '-m', commitMsg])
          if (!commitRes.ok) {
            await runGitRaw(checkoutPath, ['reset', '--merge'])
            return failResult(
              'git_error',
              commitRes.stderr.trim() || 'Squash commit failed; target branch was restored.',
              { aborted: true }
            )
          }
        }

        mergeSucceeded = true
        const mergedHead = await runGitRaw(checkoutPath, ['rev-parse', 'HEAD'])
        return {
          ok: true,
          merged: true,
          aborted: false,
          sourceBranch: preview.sourceBranch,
          targetBranch: preview.targetBranch,
          targetCheckoutPath: checkoutPath,
          mergedCommitSha: mergedHead.ok ? mergedHead.stdout.trim() : undefined,
          aheadCount: preview.aheadCount,
          hasConflicts: false,
          conflictFiles: []
        }
      } finally {
        await restoreCheckoutIfSwitched()
      }
    })
  )
}
