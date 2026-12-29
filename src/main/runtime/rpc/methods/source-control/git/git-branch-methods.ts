import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import {
  GitLocalBranchMergePreview,
  GitMergeLocalBranch,
  GitSetLocalIdentity,
  GitSwitchBranch
} from '../../../../../../shared/rpc-contract/source-control/git-params'
import {
  executeLocalBranchMerge,
  previewLocalBranchMerge
} from '../../../../../git/branches/local-branch-merge'
import {
  LocalGitIdentityError,
  setLocalGitIdentity
} from '../../../../../git/branches/local-git-identity'
import {
  executeSshBranchMerge,
  previewSshBranchMerge
} from '../../../../../git/branches/ssh-branch-merge'
import { syncDelegationsAfterLocalWorktreeLifecycle } from '../../../../../bots/pelago-org/pelago-code-delivery-merge-sync'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { defineMethod, InvalidArgumentError } from '../../../core'
import { assertHostDesktopOwner } from '../../bots-caller-gates'

type MergeWorktreeContext = {
  worktreeId: string
  worktreePath: string
  repoPath: string
  isMainWorktree: boolean
  worktreeBaseRef?: string | null
  repoBaseRef?: string | null
  sshTargetId: string | null
}

async function resolveMergeWorktreeContext(
  runtime: OrcaRuntimeService,
  worktreeSelector: string
): Promise<MergeWorktreeContext> {
  const wt = await runtime
    .showManagedWorktree(worktreeSelector)
    .catch(() => runtime.showManagedWorktree(worktreeSelector, LOCAL_EXECUTION_HOST_ID))
  const repos = runtime.listRepos()
  const repo =
    repos.find((r) => r.id === wt.repoId && (!wt.hostId || getRepoExecutionHostId(r) === wt.hostId)) ??
    repos.find((r) => r.id === wt.repoId)
  if (!repo) {
    throw new InvalidArgumentError(`Repository not found for worktree: ${worktreeSelector}`)
  }
  if (repo.kind === 'folder') {
    throw new InvalidArgumentError(
      'One-click branch merge is only supported for Git repositories.'
    )
  }
  const parsedHost = parseExecutionHostId(getRepoExecutionHostId(repo))
  const sshTargetId = parsedHost?.kind === 'ssh' ? parsedHost.targetId : (repo.connectionId ?? null)
  return {
    worktreeId: wt.id,
    worktreePath: wt.path,
    repoPath: repo.path,
    isMainWorktree: wt.isMainWorktree,
    worktreeBaseRef: wt.baseRef,
    repoBaseRef: repo.worktreeBaseRef,
    sshTargetId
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
      assertHostDesktopOwner(
        context,
        'Previewing isolated branch merge is restricted to the local desktop owner.'
      )
      const target = await resolveMergeWorktreeContext(context.runtime, params.worktree)
      if (target.sshTargetId) {
        return previewSshBranchMerge({
          ...target,
          targetId: target.sshTargetId,
          targetBranch: params.targetBranch
        })
      }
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
      assertHostDesktopOwner(
        context,
        'Merging isolated branches into the main branch requires direct human owner confirmation in Engineering Mode.'
      )
      const target = await resolveMergeWorktreeContext(context.runtime, params.worktree)
      const res = target.sshTargetId
        ? await executeSshBranchMerge({
            ...target,
            targetId: target.sshTargetId,
            targetBranch: params.targetBranch,
            strategy: params.strategy,
            commitMessage: params.commitMessage,
            keepTargetCheckedOut: params.keepTargetCheckedOut
          })
        : await executeLocalBranchMerge({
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
  }),
  defineMethod({
    name: 'git.setLocalIdentity',
    permission: 'workspace',
    params: GitSetLocalIdentity,
    handler: async (params, context) => {
      assertHostDesktopOwner(
        context,
        'Setting local Git identity is restricted to the local desktop owner.'
      )
      const target = await resolveMergeWorktreeContext(context.runtime, params.worktree)
      if (target.sshTargetId) {
        throw new InvalidArgumentError(
          'Setting local Git identity is only supported for local Git repositories.'
        )
      }
      try {
        return await setLocalGitIdentity(target.repoPath, params.name)
      } catch (err) {
        if (err instanceof LocalGitIdentityError) {
          throw new InvalidArgumentError(err.message)
        }
        throw err
      }
    }
  })
]
