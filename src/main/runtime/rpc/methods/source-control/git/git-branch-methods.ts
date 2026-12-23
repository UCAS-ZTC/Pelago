import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../../../shared/execution-host/execution-host'
import {
  GitLocalBranchMergePreview,
  GitMergeLocalBranch,
  GitSwitchBranch
} from '../../../../../../shared/rpc-contract/source-control/git-params'
import {
  executeLocalBranchMerge,
  previewLocalBranchMerge
} from '../../../../../git/branches/local-branch-merge'
import { syncDelegationsAfterLocalWorktreeLifecycle } from '../../../../../bots/pelago-org/pelago-code-delivery-merge-sync'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { localDesktopOwnerOnly } from '../../bots-caller-gates'
import { defineMethod, InvalidArgumentError } from '../../../core'

async function resolveLocalMergeWorktreeContext(
  runtime: OrcaRuntimeService,
  worktreeSelector: string
): Promise<{
  worktreeId: string
  worktreePath: string
  repoPath: string
  isMainWorktree: boolean
  worktreeBaseRef?: string | null
  repoBaseRef?: string | null
}> {
  const wt = await runtime.showManagedWorktree(worktreeSelector, LOCAL_EXECUTION_HOST_ID)
  const repos = runtime.listRepos()
  const repo = repos.find(
    (r) => r.id === wt.repoId && getRepoExecutionHostId(r) === LOCAL_EXECUTION_HOST_ID
  )
  if (!repo) {
    throw new InvalidArgumentError(`Local repository not found for worktree: ${worktreeSelector}`)
  }
  if (repo.connectionId || repo.orcadRetained || repo.kind === 'folder') {
    throw new InvalidArgumentError(
      'One-click local branch merge is only supported for local Git repositories.'
    )
  }
  return {
    worktreeId: wt.id,
    worktreePath: wt.path,
    repoPath: repo.path,
    isMainWorktree: wt.isMainWorktree,
    worktreeBaseRef: wt.baseRef,
    repoBaseRef: repo.worktreeBaseRef
  }
}

export const GIT_BRANCH_METHODS = [
  defineMethod({
    name: 'git.switchBranch',
    permission: 'workspace',
    params: GitSwitchBranch,
    handler: async (params, { runtime }) =>
      runtime.switchRuntimeGitBranch(params.worktree, params.target)
  }),
  defineMethod({
    name: 'git.previewLocalBranchMerge',
    permission: 'workspace',
    params: GitLocalBranchMergePreview,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Previewing local branch merge is restricted to the local desktop owner.'
      )
      const target = await resolveLocalMergeWorktreeContext(context.runtime, params.worktree)
      return previewLocalBranchMerge({
        ...target,
        targetBranch: params.targetBranch
      })
    }
  }),
  defineMethod({
    name: 'git.mergeLocalBranch',
    permission: 'workspace',
    params: GitMergeLocalBranch,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Merging isolated branches into the main branch requires direct human owner confirmation in Engineering Mode.'
      )
      const target = await resolveLocalMergeWorktreeContext(context.runtime, params.worktree)
      const res = await executeLocalBranchMerge({
        ...target,
        targetBranch: params.targetBranch,
        strategy: params.strategy,
        commitMessage: params.commitMessage,
        keepTargetCheckedOut: params.keepTargetCheckedOut
      })
      if (res.ok && res.merged) {
        await syncDelegationsAfterLocalWorktreeLifecycle(context.runtime, {
          kind: 'merged',
          worktreeId: target.worktreeId,
          sourceBranch: res.sourceBranch,
          targetBranch: res.targetBranch,
          mergedCommitSha: res.mergedCommitSha
        }).catch(() => undefined)
      }
      return res
    }
  })
]
