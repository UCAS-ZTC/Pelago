// @vitest-environment happy-dom
// Tests for inline Company Mode merge fixes: saving main-project changes, setting repo-local Git identity, combined states, and conflict copy.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { LocalBranchMergePreviewResult } from '../../../shared/git/local-branch-merge-types'

const mocks = vi.hoisted(() => ({
  getRuntimeGitStatus: vi.fn(),
  callRuntimeRpc: vi.fn(),
  fetchLocalBranchMergePreview: vi.fn(),
  runLocalBranchMergeAndCleanup: vi.fn(),
  stageAndCommitWorktreeChanges: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }
}))

vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitStatus: (...args: unknown[]) => mocks.getRuntimeGitStatus(...args)
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mocks.callRuntimeRpc(...args)
}))

vi.mock('./pelago-local-merge-dialog-parts', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    fetchLocalBranchMergePreview: (...args: unknown[]) =>
      mocks.fetchLocalBranchMergePreview(...args),
    runLocalBranchMergeAndCleanup: (...args: unknown[]) =>
      mocks.runLocalBranchMergeAndCleanup(...args)
  }
})

vi.mock('./pelago-ide-transaction-review-ops', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    stageAndCommitWorktreeChanges: (...args: unknown[]) =>
      mocks.stageAndCommitWorktreeChanges(...args)
  }
})

import { useAppStore } from '@/store/index'
import { PelagoLocalBranchMergeDialog } from './PelagoLocalBranchMergeDialog'

function makePreview(
  overrides: Partial<LocalBranchMergePreviewResult> = {}
): LocalBranchMergePreviewResult {
  return {
    ok: true,
    worktreeId: 'wt-copy',
    repoPath: 'D:/work/sample-shop',
    sourceBranch: 'pipe-1234',
    targetBranch: 'main',
    targetCheckoutPath: 'D:/work/sample-shop',
    sourceClean: true,
    sourceDirtyCount: 0,
    targetClean: true,
    targetDirtyCount: 0,
    hasIdentity: true,
    aheadCount: 1,
    behindCount: 0,
    changedFileCount: 1,
    addedLines: 4,
    removedLines: 1,
    files: [{ path: 'src/cart.ts', status: 'M', addedLines: 4, removedLines: 1 }],
    hasConflicts: false,
    conflictFiles: [],
    canMerge: true,
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getRuntimeGitStatus.mockResolvedValue({ entries: [], readError: null })
  mocks.callRuntimeRpc.mockResolvedValue({ ok: true, name: 'Pelago', email: 'pelago@localhost' })
  mocks.stageAndCommitWorktreeChanges.mockResolvedValue({ ok: true })
  useAppStore.setState({
    repos: [
      {
        id: 'repo-1',
        path: 'D:/work/sample-shop',
        displayName: 'sample-shop',
        kind: 'git'
      } as never
    ],
    worktreesByRepo: {
      'repo-1': [
        {
          id: 'wt-main',
          repoId: 'repo-1',
          path: 'D:/work/sample-shop',
          branch: 'main',
          isMainWorktree: true,
          hostId: LOCAL_EXECUTION_HOST_ID
        } as never,
        {
          id: 'wt-copy',
          repoId: 'repo-1',
          path: 'D:/work/sample-shop-wt-copy',
          branch: 'pipe-1234',
          isMainWorktree: false,
          hostId: LOCAL_EXECUTION_HOST_ID
        } as never
      ]
    },
    gitStatusByWorktree: {}
  })
})

afterEach(() => {
  cleanup()
})

describe('Company Mode inline merge fixes in PelagoLocalBranchMergeDialog', () => {
  it('lists up to 5 unsaved files plus overflow count, commits the MAIN worktree (not the copy), and re-checks without auto-merging', async () => {
    const mainDirtyEntries = [
      { path: 'a.ts', area: 'unstaged', status: 'modified' },
      { path: 'b.ts', area: 'untracked', status: 'untracked' }
    ]
    mocks.getRuntimeGitStatus.mockResolvedValue({ entries: mainDirtyEntries, readError: null })
    mocks.fetchLocalBranchMergePreview
      .mockResolvedValueOnce({
        ok: true,
        preview: makePreview({
          targetClean: false,
          targetDirtyCount: 7,
          targetDirtyFiles: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'],
          canMerge: false,
          blockedCode: 'target_dirty',
          blockedReason: 'Target branch checkout "main" has 7 uncommitted change(s).'
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        preview: makePreview({ targetClean: true, targetDirtyCount: 0, canMerge: true })
      })

    render(
      <PelagoLocalBranchMergeDialog
        open
        audience="company"
        worktreeId="wt-copy"
        worktreePath="D:/work/sample-shop-wt-copy"
        repoId="repo-1"
        projectName="sample-shop"
        onOpenChange={vi.fn()}
      />
    )

    const saveBtn = await screen.findByRole('button', { name: 'Save them first' })
    expect(screen.getByText('a.ts')).toBeTruthy()
    expect(screen.getByText('e.ts')).toBeTruthy()
    expect(screen.queryByText('f.ts')).toBeNull()
    expect(screen.getByText('and 2 more')).toBeTruthy()
    expect(
      screen.getByText(
        'This creates a save point in this project on your computer only. Nothing will be uploaded.'
      )
    ).toBeTruthy()

    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(mocks.getRuntimeGitStatus).toHaveBeenCalledWith(
        expect.objectContaining({
          worktreeId: 'wt-main',
          worktreePath: 'D:/work/sample-shop'
        })
      )
      expect(mocks.stageAndCommitWorktreeChanges).toHaveBeenCalledWith(
        'wt-main',
        'D:/work/sample-shop',
        mainDirtyEntries,
        'Save changes in main project'
      )
      expect(mocks.fetchLocalBranchMergePreview).toHaveBeenCalledTimes(2)
    })
    expect(mocks.runLocalBranchMergeAndCleanup).not.toHaveBeenCalled()
    expect(
      (document.querySelector('[data-pelago-local-merge-confirm]') as HTMLButtonElement).disabled
    ).toBe(false)
  })

  it('shows failure reason inline and does not merge when saving main-project changes fails', async () => {
    mocks.getRuntimeGitStatus.mockResolvedValue({
      entries: [{ path: 'a.ts', area: 'unstaged', status: 'modified' }],
      readError: null
    })
    mocks.stageAndCommitWorktreeChanges.mockResolvedValue({
      ok: false,
      message: 'Disk full while writing commit'
    })
    mocks.fetchLocalBranchMergePreview.mockResolvedValue({
      ok: true,
      preview: makePreview({
        targetClean: false,
        targetDirtyCount: 1,
        targetDirtyFiles: ['a.ts'],
        canMerge: false,
        blockedCode: 'target_dirty'
      })
    })

    render(
      <PelagoLocalBranchMergeDialog
        open
        audience="company"
        worktreeId="wt-copy"
        repoId="repo-1"
        onOpenChange={vi.fn()}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Save them first' }))
    expect(await screen.findByText('Disk full while writing commit')).toBeTruthy()
    expect(mocks.runLocalBranchMergeAndCleanup).not.toHaveBeenCalled()
    expect(mocks.fetchLocalBranchMergePreview).toHaveBeenCalledTimes(1)
  })

  it('hides the save button and keeps text only when targetCheckoutPath is not the main worktree or cannot be found', async () => {
    useAppStore.setState({
      worktreesByRepo: {
        'repo-1': [
          {
            id: 'wt-main',
            repoId: 'repo-1',
            path: 'D:/work/sample-shop',
            branch: 'dev',
            isMainWorktree: true,
            hostId: LOCAL_EXECUTION_HOST_ID
          } as never,
          {
            id: 'wt-other',
            repoId: 'repo-1',
            path: 'D:/work/sample-shop-other',
            branch: 'main',
            isMainWorktree: false,
            hostId: LOCAL_EXECUTION_HOST_ID
          } as never,
          {
            id: 'wt-copy',
            repoId: 'repo-1',
            path: 'D:/work/sample-shop-wt-copy',
            branch: 'pipe-1234',
            isMainWorktree: false,
            hostId: LOCAL_EXECUTION_HOST_ID
          } as never
        ]
      }
    })
    mocks.fetchLocalBranchMergePreview.mockResolvedValue({
      ok: true,
      preview: makePreview({
        targetCheckoutPath: 'D:/work/sample-shop-other',
        targetClean: false,
        targetDirtyCount: 2,
        targetDirtyFiles: ['x.ts', 'y.ts'],
        canMerge: false,
        blockedCode: 'target_dirty'
      })
    })

    render(
      <PelagoLocalBranchMergeDialog
        open
        audience="company"
        worktreeId="wt-copy"
        repoId="repo-1"
        onOpenChange={vi.fn()}
      />
    )

    expect(
      await screen.findByText(
        /Your main project has 2 unsaved change\(s\)\. Handle them first, then use these changes\./
      )
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save them first' })).toBeNull()
  })

  it('asks for a Git name first when both target_dirty and hasIdentity=false, then shows Save them first after re-check', async () => {
    mocks.fetchLocalBranchMergePreview
      .mockResolvedValueOnce({
        ok: true,
        preview: makePreview({
          targetClean: false,
          targetDirtyCount: 1,
          targetDirtyFiles: ['a.ts'],
          hasIdentity: false,
          canMerge: false,
          blockedCode: 'target_dirty'
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        preview: makePreview({
          targetClean: false,
          targetDirtyCount: 1,
          targetDirtyFiles: ['a.ts'],
          hasIdentity: true,
          canMerge: false,
          blockedCode: 'target_dirty'
        })
      })

    render(
      <PelagoLocalBranchMergeDialog
        open
        audience="company"
        worktreeId="wt-copy"
        repoId="repo-1"
        onOpenChange={vi.fn()}
      />
    )

    const nameInput = (await screen.findByLabelText('Name for saving code')) as HTMLInputElement
    expect(nameInput.value).toBe('Pelago')
    expect(screen.queryByRole('button', { name: 'Save them first' })).toBeNull()

    fireEvent.change(nameInput, { target: { value: 'Boss Lin' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use this name' }))

    await waitFor(() => {
      expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
        expect.anything(),
        'git.setLocalIdentity',
        { worktree: 'id:wt-copy', name: 'Boss Lin' }
      )
      expect(mocks.fetchLocalBranchMergePreview).toHaveBeenCalledTimes(2)
    })

    expect(await screen.findByRole('button', { name: 'Save them first' })).toBeTruthy()
  })

  it('shows actionable plain-language conflict guidance in company mode and leaves engineering mode unchanged', async () => {
    mocks.fetchLocalBranchMergePreview.mockResolvedValue({
      ok: true,
      preview: makePreview({
        hasConflicts: true,
        conflictFiles: ['src/cart.ts'],
        canMerge: false,
        blockedCode: 'merge_conflicts'
      })
    })

    const { rerender } = render(
      <PelagoLocalBranchMergeDialog
        open
        audience="company"
        worktreeId="wt-copy"
        repoId="repo-1"
        onOpenChange={vi.fn()}
      />
    )

    expect(
      await screen.findByText(
        'Both your main project and this copy changed the same files. Go back to the chat and ask the employee who wrote the code to merge the latest changes from the main project and submit again.'
      )
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save them first' })).toBeNull()

    // Engineering mode with missing_git_identity shows only the original programmer message, no Company Mode form.
    mocks.fetchLocalBranchMergePreview.mockResolvedValue({
      ok: true,
      preview: makePreview({
        hasIdentity: false,
        canMerge: false,
        blockedCode: 'missing_git_identity'
      })
    })
    rerender(
      <PelagoLocalBranchMergeDialog
        open
        audience="engineering"
        worktreeId="wt-copy"
        repoId="repo-1"
        onOpenChange={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Re-check/i }))
    expect(
      await screen.findByText(
        'Git user.name / user.email is not configured. Configure your Git author identity before merging.'
      )
    ).toBeTruthy()
    expect(screen.queryByLabelText('Name for saving code')).toBeNull()
  })
})
