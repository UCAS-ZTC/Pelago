// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { ZtcCardAction } from '../../../../shared/ztc-cards/ztc-card-types'

const mocks = vi.hoisted(() => ({
  openBotHomeTab: vi.fn(),
  updateBot: vi.fn(),
  dispatchPelagoDelegation: vi.fn(),
  actOnPelagoDelegationRpc: vi.fn(),
  openWorktreeDiffInEngineeringMode: vi.fn(),
  activateWorktreeFromSidebar: vi.fn(),
  executeZtcCardAction: vi.fn(),
  callRuntimeRpc: vi.fn(),
  removeWorktree: vi.fn(),
  fetchWorktrees: vi.fn(),
  setGitStatus: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastWarning: vi.fn(),
  toastInfo: vi.fn(),
  storeState: {
    openModal: vi.fn(),
    activeWorktreeId: 'wt-feat' as string | null,
    worktreesByRepo: {} as Record<string, unknown[]>,
    repos: [] as unknown[],
    removeWorktree: vi.fn(),
    fetchWorktrees: vi.fn(),
    setGitStatus: vi.fn()
  }
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
    warning: (...args: unknown[]) => mocks.toastWarning(...args),
    info: (...args: unknown[]) => mocks.toastInfo(...args)
  }
}))
vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: (...args: unknown[]) => mocks.openBotHomeTab(...args),
  updateBot: (...args: unknown[]) => mocks.updateBot(...args)
}))
vi.mock('../pelago-org/pelago-org-client', () => ({
  dispatchPelagoDelegation: (...args: unknown[]) => mocks.dispatchPelagoDelegation(...args),
  actOnPelagoDelegationRpc: (...args: unknown[]) => mocks.actOnPelagoDelegationRpc(...args)
}))
vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  dispatchPelagoDelegation: (...args: unknown[]) => mocks.dispatchPelagoDelegation(...args),
  actOnPelagoDelegationRpc: (...args: unknown[]) => mocks.actOnPelagoDelegationRpc(...args)
}))
vi.mock('../pelago-org/pelago-org-display', () => ({
  usePelagoOrgTerminology: () => ({ chiefLabel: 'Chief of Staff' })
}))
vi.mock('@/pelago-shell/pelago-topbar-context', () => ({
  usePelagoTopBarMounted: () => true
}))
vi.mock('@/pelago-shell/pelago-engineering-review-jump', () => ({
  openWorktreeDiffInEngineeringMode: (...args: unknown[]) =>
    mocks.openWorktreeDiffInEngineeringMode(...args)
}))
vi.mock('@/lib/workspace/activation/sidebar-worktree-activation', () => ({
  activateWorktreeFromSidebar: (...args: unknown[]) =>
    mocks.activateWorktreeFromSidebar(...args)
}))
vi.mock('./ztc-cards-client', () => ({
  executeZtcCardAction: (...args: unknown[]) => mocks.executeZtcCardAction(...args)
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mocks.callRuntimeRpc(...args)
}))
vi.mock('@/store/index', () => {
  const useAppStore = (selector: (s: typeof mocks.storeState) => unknown) =>
    selector(mocks.storeState)
  useAppStore.getState = () => mocks.storeState
  return { useAppStore }
})

import { PelagoLocalBranchMergeButton } from '@/pelago-shell/PelagoLocalBranchMergeButton'
import { PelagoAskChiefBar } from './PelagoAskChiefBar'
import { ZtcCardActionButtons } from './ZtcCardActionButtons'

function makeChief(): Bot {
  return {
    id: 'bot-chief',
    name: 'Atlas',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'bot-chief',
    folderWorkspaceId: 'fw-chief',
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'sess-chief',
    createdAt: 1,
    updatedAt: 1
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  mocks.storeState.activeWorktreeId = 'wt-feat'
  mocks.storeState.removeWorktree = mocks.removeWorktree
  mocks.storeState.fetchWorktrees = mocks.fetchWorktrees
  mocks.storeState.setGitStatus = mocks.setGitStatus
  mocks.fetchWorktrees.mockResolvedValue(undefined)
  mocks.activateWorktreeFromSidebar.mockResolvedValue(undefined)
  mocks.storeState.repos = [{ id: 'repo-1', path: 'D:/demo', displayName: 'demo' }]
  mocks.storeState.worktreesByRepo = {
    'repo-1': [
      {
        id: 'wt-main',
        repoId: 'repo-1',
        branch: 'main',
        isMainWorktree: true,
        hostId: LOCAL_EXECUTION_HOST_ID
      },
      {
        id: 'wt-feat',
        repoId: 'repo-1',
        branch: 'feat/r3-1',
        isMainWorktree: false,
        hostId: LOCAL_EXECUTION_HOST_ID
      },
      {
        id: 'wt-remote',
        repoId: 'repo-1',
        branch: 'feat/remote',
        isMainWorktree: false,
        hostId: 'remote:host-b'
      }
    ]
  }
})

afterEach(() => {
  cleanup()
})

describe('R3-1 Home Ask Chief, Briefing Actions & Local Branch Merge UI', () => {
  it('defaults Ask Chief to Assign Task with multi-line textarea, mode hint, and quick-action mode switching', async () => {
    mocks.dispatchPelagoDelegation.mockResolvedValue({ delegationId: 'del-1' })
    const onDispatched = vi.fn(async () => undefined)
    render(
      <PelagoAskChiefBar
        chiefBot={makeChief()}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={onDispatched}
      />
    )

    const dispatchTab = screen.getByRole('button', { name: /Assign Task/i, pressed: true })
    expect(dispatchTab.getAttribute('data-pelago-ask-mode')).toBe('dispatch')
    expect(screen.getByText(/Creates a live Home Briefing progress card/i)).toBeTruthy()

    const textarea = screen.getByLabelText(/Directive for Chief of Staff/i)
    expect(textarea.tagName).toBe('TEXTAREA')

    // Click quick-chat pill -> switches to chat mode
    fireEvent.click(screen.getByRole('button', { name: /Quick Q&A: team status/i }))
    expect(screen.getByRole('button', { name: /Direct Chat/i, pressed: true })).toBeTruthy()

    // Typing a multi-line directive in Direct Chat suggests switching back to Assign Task
    fireEvent.change(textarea, { target: { value: '第一行需求\n第二行测试要求' } })
    const switchBtn = screen.getByRole('button', { name: /Switch to Assign Task/i })
    fireEvent.click(switchBtn)
    expect(screen.getByRole('button', { name: /Assign Task/i, pressed: true })).toBeTruthy()

    // Submit dispatches a tracked delegation via distinct "Dispatch Task" button
    fireEvent.click(screen.getByRole('button', { name: /Dispatch Task/i }))
    await waitFor(() => {
      expect(mocks.dispatchPelagoDelegation).toHaveBeenCalledWith(
        expect.objectContaining({
          toBot: 'bot-chief',
          body: '第一行需求\n第二行测试要求'
        }),
        { kind: 'local' }
      )
      expect(onDispatched).toHaveBeenCalled()
    })
  })

  it('renders Briefing card Review in Engineering, Accept Delivery, and Request Rework controls', async () => {
    mocks.openWorktreeDiffInEngineeringMode.mockResolvedValue(true)
    mocks.actOnPelagoDelegationRpc.mockResolvedValue({ delegationId: 'del-root', status: 'accepted' })

    const actions: ZtcCardAction[] = [
      {
        id: 'review-code-engineering',
        label: 'Review in Engineering',
        variant: 'default',
        kind: 'review_worktree',
        worktreeId: 'wt-feat',
        repoId: 'repo-1',
        branch: 'feat/r3-1',
        baseRef: 'main',
        botId: 'bot-chief'
      },
      {
        id: 'accept-delegation',
        label: 'Accept Delivery',
        variant: 'secondary',
        kind: 'delegation_decision',
        delegationId: 'del-root',
        decision: 'accept'
      },
      {
        id: 'reject-delegation',
        label: 'Request Rework',
        variant: 'outline',
        kind: 'delegation_decision',
        delegationId: 'del-root',
        decision: 'reject'
      }
    ]

    const onActionCompleted = vi.fn()
    render(
      <ZtcCardActionButtons
        card={{ cardId: 'directive-del-root', ownerBotId: 'bot-chief' }}
        actions={actions}
        target={{ kind: 'local' }}
        onActionCompleted={onActionCompleted}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Review in Engineering/i }))
    await waitFor(() => {
      expect(mocks.openWorktreeDiffInEngineeringMode).toHaveBeenCalledWith(
        expect.objectContaining({
          bindBotId: 'bot-chief',
          codeDelivery: expect.objectContaining({
            worktreeId: 'wt-feat',
            repoId: 'repo-1',
            branch: 'feat/r3-1'
          })
        })
      )
    })

    fireEvent.click(screen.getByRole('button', { name: /Accept Delivery/i }))
    await waitFor(() => {
      expect(mocks.actOnPelagoDelegationRpc).toHaveBeenCalledWith(
        { delegationId: 'del-root', action: 'accept' },
        { kind: 'local' }
      )
      expect(onActionCompleted).toHaveBeenCalledTimes(1)
    })

    fireEvent.click(screen.getByRole('button', { name: /Request Rework/i }))
    const noteBox = await screen.findByPlaceholderText(/Describe what needs to be revised/i)
    const confirmRework = screen.getByRole('button', { name: /Send rework/i }) as HTMLButtonElement
    expect(confirmRework.disabled).toBe(true)
    fireEvent.change(noteBox, { target: { value: '请补充边界单测覆盖' } })
    expect(confirmRework.disabled).toBe(false)
    fireEvent.click(confirmRework)
    await waitFor(() => {
      expect(mocks.actOnPelagoDelegationRpc).toHaveBeenCalledWith(
        { delegationId: 'del-root', action: 'reject', feedback: '请补充边界单测覆盖' },
        { kind: 'local' }
      )
    })

    // Non-directive cards ignore forged review_worktree & delegation_decision actions (defense-in-depth)
    cleanup()
    render(
      <ZtcCardActionButtons
        card={{ cardId: 'spoofed-bot-card', ownerBotId: 'bot-chief' }}
        actions={actions}
        target={{ kind: 'local' }}
      />
    )
    expect(screen.queryByRole('button', { name: /Review in Engineering/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Accept Delivery/i })).toBeNull()

    // Remote host hides local Engineering Mode review button
    cleanup()
    render(
      <ZtcCardActionButtons
        card={{ cardId: 'directive-del-root', ownerBotId: 'bot-chief' }}
        actions={actions}
        target={{ kind: 'environment', environmentId: 'env-1' }}
      />
    )
    expect(screen.queryByRole('button', { name: /Review in Engineering/i })).toBeNull()
    expect(screen.getByRole('button', { name: /Accept Delivery/i })).toBeTruthy()
  })

  it('shows local branch merge button only on local isolated worktrees and blocks or confirms merge cleanly', async () => {
    const { rerender } = render(<PelagoLocalBranchMergeButton worktreeId="wt-main" />)
    expect(screen.queryByRole('button', { name: /Merge into main/i })).toBeNull()

    rerender(<PelagoLocalBranchMergeButton worktreeId="wt-remote" />)
    expect(screen.queryByRole('button', { name: /Merge into main/i })).toBeNull()

    // Conflict preview blocks confirm button
    mocks.callRuntimeRpc.mockResolvedValueOnce({
      ok: true,
      worktreeId: 'wt-feat',
      repoPath: 'D:/demo',
      sourceBranch: 'feat/r3-1',
      targetBranch: 'main',
      targetCheckoutPath: 'D:/demo',
      sourceClean: true,
      sourceDirtyCount: 0,
      targetClean: true,
      targetDirtyCount: 0,
      aheadCount: 1,
      behindCount: 1,
      changedFileCount: 1,
      addedLines: 4,
      removedLines: 2,
      files: [{ path: 'src/calc.ts', status: 'M', addedLines: 4, removedLines: 2 }],
      hasConflicts: true,
      conflictFiles: ['src/calc.ts'],
      canMerge: false,
      blockedCode: 'merge_conflicts',
      blockedReason: 'Merge conflicts detected with "main" (src/calc.ts).'
    })

    rerender(<PelagoLocalBranchMergeButton worktreeId="wt-feat" />)
    fireEvent.click(screen.getByRole('button', { name: /Merge into main/i }))

    await waitFor(() => {
      expect(screen.getByText(/Merge conflicts detected/i)).toBeTruthy()
    })
    const blockedConfirm = document.querySelector(
      '[data-pelago-local-merge-confirm]'
    ) as HTMLButtonElement
    expect(blockedConfirm.disabled).toBe(true)

    // Clean re-check enables confirm and triggers merge + worktree cleanup
    mocks.callRuntimeRpc
      .mockResolvedValueOnce({
        ok: true,
        worktreeId: 'wt-feat',
        repoPath: 'D:/demo',
        sourceBranch: 'feat/r3-1',
        targetBranch: 'main',
        targetCheckoutPath: 'D:/demo',
        sourceClean: true,
        sourceDirtyCount: 0,
        targetClean: true,
        targetDirtyCount: 0,
        aheadCount: 2,
        behindCount: 0,
        changedFileCount: 1,
        addedLines: 10,
        removedLines: 1,
        files: [{ path: 'src/calc.ts', status: 'M', addedLines: 10, removedLines: 1 }],
        hasConflicts: false,
        conflictFiles: [],
        canMerge: true
      })
      .mockResolvedValueOnce({
        ok: true,
        merged: true,
        aborted: false,
        sourceBranch: 'feat/r3-1',
        targetBranch: 'main',
        targetCheckoutPath: 'D:/demo',
        mergedCommitSha: 'abcdef1234567890',
        aheadCount: 2,
        hasConflicts: false,
        conflictFiles: []
      })
    mocks.removeWorktree.mockImplementation(async () => {
      mocks.storeState.activeWorktreeId = null
      return { ok: true }
    })

    fireEvent.click(screen.getByRole('button', { name: /Re-check/i }))
    await waitFor(() => {
      expect(blockedConfirm.disabled).toBe(false)
    })

    fireEvent.click(blockedConfirm)
    await waitFor(() => {
      expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
        { kind: 'local' },
        'git.mergeLocalBranch',
        {
          worktree: 'id:wt-feat',
          targetBranch: 'main',
          strategy: 'merge',
          keepTargetCheckedOut: true
        }
      )
      expect(mocks.removeWorktree).toHaveBeenCalledWith(
        { id: 'wt-feat', executionHostId: LOCAL_EXECUTION_HOST_ID },
        false
      )
      expect(mocks.activateWorktreeFromSidebar).toHaveBeenCalledWith(
        'wt-main',
        LOCAL_EXECUTION_HOST_ID
      )
      expect(mocks.toastSuccess).toHaveBeenCalled()
    })

    // Non-main default target branch label & detached HEAD disabled state
    mocks.storeState.worktreesByRepo = {
      'repo-1': [
        {
          id: 'wt-main',
          repoId: 'repo-1',
          branch: 'develop',
          isMainWorktree: true,
          hostId: LOCAL_EXECUTION_HOST_ID
        },
        {
          id: 'wt-feat-dev',
          repoId: 'repo-1',
          branch: 'feat/dev-fix',
          isMainWorktree: false,
          hostId: LOCAL_EXECUTION_HOST_ID
        },
        {
          id: 'wt-detached',
          repoId: 'repo-1',
          branch: '',
          isMainWorktree: false,
          hostId: LOCAL_EXECUTION_HOST_ID
        }
      ]
    }
    rerender(<PelagoLocalBranchMergeButton worktreeId="wt-feat-dev" />)
    expect(screen.getByRole('button', { name: /Merge into develop/i })).toBeTruthy()

    rerender(<PelagoLocalBranchMergeButton worktreeId="wt-detached" />)
    const detachedBtn = document.querySelector(
      '[data-pelago-local-merge-btn="wt-detached"]'
    ) as HTMLButtonElement
    expect(detachedBtn).toBeTruthy()
    expect(detachedBtn.disabled).toBe(true)
  })

  it('[R1-25] clears Ask Chief draft optimistically across Idle->Active remount and restores on RPC rejection', async () => {
    let resolveRpc: (value: unknown) => void = () => {}
    mocks.dispatchPelagoDelegation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRpc = resolve
        })
    )

    const { unmount } = render(
      <PelagoAskChiefBar
        hostId="local"
        chiefBot={makeChief()}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )

    const textarea1 = screen.getByLabelText(/Directive for Chief of Staff/i) as HTMLTextAreaElement
    fireEvent.change(textarea1, { target: { value: '生成今日运营汇总' } })
    fireEvent.click(screen.getByRole('button', { name: /Dispatch Task/i }))

    // Simulate Idle -> Active layout transition remounting a fresh PelagoAskChiefBar while RPC is still in flight.
    unmount()
    const { unmount: unmount2 } = render(
      <PelagoAskChiefBar
        hostId="local"
        chiefBot={makeChief()}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    const textarea2 = screen.getByLabelText(/Directive for Chief of Staff/i) as HTMLTextAreaElement
    expect(textarea2.value).toBe('')
    resolveRpc({ delegationId: 'del-race' })
    await waitFor(() => {
      expect(textarea2.value).toBe('')
    })
    unmount2()

    // RPC rejection restores the user's draft so work is never lost.
    mocks.dispatchPelagoDelegation.mockRejectedValueOnce(new Error('network down'))
    render(
      <PelagoAskChiefBar
        hostId="local"
        chiefBot={makeChief()}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    const textarea3 = screen.getByLabelText(/Directive for Chief of Staff/i) as HTMLTextAreaElement
    fireEvent.change(textarea3, { target: { value: '需要重试的指令' } })
    fireEvent.click(screen.getByRole('button', { name: /Dispatch Task/i }))
    await waitFor(() => {
      expect(textarea3.value).toBe('需要重试的指令')
      expect(mocks.toastError).toHaveBeenCalledWith('network down')
    })
  })

  it('[R1-50] deduplicates Ask Chief heading when chiefBot.name matches chiefLabel', () => {
    const { rerender } = render(
      <PelagoAskChiefBar
        chiefBot={{ ...makeChief(), name: 'Chief of Staff' }}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    expect(screen.getByText('Direct Chief of Staff')).toBeTruthy()
    expect(screen.queryByText(/Chief of Staff · Chief of Staff/)).toBeNull()

    rerender(
      <PelagoAskChiefBar
        chiefBot={makeChief()}
        target={{ kind: 'local' }}
        onNavigateSection={vi.fn()}
        onDispatched={vi.fn(async () => undefined)}
      />
    )
    expect(screen.getByText('Direct Chief of Staff · Atlas')).toBeTruthy()
  })
})
