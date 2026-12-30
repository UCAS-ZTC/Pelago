// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { PelagoDelegationDeliverablesStrip } from './PelagoDelegationDeliverablesStrip'

const mocks = vi.hoisted(() => ({
  openReview: vi.fn(),
  getRuntimeGitStatus: vi.fn(),
  fetchLocalBranchMergePreview: vi.fn(),
  runLocalBranchMergeAndCleanup: vi.fn(),
  stageAndCommitWorktreeChanges: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
    info: (...args: unknown[]) => mocks.toastInfo(...args)
  }
}))

vi.mock('@/pelago-shell/pelago-engineering-review-jump', () => ({
  openWorktreeDiffInEngineeringMode: (...args: unknown[]) => mocks.openReview(...args)
}))

vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitStatus: (...args: unknown[]) => mocks.getRuntimeGitStatus(...args)
}))

vi.mock('@/pelago-shell/pelago-local-merge-dialog-parts', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    fetchLocalBranchMergePreview: (...args: unknown[]) =>
      mocks.fetchLocalBranchMergePreview(...args),
    runLocalBranchMergeAndCleanup: (...args: unknown[]) =>
      mocks.runLocalBranchMergeAndCleanup(...args)
  }
})

vi.mock('@/pelago-shell/pelago-ide-transaction-review-ops', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    stageAndCommitWorktreeChanges: (...args: unknown[]) =>
      mocks.stageAndCommitWorktreeChanges(...args)
  }
})

const BASE_CODE_DELIVERY = {
  worktreeId: 'wt-iso-1',
  repoId: 'repo-1',
  repoName: 'sample-shop',
  worktreePath: '/tmp/wt-iso-1',
  branch: 'feat/fix-math',
  baseRef: 'main',
  changedFileCount: 2,
  addedLines: 14,
  removedLines: 3,
  files: [
    { path: 'src/math.ts', status: 'modified', addedLines: 4, removedLines: 3 },
    { path: 'src/math.test.ts', status: 'added', addedLines: 10, removedLines: 0 }
  ],
  checks: [{ command: 'node --test', exitCode: 0 }],
  collectedAt: '2026-12-21T00:00:00.000Z'
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.openReview.mockResolvedValue(true)
  mocks.getRuntimeGitStatus.mockResolvedValue({ entries: [], readError: null })
  mocks.stageAndCommitWorktreeChanges.mockResolvedValue({ ok: true })
  useAppStore.setState({ repos: [], worktreesByRepo: {}, gitStatusByWorktree: {} })
})

afterEach(() => {
  cleanup()
})

describe('PelagoDelegationDeliverablesStrip codeDelivery card', () => {
  it('renders branch name, diff stats, check counts, Use/See buttons, and invokes Engineering Mode review jump with assigneeBotId', async () => {
    const resultJson = JSON.stringify({ codeDelivery: BASE_CODE_DELIVERY })

    render(
      <PelagoDelegationDeliverablesStrip
        resultJson={resultJson}
        assigneeBotId="bot-dev-1"
        taskTitle="Fix checkout math"
        delegationStatus="submitted"
        canOpenLocalFile
      />
    )

    expect(screen.getByText('feat/fix-math')).toBeTruthy()
    expect(screen.getByText('+14')).toBeTruthy()
    expect(screen.getByText('-3')).toBeTruthy()
    expect(screen.getByText('Checks 1/1')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Use these changes/i })).toBeTruthy()

    const seeBtn = screen.getByRole('button', { name: /See the changes/i })
    fireEvent.click(seeBtn)

    await waitFor(() => {
      expect(mocks.openReview).toHaveBeenCalledTimes(1)
    })
    expect(mocks.openReview).toHaveBeenCalledWith(
      expect.objectContaining({
        bindBotId: 'bot-dev-1',
        codeDelivery: expect.objectContaining({
          worktreeId: 'wt-iso-1',
          branch: 'feat/fix-math'
        })
      })
    )
  })

  it('passes uncommitted changes and task title to merge dialog, applies, reminds about task acceptance without auto-accepting, and refreshes card', async () => {
    const dirtyEntries = [
      { path: 'src/math.ts', area: 'unstaged', status: 'modified' },
      { path: 'src/math.test.ts', area: 'untracked', status: 'untracked' }
    ]
    mocks.getRuntimeGitStatus.mockResolvedValue({ entries: dirtyEntries, readError: null })
    mocks.fetchLocalBranchMergePreview.mockResolvedValue({
      ok: true,
      preview: {
        ok: true,
        worktreeId: 'wt-iso-1',
        repoPath: '/tmp/sample-shop',
        sourceBranch: 'feat/fix-math',
        targetBranch: 'main',
        targetCheckoutPath: '/tmp/sample-shop',
        sourceClean: false,
        sourceDirtyCount: 2,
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
        blockedCode: 'source_dirty',
        blockedReason: 'Uncommitted changes'
      }
    })
    mocks.runLocalBranchMergeAndCleanup.mockImplementation(
      async (opts: { onMergeSuccessToast: (r: unknown) => void; onDialogClose: () => void }) => {
        const res = {
          ok: true,
          merged: true,
          aborted: false,
          sourceBranch: 'feat/fix-math',
          targetBranch: 'main',
          targetCheckoutPath: '/tmp/sample-shop',
          aheadCount: 1,
          hasConflicts: false,
          conflictFiles: []
        }
        opts.onMergeSuccessToast(res)
        opts.onDialogClose()
        return { needsRefresh: false, cleanedUp: true, merged: true, result: res }
      }
    )

    const onCodeAccepted = vi.fn()
    render(
      <PelagoDelegationDeliverablesStrip
        resultJson={JSON.stringify({ codeDelivery: BASE_CODE_DELIVERY })}
        assigneeBotId="bot-dev-1"
        taskTitle="Fix checkout math"
        delegationStatus="submitted"
        canOpenLocalFile
        onCodeAccepted={onCodeAccepted}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Use these changes/i }))

    await waitFor(() => {
      expect(
        screen.getByText(
          /Put changes from 2 file\(s\) into project sample-shop\. Pelago will check for conflicts first\./i
        )
      ).toBeTruthy()
      // The note and an open button follow once the project itself was looked at.
      expect(document.querySelector('[data-pelago-local-merge-autocommit-note]')).toBeTruthy()
      expect(
        (document.querySelector('[data-pelago-local-merge-confirm]') as HTMLButtonElement).disabled
      ).toBe(false)
    })
    expect(mocks.stageAndCommitWorktreeChanges).not.toHaveBeenCalled()

    const confirmBtn = document.querySelector(
      '[data-pelago-local-merge-confirm]'
    ) as HTMLButtonElement
    expect(confirmBtn.disabled).toBe(false)
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(mocks.stageAndCommitWorktreeChanges).toHaveBeenCalledWith(
        'wt-iso-1',
        '/tmp/wt-iso-1',
        dirtyEntries,
        'Fix checkout math'
      )
      expect(mocks.runLocalBranchMergeAndCleanup).toHaveBeenCalledTimes(1)
    })

    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'The changes are now in your project. The task itself still waits for you to accept it.'
    )
    expect(onCodeAccepted).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Applied')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Use these changes/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /See the changes/i })).toBeNull()
  })

  it('hides Use these changes for merged, remote, and running delegations', () => {
    const mergedJson = JSON.stringify({
      codeDelivery: { ...BASE_CODE_DELIVERY, mergedIntoBranch: 'main' }
    })
    const { rerender } = render(
      <PelagoDelegationDeliverablesStrip
        resultJson={mergedJson}
        delegationStatus="submitted"
        canOpenLocalFile
      />
    )
    expect(screen.getByText('Applied')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Use these changes/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /See the changes/i })).toBeNull()

    const activeJson = JSON.stringify({ codeDelivery: BASE_CODE_DELIVERY })
    rerender(
      <PelagoDelegationDeliverablesStrip
        resultJson={activeJson}
        delegationStatus="submitted"
        canOpenLocalFile={false}
      />
    )
    expect(screen.queryByRole('button', { name: /Use these changes/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /See the changes/i })).toBeNull()

    rerender(
      <PelagoDelegationDeliverablesStrip
        resultJson={activeJson}
        delegationStatus="in_progress"
        canOpenLocalFile
      />
    )
    expect(screen.queryByRole('button', { name: /Use these changes/i })).toBeNull()
    expect(screen.getByRole('button', { name: /See the changes/i })).toBeTruthy()
  })

  it('renders singular file count for 1 changed file and still renders verification badge alone', () => {
    const singleFile = JSON.stringify({
      codeDelivery: {
        worktreeId: 'wt-single',
        branch: 'feat/one',
        changedFileCount: 1,
        addedLines: 2,
        removedLines: 0,
        files: [{ path: 'a.ts', status: 'modified', addedLines: 2, removedLines: 0 }],
        checks: [],
        collectedAt: '2026-12-21T00:00:00.000Z'
      }
    })
    const { rerender } = render(
      <PelagoDelegationDeliverablesStrip resultJson={singleFile} canOpenLocalFile />
    )
    expect(screen.getByText('1 file')).toBeTruthy()

    const verificationOnly = JSON.stringify({
      verification: { verdict: 'verified', groundedCount: 3, totalClaims: 3 }
    })
    rerender(<PelagoDelegationDeliverablesStrip resultJson={verificationOnly} />)
    expect(screen.getByText(/3\/3/)).toBeTruthy()
  })
})
