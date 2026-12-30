// @vitest-environment happy-dom
// Tests for Company Mode code acceptance across Pipeline runs, Delegation cards, and Engineering vs Company dialog copy.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { LocalBranchMergePreviewResult } from '../../../shared/git/local-branch-merge-types'
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'

const mocks = vi.hoisted(() => ({
  getPipelineRunDiff: vi.fn(),
  openWorktreeDiffInEngineeringMode: vi.fn(),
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

vi.mock('@/components/pelago-pipelines/pelago-pipelines-client', () => ({
  getPelagoPipelineRunDiff: (...args: unknown[]) => mocks.getPipelineRunDiff(...args),
  applyPelagoPipelineRunChanges: vi.fn(),
  rollbackPelagoPipelineRunChanges: vi.fn(),
  discardPelagoPipelineRunChanges: vi.fn()
}))

vi.mock('./pelago-engineering-review-jump', () => ({
  openWorktreeDiffInEngineeringMode: (...args: unknown[]) =>
    mocks.openWorktreeDiffInEngineeringMode(...args)
}))

vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitStatus: (...args: unknown[]) => mocks.getRuntimeGitStatus(...args)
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

import { PelagoRunWorkspaceChangesCard } from '@/components/pelago-pipelines/PelagoRunWorkspaceChangesCard'
import { useAppStore } from '@/store/index'
import { PelagoAcceptCodeActions } from './PelagoAcceptCodeActions'
import { PelagoLocalBranchMergeDialog } from './PelagoLocalBranchMergeDialog'
import { formatLocalMergeBlockedReason } from './pelago-local-merge-dialog-parts'

function makePipelineRun(status: PelagoPipelineRun['status'] = 'completed'): PelagoPipelineRun {
  return {
    runId: 'prun_git_1',
    pipelineId: 'code-review-loop',
    pipelineVersion: 1,
    pipelineName: 'Write code, test and check',
    status,
    pausedReason: null,
    pauseRequested: false,
    triggerKind: 'owner',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: null,
    correlationId: 'c1',
    parentRunId: null,
    pipelineDepth: 0,
    dryRunSinks: false,
    modelOverrides: [],
    worktreeId: 'repo-1::D:/work/sample-shop',
    input: {},
    state: {},
    cursor: {
      completedNodeIds: ['step-1'],
      loopIterations: {},
      totalStepExecutions: 1,
      isolatedWorktreeId: 'wt-pipe-1'
    },
    artifactIds: [],
    output: null,
    errorMessage: null,
    totalCostUsd: 0.02,
    startedAt: 1,
    updatedAt: 2,
    settledAt: status === 'completed' ? 2 : null,
    createdAt: 1
  }
}

function makePreview(
  overrides: Partial<LocalBranchMergePreviewResult> = {}
): LocalBranchMergePreviewResult {
  return {
    ok: true,
    worktreeId: 'wt-pipe-1',
    repoPath: 'D:/work/sample-shop',
    sourceBranch: 'pipe-1234',
    targetBranch: 'main',
    targetCheckoutPath: 'D:/work/sample-shop',
    sourceClean: true,
    sourceDirtyCount: 0,
    targetClean: true,
    targetDirtyCount: 0,
    aheadCount: 1,
    behindCount: 0,
    changedFileCount: 2,
    addedLines: 12,
    removedLines: 3,
    files: [
      { path: 'src/cart.ts', status: 'M', addedLines: 8, removedLines: 3 },
      { path: 'src/cart.test.ts', status: 'A', addedLines: 4, removedLines: 0 }
    ],
    hasConflicts: false,
    conflictFiles: [],
    canMerge: true,
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.openWorktreeDiffInEngineeringMode.mockResolvedValue(true)
  mocks.getRuntimeGitStatus.mockResolvedValue({ entries: [], readError: null })
  mocks.stageAndCommitWorktreeChanges.mockResolvedValue({ ok: true })
  mocks.getPipelineRunDiff.mockResolvedValue({
    kind: 'git_worktree',
    runId: 'prun_git_1',
    worktreeId: 'wt-pipe-1',
    repoId: 'repo-1',
    branch: 'pipe-1234',
    missing: false,
    changedFileCount: 2,
    addedLines: 12,
    removedLines: 3,
    files: [
      { path: 'src/cart.ts', status: 'modified', addedLines: 8, removedLines: 3 },
      { path: 'src/cart.test.ts', status: 'added', addedLines: 4, removedLines: 0 }
    ],
    diffPreview: '+const total = a + b'
  })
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
          id: 'wt-pipe-1',
          repoId: 'repo-1',
          path: 'D:/work/sample-shop-wt-pipe-1',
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

describe('PelagoRunWorkspaceChangesCard git_worktree accept code actions', () => {
  it('shows Use these changes and See the changes, passes uncommitted changes with pipeline name, applies, and refreshes card', async () => {
    const dirtyEntries = [
      { path: 'src/cart.ts', area: 'unstaged', status: 'modified' },
      { path: 'src/cart.test.ts', area: 'untracked', status: 'untracked' }
    ]
    mocks.getRuntimeGitStatus.mockResolvedValue({ entries: dirtyEntries, readError: null })
    mocks.fetchLocalBranchMergePreview.mockResolvedValue({
      ok: true,
      preview: makePreview({
        sourceClean: false,
        sourceDirtyCount: 2,
        aheadCount: 0,
        changedFileCount: 0,
        files: [],
        canMerge: false,
        blockedCode: 'source_dirty',
        blockedReason: 'Uncommitted changes'
      })
    })
    mocks.runLocalBranchMergeAndCleanup.mockImplementation(
      async (opts: { onMergeSuccessToast: (r: unknown) => void; onDialogClose: () => void }) => {
        const res = {
          ok: true,
          merged: true,
          aborted: false,
          sourceBranch: 'pipe-1234',
          targetBranch: 'main',
          targetCheckoutPath: 'D:/work/sample-shop',
          aheadCount: 1,
          hasConflicts: false,
          conflictFiles: []
        }
        // The copy and its branch are gone by the time the card looks again.
        mocks.getPipelineRunDiff.mockResolvedValue({
          kind: 'git_worktree',
          runId: 'prun_git_1',
          worktreeId: 'wt-pipe-1',
          repoId: 'repo-1',
          branch: null,
          missing: true,
          changedFileCount: 0,
          addedLines: 0,
          removedLines: 0,
          files: [],
          diffPreview: ''
        })
        opts.onMergeSuccessToast(res)
        opts.onDialogClose()
        return { needsRefresh: false, cleanedUp: true, merged: true, result: res }
      }
    )

    render(
      <PelagoRunWorkspaceChangesCard
        run={makePipelineRun('completed')}
        target={{ kind: 'local' }}
        offline={false}
        busy={false}
        onRunAction={vi.fn(async () => undefined)}
      />
    )

    const useBtn = await screen.findByRole('button', { name: /Use these changes/i })
    const seeBtn = screen.getByRole('button', { name: /See the changes/i })

    fireEvent.click(seeBtn)
    await waitFor(() => {
      expect(mocks.openWorktreeDiffInEngineeringMode).toHaveBeenCalledWith(
        expect.objectContaining({
          codeDelivery: expect.objectContaining({
            worktreeId: 'wt-pipe-1',
            repoId: 'repo-1',
            branch: 'pipe-1234'
          })
        })
      )
    })

    fireEvent.click(useBtn)
    await waitFor(() => {
      expect(
        screen.getByText(
          /Put changes from 2 file\(s\) into project sample-shop\. Pelago will check for conflicts first\./i
        )
      ).toBeTruthy()
    })
    // The branch names arrive after the sentence above, once the main project was looked at.
    await waitFor(() =>
      expect(
        document.querySelector('[data-pelago-accept-code-tech-details]')?.textContent ?? ''
      ).toContain('pipe-1234 → main')
    )

    const confirmBtn = document.querySelector(
      '[data-pelago-local-merge-confirm]'
    ) as HTMLButtonElement
    await waitFor(() => expect(confirmBtn.disabled).toBe(false))
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(mocks.stageAndCommitWorktreeChanges).toHaveBeenCalledWith(
        'wt-pipe-1',
        'D:/work/sample-shop-wt-pipe-1',
        dirtyEntries,
        'Write code, test and check'
      )
      expect(mocks.runLocalBranchMergeAndCleanup).toHaveBeenCalledTimes(1)
    })

    expect(mocks.toastSuccess).toHaveBeenCalledWith('The changes are now in your project.')
    expect(mocks.getPipelineRunDiff).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(screen.queryByText('src/cart.ts')).toBeNull())
    expect(screen.getByText('Applied')).toBeTruthy()
    expect(screen.queryByText(/separate copy with these changes has been removed/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Use these changes/i })).toBeNull()
  })

  it('hides Use these changes while running, on remote targets, and does not call a removed copy applied', async () => {
    const { rerender } = render(
      <PelagoRunWorkspaceChangesCard
        run={makePipelineRun('working')}
        target={{ kind: 'local' }}
        offline={false}
        busy={false}
        onRunAction={vi.fn(async () => undefined)}
      />
    )

    await screen.findByRole('button', { name: /See the changes/i })
    expect(screen.queryByRole('button', { name: /Use these changes/i })).toBeNull()

    rerender(
      <PelagoRunWorkspaceChangesCard
        run={makePipelineRun('completed')}
        target={{ kind: 'environment', environmentId: 'env-remote-1' }}
        offline={false}
        busy={false}
        onRunAction={vi.fn(async () => undefined)}
      />
    )
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Use these changes/i })).toBeNull()
      expect(screen.queryByRole('button', { name: /See the changes/i })).toBeNull()
    })

    mocks.getPipelineRunDiff.mockResolvedValueOnce({
      kind: 'git_worktree',
      runId: 'prun_git_1',
      worktreeId: 'wt-pipe-1',
      repoId: 'repo-1',
      branch: 'pipe-1234',
      missing: true,
      changedFileCount: 0,
      addedLines: 0,
      removedLines: 0,
      files: [],
      diffPreview: ''
    })
    cleanup()
    render(
      <PelagoRunWorkspaceChangesCard
        run={makePipelineRun('completed')}
        target={{ kind: 'local' }}
        offline={false}
        busy={false}
        onRunAction={vi.fn(async () => undefined)}
      />
    )
    expect(await screen.findByText(/separate copy with these changes has been removed/)).toBeTruthy()
    expect(screen.queryByText('Applied')).toBeNull()
    expect(screen.queryByRole('button', { name: /Use these changes/i })).toBeNull()
  })
})

describe('PelagoAcceptCodeActions eligibility & merge dialog copy boundaries', () => {
  it('hides actions for remote repos and non-Git folder workspaces', () => {
    useAppStore.setState({
      repos: [
        {
          id: 'repo-remote',
          path: '/srv/app',
          displayName: 'app',
          connectionId: 'ssh-1',
          kind: 'git'
        } as never,
        {
          id: 'repo-folder',
          path: 'D:/plain',
          displayName: 'plain',
          kind: 'folder'
        } as never
      ]
    })

    const { rerender } = render(
      <PelagoAcceptCodeActions
        delivery={{ worktreeId: 'wt-r1', repoId: 'repo-remote', branch: 'feat/x' }}
        isLocal
      />
    )
    expect(screen.queryByRole('button', { name: /Use these changes/i })).toBeNull()

    rerender(
      <PelagoAcceptCodeActions
        delivery={{ worktreeId: 'wt-f1', repoId: 'repo-folder', branch: 'feat/x' }}
        isLocal
      />
    )
    expect(screen.queryByRole('button', { name: /Use these changes/i })).toBeNull()

    rerender(
      <PelagoAcceptCodeActions
        delivery={{ worktreeId: 'folder:f1', branch: 'feat/x' }}
        isLocal
      />
    )
    expect(screen.queryByRole('button', { name: /Use these changes/i })).toBeNull()
  })

  it('shows plain-language blocked reason in company mode and preserves original Engineering Mode copy verbatim', async () => {
    const targetDirtyPreview = makePreview({
      targetClean: false,
      targetDirtyCount: 2,
      canMerge: false,
      blockedCode: 'target_dirty',
      blockedReason: 'Target branch checkout "main" has 2 uncommitted change(s).'
    })
    mocks.fetchLocalBranchMergePreview.mockResolvedValue({
      ok: true,
      preview: targetDirtyPreview
    })

    const { rerender } = render(
      <PelagoLocalBranchMergeDialog
        open
        audience="company"
        worktreeId="wt-pipe-1"
        projectName="sample-shop"
        onOpenChange={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(
        screen.getByText(
          /Your main project has 2 unsaved change\(s\)\. Handle them first, then use these changes\./i
        )
      ).toBeTruthy()
    })
    expect(screen.getByRole('heading', { name: 'Use these changes' })).toBeTruthy()
    expect(
      screen.getByText(
        /Put changes from 2 file\(s\) into project sample-shop\. Pelago will check for conflicts first\./i
      )
    ).toBeTruthy()
    expect((document.querySelector('[data-pelago-local-merge-confirm]') as HTMLButtonElement).disabled).toBe(
      true
    )

    // Engineering Mode (default, no audience prop) keeps all original programmer copy unchanged.
    const conflictPreview = makePreview({
      hasConflicts: true,
      conflictFiles: ['src/cart.ts'],
      canMerge: false,
      blockedCode: 'merge_conflicts',
      blockedReason: 'Merge conflicts detected with "main" (src/cart.ts).'
    })
    mocks.fetchLocalBranchMergePreview.mockResolvedValue({
      ok: true,
      preview: conflictPreview
    })

    rerender(
      <PelagoLocalBranchMergeDialog
        open
        worktreeId="wt-pipe-1"
        defaultTargetBranch="main"
        onOpenChange={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(
        screen.getByText('Merge conflicts detected with "main". Resolve them before merging.')
      ).toBeTruthy()
    })
    expect(
      screen.getByText(
        'Pre-checks working tree cleanliness and merge conflicts before merging your isolated branch locally.'
      )
    ).toBeTruthy()
    expect(screen.getByText('Isolated branch working tree')).toBeTruthy()
    expect(screen.getByText('Target branch working tree')).toBeTruthy()
    expect(screen.getByText('Merge conflict pre-check')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Re-check/i })).toBeTruthy()

    // Verify formatLocalMergeBlockedReason covers both audiences cleanly.
    const identityT = ((_k: string, fallback: string, vars?: Record<string, string | number>) =>
      fallback.replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
        vars && name in vars ? String(vars[name]) : `{{${name}}}`
      )) as Parameters<typeof formatLocalMergeBlockedReason>[1]
    expect(formatLocalMergeBlockedReason(targetDirtyPreview, identityT, 'company')).toBe(
      'Your main project has 2 unsaved change(s). Handle them first, then use these changes.'
    )
    expect(formatLocalMergeBlockedReason(targetDirtyPreview, identityT)).toBe(
      'Target branch checkout "main" has 2 uncommitted change(s). Commit or stash them first.'
    )
  })
})
