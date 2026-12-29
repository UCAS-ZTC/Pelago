// Shared contract types for Engineering Mode local isolated branch merge preview & execution.

export type LocalBranchMergeChangedFile = {
  path: string
  status?: string
  addedLines: number
  removedLines: number
}

export type LocalBranchMergeBlockedCode =
  | 'main_worktree'
  | 'detached_head'
  | 'same_branch'
  | 'target_branch_missing'
  | 'source_dirty'
  | 'target_dirty'
  | 'nothing_to_merge'
  | 'merge_conflicts'
  | 'missing_git_identity'
  | 'unsupported_host'
  | 'git_error'

export type LocalBranchMergePreviewResult = {
  ok: boolean
  worktreeId: string
  repoPath: string
  sourceBranch: string
  targetBranch: string
  targetCheckoutPath: string | null
  sourceClean: boolean
  sourceDirtyCount: number
  targetClean: boolean
  targetDirtyCount: number
  targetDirtyFiles?: string[]
  hasIdentity?: boolean
  aheadCount: number
  behindCount: number
  changedFileCount: number
  addedLines: number
  removedLines: number
  files: LocalBranchMergeChangedFile[]
  hasConflicts: boolean
  conflictFiles: string[]
  canMerge: boolean
  blockedCode?: LocalBranchMergeBlockedCode
  blockedReason?: string
}

export type LocalBranchMergeStrategy = 'merge' | 'squash'

export type LocalBranchMergeExecuteResult = {
  ok: boolean
  merged: boolean
  aborted: boolean
  sourceBranch: string
  targetBranch: string
  targetCheckoutPath: string | null
  mergedCommitSha?: string
  aheadCount: number
  hasConflicts: boolean
  conflictFiles: string[]
  blockedCode?: LocalBranchMergeBlockedCode
  error?: string
}

export type SetLocalGitIdentityResult = {
  ok: boolean
  name: string
  email: string
}
