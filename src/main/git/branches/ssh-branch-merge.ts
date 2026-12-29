// Safe POSIX-quoted remote SSH isolated branch merge preview & execution using execCommand.
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import type {
  LocalBranchMergeBlockedCode,
  LocalBranchMergeExecuteResult,
  LocalBranchMergePreviewResult,
  LocalBranchMergeStrategy
} from '../../../shared/git/local-branch-merge-types'
import {
  isValidLocalBranchName,
  parsePorcelainDirtyEntries,
  type GitRawResult
} from './local-branch-merge-helpers'
import {
  baseSshPreviewFail,
  parseSshConflictFiles,
  parseSshDiffNumstat,
  parseSshPorcelainWorktrees,
  requireSshMergeConnection,
  runSshGitRaw,
  stripSshOriginRef
} from './ssh-branch-merge-helpers'

const sshRepoMergeLocks = new Map<string, Promise<void>>()

const countPorcelainLines = (res: GitRawResult): number =>
  res.ok ? res.stdout.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean).length : -1

export async function previewSshBranchMerge(input: {
  targetId: string
  worktreeId: string
  worktreePath: string
  repoPath: string
  isMainWorktree: boolean
  worktreeBaseRef?: string | null
  repoBaseRef?: string | null
  targetBranch?: string | null
}): Promise<LocalBranchMergePreviewResult> {
  if (input.isMainWorktree) {
    return baseSshPreviewFail(input, 'main_worktree', 'Cannot merge the main checkout into itself.')
  }
  const conn = await requireSshMergeConnection(input.targetId)
  const headRes = await runSshGitRaw(conn, input.worktreePath, ['symbolic-ref', '--short', 'HEAD'])
  const sourceBranch = headRes.ok ? headRes.stdout.trim() : ''
  const sourceExists =
    sourceBranch &&
    isValidLocalBranchName(sourceBranch) &&
    (await runSshGitRaw(conn, input.repoPath, ['show-ref', '--verify', '--quiet', `refs/heads/${sourceBranch}`])).ok
  if (!sourceBranch || !sourceExists) {
    return baseSshPreviewFail(
      input,
      'detached_head',
      'Current isolated worktree is on a detached HEAD; create or switch to a branch first.'
    )
  }

  const originHead = await runSshGitRaw(conn, input.repoPath, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
  const candidates: string[] = []
  for (const raw of [input.targetBranch, input.worktreeBaseRef, input.repoBaseRef, originHead.ok ? originHead.stdout.trim() : '', 'main', 'master']) {
    const clean = raw?.trim() ? stripSshOriginRef(raw) : ''
    if (clean && !candidates.includes(clean)) { candidates.push(clean) }
  }
  let targetBranch: string | null = null
  for (const branch of candidates) {
    if (isValidLocalBranchName(branch) && (await runSshGitRaw(conn, input.repoPath, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])).ok) {
      targetBranch = branch
      break
    }
  }
  if (!targetBranch) {
    return baseSshPreviewFail(input, 'target_branch_missing', 'Could not find a base branch (e.g. main or master) in this remote repository.', { sourceBranch })
  }
  if (sourceBranch === targetBranch) {
    return baseSshPreviewFail(input, 'same_branch', `Worktree is already on "${targetBranch}".`, { sourceBranch, targetBranch })
  }

  const wtListRes = await runSshGitRaw(conn, input.repoPath, ['worktree', 'list', '--porcelain'])
  const worktrees = wtListRes.ok ? parseSshPorcelainWorktrees(wtListRes.stdout) : []
  const targetCheckoutPath =
    worktrees.find((w) => !w.bare && !w.prunable && w.branch === targetBranch)?.path ??
    worktrees.find((w) => !w.bare && !w.prunable)?.path ??
    null
  if (!targetCheckoutPath) {
    return baseSshPreviewFail(input, 'git_error', 'Remote repository has no active non-bare checkout available for merge.', { sourceBranch, targetBranch })
  }

  const targetRef = `refs/heads/${targetBranch}`
  const sourceRef = `refs/heads/${sourceBranch}`
  const [srcStatus, tgtStatus, countsRes, numstatRes, nameStatusRes, identRes] = await Promise.all([
    runSshGitRaw(conn, input.worktreePath, ['status', '--porcelain', '--untracked-files=normal']),
    runSshGitRaw(conn, targetCheckoutPath, ['status', '--porcelain', '--untracked-files=normal']),
    runSshGitRaw(conn, input.repoPath, ['rev-list', '--left-right', '--count', `${targetRef}...${sourceRef}`]),
    runSshGitRaw(conn, input.repoPath, ['diff', '--numstat', `${targetRef}...${sourceRef}`]),
    runSshGitRaw(conn, input.repoPath, ['diff', '--name-status', `${targetRef}...${sourceRef}`]),
    runSshGitRaw(conn, input.repoPath, ['var', 'GIT_COMMITTER_IDENT'])
  ])

  const sourceDirtyCount = countPorcelainLines(srcStatus)
  const targetDirtyInfo = tgtStatus.ok
    ? parsePorcelainDirtyEntries(tgtStatus.stdout)
    : { count: -1, files: [] }
  const targetDirtyCount = targetDirtyInfo.count
  const countParts = countsRes.ok ? countsRes.stdout.trim().split(/\s+/) : []
  const behindCount = Number.parseInt(countParts[0] ?? '0', 10) || 0
  const aheadCount = Number.parseInt(countParts[1] ?? '0', 10) || 0
  const hasIdentity = identRes.ok && identRes.stdout.trim().length > 0
  const { addedLines, removedLines, changedFileCount, files } = parseSshDiffNumstat(numstatRes, nameStatusRes)

  let hasConflicts = false
  let conflictFiles: string[] = []
  if (aheadCount > 0 && sourceDirtyCount >= 0 && targetDirtyCount >= 0) {
    const mergeTreeRes = await runSshGitRaw(conn, input.repoPath, ['merge-tree', '--write-tree', targetRef, sourceRef])
    if (!mergeTreeRes.ok && mergeTreeRes.exitCode === 1) {
      hasConflicts = true
      conflictFiles = parseSshConflictFiles(`${mergeTreeRes.stdout}\n${mergeTreeRes.stderr}`)
    }
  }

  let blockedCode: LocalBranchMergeBlockedCode | undefined
  let blockedReason: string | undefined
  if (sourceDirtyCount < 0) {
    blockedCode = 'git_error'
    blockedReason = `Could not inspect git status for isolated branch "${sourceBranch}".`
  } else if (targetDirtyCount < 0) {
    blockedCode = 'git_error'
    blockedReason = `Could not inspect git status for target checkout "${targetBranch}".`
  } else if (targetDirtyCount > 0) {
    blockedCode = 'target_dirty'
    blockedReason = `Target branch checkout "${targetBranch}" has ${targetDirtyCount} uncommitted change(s). Commit or stash them first.`
  } else if (!hasIdentity) {
    blockedCode = 'missing_git_identity'
    blockedReason = 'Git user.name / user.email is not configured on the remote host.'
  } else if (hasConflicts) {
    blockedCode = 'merge_conflicts'
    blockedReason = `Merge conflicts detected with "${targetBranch}"${conflictFiles.length > 0 ? ` (${conflictFiles.slice(0, 5).join(', ')})` : ''}.`
  } else if (sourceDirtyCount > 0) {
    blockedCode = 'source_dirty'
    blockedReason = `Isolated branch "${sourceBranch}" has ${sourceDirtyCount} uncommitted change(s). Commit or stash them before merging.`
  } else if (aheadCount === 0) {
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
    sourceClean: sourceDirtyCount === 0,
    sourceDirtyCount: Math.max(0, sourceDirtyCount),
    targetClean: targetDirtyCount === 0,
    targetDirtyCount: Math.max(0, targetDirtyCount),
    ...(targetDirtyInfo.files.length > 0 ? { targetDirtyFiles: targetDirtyInfo.files } : {}),
    hasIdentity,
    aheadCount,
    behindCount,
    changedFileCount,
    addedLines,
    removedLines,
    files,
    hasConflicts,
    conflictFiles,
    canMerge: !blockedCode,
    ...(blockedCode ? { blockedCode, blockedReason } : {})
  }
}

export async function executeSshBranchMerge(input: {
  targetId: string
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
  const lockKey = `${input.targetId}::${input.repoPath}`
  return runKeyedSerializedOperation(sshRepoMergeLocks, lockKey, async () => {
    const preview = await previewSshBranchMerge(input)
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

    const conn = await requireSshMergeConnection(input.targetId)
    const checkoutPath = preview.targetCheckoutPath
    const [prevBranchRes, prevShaRes] = await Promise.all([
      runSshGitRaw(conn, checkoutPath, ['symbolic-ref', '--short', 'HEAD']),
      runSshGitRaw(conn, checkoutPath, ['rev-parse', 'HEAD'])
    ])
    const previousBranch = prevBranchRes.ok ? prevBranchRes.stdout.trim() : ''
    const previousHeadSha = prevShaRes.ok ? prevShaRes.stdout.trim() : ''
    let switched = false
    let merged = false

    const restoreCheckout = async () => {
      if (!switched || (merged && input.keepTargetCheckedOut === true)) { return }
      if (previousBranch) {
        await runSshGitRaw(conn, checkoutPath, ['checkout', previousBranch, '--'])
      } else if (previousHeadSha) {
        await runSshGitRaw(conn, checkoutPath, ['checkout', '--detach', previousHeadSha])
      }
    }

    try {
      if (previousBranch !== preview.targetBranch) {
        const co = await runSshGitRaw(conn, checkoutPath, ['checkout', preview.targetBranch, '--'])
        if (!co.ok) {
          return failResult('git_error', co.stderr.trim() || `Could not check out target branch "${preview.targetBranch}".`)
        }
        switched = true
      }

      const strategy: LocalBranchMergeStrategy = input.strategy === 'squash' ? 'squash' : 'merge'
      const commitMsg = input.commitMessage?.trim() || `Merge branch '${preview.sourceBranch}' into ${preview.targetBranch}`
      const sourceRef = `refs/heads/${preview.sourceBranch}`
      const mergeArgs =
        strategy === 'squash'
          ? ['-c', 'merge.ff=true', 'merge', '--squash', '--', sourceRef]
          : ['merge', '--no-ff', '--no-gpg-sign', '-m', commitMsg, '--', sourceRef]

      const mergeRes = await runSshGitRaw(conn, checkoutPath, mergeArgs)
      if (!mergeRes.ok) {
        if (!(await runSshGitRaw(conn, checkoutPath, ['merge', '--abort'])).ok) {
          await runSshGitRaw(conn, checkoutPath, ['reset', '--merge'])
        }
        const isConflict = /CONFLICT/i.test(`${mergeRes.stdout}\n${mergeRes.stderr}`)
        return failResult(
          isConflict ? 'merge_conflicts' : 'git_error',
          mergeRes.stderr.trim() || mergeRes.stdout.trim() || 'Merge aborted safely without modifying the target branch.',
          { aborted: true, hasConflicts: isConflict }
        )
      }

      if (strategy === 'squash') {
        const commitRes = await runSshGitRaw(conn, checkoutPath, ['commit', '--no-gpg-sign', '-m', commitMsg])
        if (!commitRes.ok) {
          await runSshGitRaw(conn, checkoutPath, ['reset', '--merge'])
          return failResult('git_error', commitRes.stderr.trim() || 'Squash commit failed; target branch was restored.', { aborted: true })
        }
      }

      merged = true
      const head = await runSshGitRaw(conn, checkoutPath, ['rev-parse', 'HEAD'])
      return {
        ok: true,
        merged: true,
        aborted: false,
        sourceBranch: preview.sourceBranch,
        targetBranch: preview.targetBranch,
        targetCheckoutPath: checkoutPath,
        mergedCommitSha: head.ok ? head.stdout.trim() : undefined,
        aheadCount: preview.aheadCount,
        hasConflicts: false,
        conflictFiles: []
      }
    } finally {
      await restoreCheckout()
    }
  })
}
