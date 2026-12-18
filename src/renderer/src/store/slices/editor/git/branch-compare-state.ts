import type { GitBranchCompareSummary } from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { GitBranchLineTotal } from '../../../../../../shared/git/status/git-status-types'

export function setOrDeleteWorktreeKey<T>(
  map: Record<string, T>,
  worktreeId: string,
  value: T | null | undefined,
  unchanged: boolean
): Record<string, T> {
  if (unchanged) {
    return map
  }
  if (value !== null && value !== undefined) {
    return { ...map, [worktreeId]: value }
  }
  const copy = { ...map }
  delete copy[worktreeId]
  return copy
}

export function areBranchLineTotalsEqual(
  prev: GitBranchLineTotal | null,
  next: GitBranchLineTotal | null
): boolean {
  return (
    prev === next ||
    (prev !== null &&
      next !== null &&
      prev.added === next.added &&
      prev.removed === next.removed &&
      prev.mergeBase === next.mergeBase &&
      (prev.test?.added ?? null) === (next.test?.added ?? null) &&
      (prev.test?.removed ?? null) === (next.test?.removed ?? null) &&
      (prev.generated?.added ?? null) === (next.generated?.added ?? null) &&
      (prev.generated?.removed ?? null) === (next.generated?.removed ?? null))
  )
}

export function getKnownGitHead(head: string | null | undefined): string | undefined {
  const trimmed = head?.trim()
  return trimmed ? trimmed : undefined
}

export function createLoadingBranchCompareSummary(baseRef: string): GitBranchCompareSummary {
  return {
    baseRef,
    baseOid: null,
    compareRef: 'HEAD',
    headOid: null,
    mergeBase: null,
    changedFiles: 0,
    status: 'loading'
  }
}

export function branchCompareMatchesStatusHead(
  summary: GitBranchCompareSummary,
  statusHead: string
): boolean {
  const summaryHead = getKnownGitHead(summary.headOid)
  // Why: git status reports '(initial)' for unborn branches; branch compare represents that same state as a null headOid.
  return summaryHead === statusHead || (statusHead === '(initial)' && summary.headOid === null)
}
