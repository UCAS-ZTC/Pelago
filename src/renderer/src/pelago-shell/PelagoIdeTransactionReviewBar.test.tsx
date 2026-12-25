// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT } from '@/components/editor/autosave/editor-autosave'
import { TooltipProvider } from '@/components/ui/tooltip'

const mockFetchPreview = vi.hoisted(() => vi.fn())
const mockRunMerge = vi.hoisted(() => vi.fn())
const mockStageAndCommit = vi.hoisted(() => vi.fn())
const mockDiscardWorktree = vi.hoisted(() => vi.fn())
const mockGetFolderSnapshotStatusDiff = vi.hoisted(() => vi.fn())
const mockRollbackFolderSnapshot = vi.hoisted(() => vi.fn())
const mockStatusSnapshot = vi.hoisted(() => ({ current: new Map<string, { status: string }>() }))

vi.mock('./pelago-local-merge-dialog-parts', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    fetchLocalBranchMergePreview: mockFetchPreview,
    runLocalBranchMergeAndCleanup: mockRunMerge
  }
})

vi.mock('./pelago-ide-transaction-review-ops', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    computeGitDiffStats: vi.fn(async () => ({ addedLines: 3, removedLines: 1, byPath: new Map() })),
    refreshGitStatusForWorktree: vi.fn(async () => undefined),
    stageAndCommitWorktreeChanges: mockStageAndCommit,
    discardIsolatedWorktree: mockDiscardWorktree
  }
})

vi.mock('@/runtime/filesystem/folder-snapshot-client', () => ({
  getFolderSnapshotStatusDiff: mockGetFolderSnapshotStatusDiff,
  rollbackFolderSnapshot: mockRollbackFolderSnapshot
}))

vi.mock('@/runtime/native-chat/status/structured-agent-session-status-feed', () => ({
  getStructuredAgentSessionStatusFeed: () => ({
    activate: () => () => undefined,
    subscribeSession: () => () => undefined,
    getSnapshot: () => mockStatusSnapshot.current
  })
}))

import { useAppStore } from '@/store/index'
import { PelagoIdeTransactionReviewBar } from './PelagoIdeTransactionReviewBar'

describe('PelagoIdeTransactionReviewBar (R1-26 + R1-34 + R1-46)', () => {
  const worktreeThread = {
    threadId: 'th-1',
    hostId: 'local' as const,
    worktreeId: 'repo::D:/repo',
    tabId: 'tab-1',
    sessionId: 'sess-1',
    agent: 'pelago-direct' as const,
    agentMode: 'agent' as const,
    executionTarget: 'worktree' as const,
    targetWorktreeId: 'repo::D:/repo-wt',
    targetBranch: 'feat/ai-fix',
    title: 'Fix auth',
    createdAt: 1,
    updatedAt: 1
  }

  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mockStatusSnapshot.current = new Map()
    mockStageAndCommit.mockResolvedValue({ ok: true })
    mockDiscardWorktree.mockResolvedValue({ ok: true })
    mockRunMerge.mockResolvedValue({ needsRefresh: false, cleanedUp: true })
    const wtRecord = { id: 'repo::D:/repo-wt', repoId: 'repo', path: 'D:/repo-wt' }
    useAppStore.setState({
      gitStatusByWorktree: {},
      getKnownWorktreeById: (id: string) =>
        id === 'repo::D:/repo-wt' ? (wtRecord as never) : undefined
    })
  })

  it('runs preview-before-commit on Apply: 0 commits on open or target_dirty, commits only upon Confirm (R1-26)', async () => {
    useAppStore.setState({
      gitStatusByWorktree: {
        'repo::D:/repo-wt': [{ path: 'src/a.ts', area: 'unstaged', status: 'modified' }]
      }
    })
    mockFetchPreview.mockResolvedValue({
      ok: true,
      preview: {
        ok: true,
        worktreeId: 'repo::D:/repo-wt',
        repoPath: 'D:/repo',
        sourceBranch: 'feat/ai-fix',
        targetBranch: 'main',
        targetCheckoutPath: 'D:/repo',
        sourceClean: false,
        sourceDirtyCount: 1,
        targetClean: true,
        targetDirtyCount: 0,
        aheadCount: 0,
        behindCount: 0,
        changedFileCount: 1,
        addedLines: 3,
        removedLines: 1,
        files: [],
        hasConflicts: false,
        conflictFiles: [],
        canMerge: false,
        blockedCode: 'source_dirty',
        blockedReason: 'Uncommitted changes'
      }
    })

    const { container } = render(
      <TooltipProvider>
        <PelagoIdeTransactionReviewBar
          workspaceWorktreeId="repo::D:/repo"
          hostId="local"
          target={{ kind: 'local' }}
          activeThread={worktreeThread}
          isGitWorkspace
          onWorktreeCleared={vi.fn()}
        />
      </TooltipProvider>
    )

    fireEvent.click(container.querySelector('[data-pelago-ide-worktree-apply]') as HTMLButtonElement)
    await waitFor(() => expect(document.querySelector('[data-pelago-local-merge-autocommit-note]')).toBeTruthy())
    // Opening preview MUST NOT have committed anything!
    expect(mockStageAndCommit).not.toHaveBeenCalled()

    const confirmBtn = document.querySelector('[data-pelago-local-merge-confirm]') as HTMLButtonElement
    expect(confirmBtn.disabled).toBe(false)
    fireEvent.click(confirmBtn)
    await waitFor(() => expect(mockStageAndCommit).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(mockRunMerge).toHaveBeenCalledTimes(1))
  })

  it('locks Apply & Discard during working/attention, locks Apply when 0 changes & 0 ahead, and passes session control on Discard (R1-34)', async () => {
    mockFetchPreview.mockResolvedValue({
      ok: true,
      preview: { aheadCount: 0 }
    })
    mockStatusSnapshot.current = new Map([['sess-1', { status: 'working' }]])

    const { container, rerender } = render(
      <TooltipProvider>
        <PelagoIdeTransactionReviewBar
          workspaceWorktreeId="repo::D:/repo"
          hostId="local"
          target={{ kind: 'local' }}
          activeThread={worktreeThread}
          isGitWorkspace
          onWorktreeCleared={vi.fn()}
        />
      </TooltipProvider>
    )

    expect((container.querySelector('[data-pelago-ide-worktree-apply]') as HTMLButtonElement).disabled).toBe(true)
    expect((container.querySelector('[data-pelago-ide-worktree-discard]') as HTMLButtonElement).disabled).toBe(true)

    // Still locked on attention (permission/approval waiting)
    mockStatusSnapshot.current = new Map([['sess-1', { status: 'attention' }]])
    rerender(
      <TooltipProvider>
        <PelagoIdeTransactionReviewBar
          workspaceWorktreeId="repo::D:/repo"
          hostId="local"
          target={{ kind: 'local' }}
          activeThread={worktreeThread}
          isGitWorkspace
          onWorktreeCleared={vi.fn()}
        />
      </TooltipProvider>
    )
    expect((container.querySelector('[data-pelago-ide-worktree-apply]') as HTMLButtonElement).disabled).toBe(true)
    expect((container.querySelector('[data-pelago-ide-worktree-discard]') as HTMLButtonElement).disabled).toBe(true)

    // Idle with 0 uncommitted changes and 0 ahead commits -> Apply stays disabled, Discard unlocks!
    mockStatusSnapshot.current = new Map([['sess-1', { status: 'idle' }]])
    rerender(
      <TooltipProvider>
        <PelagoIdeTransactionReviewBar
          workspaceWorktreeId="repo::D:/repo"
          hostId="local"
          target={{ kind: 'local' }}
          activeThread={worktreeThread}
          isGitWorkspace
          onWorktreeCleared={vi.fn()}
        />
      </TooltipProvider>
    )
    await waitFor(() =>
      expect((container.querySelector('[data-pelago-ide-worktree-discard]') as HTMLButtonElement).disabled).toBe(false)
    )
    expect((container.querySelector('[data-pelago-ide-worktree-apply]') as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(container.querySelector('[data-pelago-ide-worktree-discard]') as HTMLButtonElement)
    fireEvent.click(container.querySelector('[data-pelago-ide-worktree-discard-confirm]') as HTMLButtonElement)
    await waitFor(() =>
      expect(mockDiscardWorktree).toHaveBeenCalledWith('repo::D:/repo-wt', 'local', {
        target: { kind: 'local' },
        sessionId: 'sess-1'
      })
    )
  })

  it('opens real non-Git folder snapshot Diff tabs on View All Diff & row click, and performs per-file rollback with relativePaths (R1-46)', async () => {
    const openFileSpy = vi.fn(() => 'diff-id')
    useAppStore.setState({
      folderWorkspaces: [{ id: 'f1', folderPath: 'D:/plain-folder', name: 'plain-folder' }] as never,
      openFile: openFileSpy as never
    })
    mockGetFolderSnapshotStatusDiff.mockResolvedValue({
      summary: { available: true },
      changedFileCount: 2,
      addedCount: 1,
      modifiedCount: 1,
      deletedCount: 0,
      addedLines: 4,
      removedLines: 1,
      changes: [
        { path: 'notes.txt', status: 'modified', sensitive: false, addedLines: 2, removedLines: 1, isBinary: false },
        { path: 'new.md', status: 'added', sensitive: false, addedLines: 2, removedLines: 0, isBinary: false }
      ]
    })
    mockRollbackFolderSnapshot.mockResolvedValue({ restoredCount: 1, removedCount: 0, deletedCount: 0 })

    const reloadEvents: CustomEvent[] = []
    const onReload = (e: Event) => reloadEvents.push(e as CustomEvent)
    window.addEventListener(ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT, onReload)

    try {
      const { container } = render(
        <TooltipProvider>
          <PelagoIdeTransactionReviewBar
            workspaceWorktreeId="folder:f1"
            hostId="local"
            target={{ kind: 'local' }}
            activeThread={null}
            isGitWorkspace={false}
            onWorktreeCleared={vi.fn()}
          />
        </TooltipProvider>
      )

      await waitFor(() => expect(container.querySelector('[data-pelago-ide-review-all-diff]')).toBeTruthy())

      // View All Diff opens snapshot Monaco Diff tabs!
      fireEvent.click(container.querySelector('[data-pelago-ide-review-all-diff]') as HTMLButtonElement)
      expect(openFileSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          relativePath: 'notes.txt',
          mode: 'diff',
          diffSource: 'unstaged'
        }),
        expect.anything()
      )

      // Expand file list, click single row -> opens diff tab; click per-file rollback -> calls rollbackFolderSnapshot with relativePaths!
      openFileSpy.mockClear()
      fireEvent.click(container.querySelector('button') as HTMLButtonElement)
      const fileRowBtn = container.querySelector('[data-pelago-ide-snapshot-file="notes.txt"]') as HTMLButtonElement
      expect(fileRowBtn).toBeTruthy()
      fireEvent.click(fileRowBtn)
      expect(openFileSpy).toHaveBeenCalledWith(
        expect.objectContaining({ relativePath: 'notes.txt', mode: 'diff' }),
        expect.anything()
      )

      const revertBtn = container.querySelector('[data-pelago-ide-snapshot-revert="notes.txt"]') as HTMLButtonElement
      expect(revertBtn).toBeTruthy()
      fireEvent.click(revertBtn)
      await waitFor(() =>
        expect(mockRollbackFolderSnapshot).toHaveBeenCalledWith(
          expect.objectContaining({
            workspaceId: 'folder:f1',
            sourceDir: 'D:/plain-folder',
            relativePaths: ['notes.txt']
          })
        )
      )
      expect(reloadEvents).toHaveLength(1)
    } finally {
      window.removeEventListener(ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT, onReload)
    }
  })
})
