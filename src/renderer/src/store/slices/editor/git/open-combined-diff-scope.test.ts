import { describe, expect, it } from 'vitest'
import { createEditorTabsStore } from '../editor-slice-test-harness'
import type { GitBranchCompareSummary } from '../../../../../../shared/git/diff/git-diff-compare-types'

const READY: GitBranchCompareSummary = {
  baseRef: 'origin/main',
  baseOid: '1111111111111111111111111111111111111111',
  compareRef: 'feature',
  headOid: '2222222222222222222222222222222222222222',
  mergeBase: '3333333333333333333333333333333333333333',
  changedFiles: 1,
  status: 'ready'
}

function openWholeScope(summary: GitBranchCompareSummary | undefined) {
  const store = createEditorTabsStore()
  store.setState({
    gitStatusByWorktree: { 'wt-1': [{ path: 'a.ts', status: 'modified', area: 'unstaged' }] },
    gitBranchCompareSummaryByWorktree: summary ? { 'wt-1': summary } : {},
    gitBranchChangesByWorktree: { 'wt-1': [{ path: 'b.ts', status: 'modified' }] }
  })
  store.getState().openAllDiffs('wt-1', '/repo', undefined, undefined, undefined, {
    wholeScope: true
  })
  return store.getState().openFiles
}

describe('openAllDiffs whole scope', () => {
  it('does not open a partial tab when compare starts loading before the action', () => {
    expect(openWholeScope({ ...READY, status: 'loading' })).toEqual([])
  })

  it('opens uncommitted + branch as All Changes when branch compare is ready', () => {
    const [file] = openWholeScope(READY)
    expect(file).toMatchObject({
      id: 'wt-1::all-diffs::uncommitted',
      diffSource: 'combined-all',
      relativePath: 'All Changes'
    })
  })

  it('never titles a partial tab All Changes when branch compare failed or is missing', () => {
    for (const summary of [
      { ...READY, status: 'error' as const, mergeBase: null },
      { ...READY, status: 'invalid-base' as const },
      undefined
    ]) {
      const [file] = openWholeScope(summary)
      expect(file).toMatchObject({
        id: 'wt-1::all-diffs::uncommitted-only',
        diffSource: 'combined-uncommitted',
        relativePath: 'Uncommitted Changes'
      })
    }
  })

  it('keeps the Uncommitted scope in its own tab so it never reshapes All Changes', () => {
    const store = createEditorTabsStore()
    store.setState({
      gitStatusByWorktree: { 'wt-1': [] },
      gitBranchCompareSummaryByWorktree: { 'wt-1': READY },
      gitBranchChangesByWorktree: { 'wt-1': [] }
    })
    const open = store.getState().openAllDiffs
    open('wt-1', '/repo', undefined, undefined, undefined, { wholeScope: true })
    open('wt-1', '/repo', undefined, undefined, undefined, { uncommittedOnly: true })
    expect(store.getState().openFiles.map((file) => [file.id, file.diffSource])).toEqual([
      ['wt-1::all-diffs::uncommitted', 'combined-all'],
      ['wt-1::all-diffs::uncommitted-only', 'combined-uncommitted']
    ])
  })

  it('[E-04] refreshes open combined diff snapshots when git status observes a new HEAD after commit', () => {
    const store = createEditorTabsStore()
    store.getState().setGitStatus('wt-1', {
      entries: [{ path: 'src/a.ts', status: 'modified', area: 'staged' }],
      conflictOperation: 'unknown',
      head: 'aaaa1111'
    })
    store.getState().openAllDiffs('wt-1', '/repo')
    const before = store.getState().openFiles[0]
    expect(before.uncommittedEntriesSnapshot).toHaveLength(1)
    expect(before.diffContentReloadNonce ?? 0).toBe(0)

    // Staging/unstaging on the same HEAD preserves the snapshot without forced reload.
    store.getState().setGitStatus('wt-1', {
      entries: [{ path: 'src/a.ts', status: 'modified', area: 'unstaged' }],
      conflictOperation: 'unknown',
      head: 'aaaa1111'
    })
    expect(store.getState().openFiles[0].uncommittedEntriesSnapshot).toBe(
      before.uncommittedEntriesSnapshot
    )

    // After commit, HEAD advances and the working tree is clean: snapshot updates to 0 entries and reloads.
    store.getState().setGitStatus('wt-1', {
      entries: [],
      conflictOperation: 'unknown',
      head: 'bbbb2222'
    })
    const afterCommit = store.getState().openFiles[0]
    expect(afterCommit.uncommittedEntriesSnapshot).toEqual([])
    expect(afterCommit.diffContentReloadNonce).toBe(1)
  })

  it('[E-04] updates open combined-all tabs when branch compare finishes for the new HEAD', () => {
    const store = createEditorTabsStore()
    store.setState({
      gitStatusByWorktree: { 'wt-1': [] },
      gitBranchCompareSummaryByWorktree: { 'wt-1': READY },
      gitBranchChangesByWorktree: { 'wt-1': [{ path: 'b.ts', status: 'modified' }] }
    })
    store.getState().openAllDiffs('wt-1', '/repo', undefined, undefined, undefined, {
      wholeScope: true
    })
    store.getState().beginGitBranchCompareRequest('wt-1', 'req-2', 'origin/main')
    const nextSummary: GitBranchCompareSummary = {
      ...READY,
      headOid: '9999999999999999999999999999999999999999',
      changedFiles: 2
    }
    const nextBranchEntries = [
      { path: 'b.ts', status: 'modified' as const },
      { path: 'c.ts', status: 'added' as const }
    ]
    store.getState().setGitBranchCompareResult('wt-1', 'req-2', {
      summary: nextSummary,
      entries: nextBranchEntries
    })
    const updated = store.getState().openFiles[0]
    expect(updated.branchCompare?.headOid).toBe('9999999999999999999999999999999999999999')
    expect(updated.branchEntriesSnapshot).toEqual(nextBranchEntries)
    expect(updated.diffContentReloadNonce).toBe(1)
  })
})
