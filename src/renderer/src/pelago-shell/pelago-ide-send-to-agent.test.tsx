// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import {
  getPelagoIdeAgentComposerDraft,
  resetPelagoIdeAgentSessionRegistryForTest,
  setPelagoIdeAgentSession
} from './pelago-ide-agent-session-registry'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeBottomOpen,
  setPelagoIdeBottomTab,
  setPelagoIdeDedicatedEditorWorktree,
  setPelagoIdeRightAgentOpen,
  subscribePelagoIdeNarrowSheetRequests
} from './pelago-ide-layout-store'

const mocks = vi.hoisted(() => ({
  appendQuoteToChatDraft: vi.fn(),
  requestNativeChatComposerFocus: vi.fn(),
  sendStructuredAgentSessionMessage: vi.fn(),
  launchPelagoIdeAgentSession: vi.fn(),
  launchAgentInNewTabWithOutcome: vi.fn(),
  resolveDefaultAgentForWorktreeNewTab: vi.fn()
}))

vi.mock('@/components/native-chat/drafts/native-chat-selection-quote-draft', () => ({
  appendQuoteToChatDraft: (...args: unknown[]) => mocks.appendQuoteToChatDraft(...args)
}))
vi.mock('@/components/native-chat/composer/focus/native-chat-composer-focus-intent', async (orig) => {
  const actual = await orig<Record<string, unknown>>()
  return {
    ...actual,
    requestNativeChatComposerFocus: (...args: unknown[]) =>
      mocks.requestNativeChatComposerFocus(...args)
  }
})
vi.mock(
  '@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender',
  () => ({
    sendStructuredAgentSessionMessage: (...args: unknown[]) =>
      mocks.sendStructuredAgentSessionMessage(...args)
  })
)
vi.mock('@/pelago-shell/pelago-ide-agent-session-launch', () => ({
  launchPelagoIdeAgentSession: (...args: unknown[]) => mocks.launchPelagoIdeAgentSession(...args)
}))
vi.mock('@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab', () => ({
  launchAgentInNewTabWithOutcome: (...args: unknown[]) =>
    mocks.launchAgentInNewTabWithOutcome(...args)
}))
vi.mock('@/lib/agent-session/launch/shortcuts/agent-tab-shortcuts', () => ({
  resolveDefaultAgentForWorktreeNewTab: (...args: unknown[]) =>
    mocks.resolveDefaultAgentForWorktreeNewTab(...args)
}))
vi.mock('@/components/agent/launch-menu/AgentMenuItems', () => ({
  QuickLaunchAgentMenuItems: () => <div data-testid="mock-quick-launch" />
}))
vi.mock('sonner', () => ({
  toast: {
    loading: vi.fn(() => 'toast-1'),
    success: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    message: vi.fn(),
    dismiss: vi.fn()
  }
}))

import { ReviewNotesSendMenuContent } from '@/components/editor/review-note-delivery/ReviewNotesSendMenuContent'
import { explainCommitWithDefaultAgent } from '@/components/right-sidebar/source-control/sync/explain-commit-with-agent'
import { launchAgentTabShortcut } from '@/components/terminal/keyboard-shortcuts/agent-tab-shortcut-launch'
import { openNewTerminalTabInWorkspace } from '@/store/terminals/tabs/creation/terminal-active-workspace-creation'

const initialStoreState = useAppStore.getState()

describe('ReviewNotesSendMenuContent right-sidebar IDE Agent integration (Item 5)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetPelagoIdeAgentSessionRegistryForTest()
    useAppStore.setState(initialStoreState, true)
    setPelagoIdeDedicatedEditorWorktree(null, false)
    setPelagoIdeRightAgentOpen(false)
    setPelagoIdeBottomOpen(false)
    setPelagoIdeBottomTab('ports')
    mocks.sendStructuredAgentSessionMessage.mockReturnValue({
      outcome: Promise.resolve('recorded')
    })
    mocks.launchPelagoIdeAgentSession.mockResolvedValue({ ok: true })
    mocks.launchAgentInNewTabWithOutcome.mockReturnValue({
      surface: { kind: 'local-chat', tabId: 'tab-new' },
      pasteDraftAfterLaunch: false
    })
  })

  afterEach(() => {
    cleanup()
    setPelagoIdeDedicatedEditorWorktree(null, false)
    resetPelagoIdeAgentSessionRegistryForTest()
    useAppStore.setState(initialStoreState, true)
  })

  it('lists the active right-sidebar PelagoIdeAgentPanel session at the top and routes add-to-chat & send directly to it', async () => {
    const wtId = 'repo-1::/repo'
    setPelagoIdeAgentSession({
      sessionId: 'ide-sess-1',
      tabId: 'ide-tab-1',
      agent: 'pelago-direct',
      title: 'Sidebar Refactor',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: wtId
    })

    // 1) Add-to-chat mode drops quote into right-sidebar NativeChatView composer and opens panel.
    const { rerender } = render(
      <TooltipProvider>
        <DropdownMenu open>
          <DropdownMenuContent>
            <ReviewNotesSendMenuContent
              worktreeId={wtId}
              groupId={wtId}
              prompt="> src/a.ts:1-3"
              mode="add-to-chat"
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </TooltipProvider>
    )

    const ideItem = screen.getByText('Sidebar Refactor')
    expect(ideItem).toBeTruthy()
    fireEvent.click(ideItem)

    expect(mocks.appendQuoteToChatDraft).toHaveBeenCalledWith(
      expect.stringContaining('ide-sess-1'),
      '> src/a.ts:1-3'
    )
    expect(getPelagoIdeLayoutState().rightAgentOpen).toBe(true)
    expect(mocks.requestNativeChatComposerFocus).toHaveBeenCalledWith('ide-tab-1')

    // 2) Send mode delivers diff review notes straight to the right-sidebar IDE agent session.
    setPelagoIdeRightAgentOpen(false)
    const onDelivered = vi.fn()
    rerender(
      <TooltipProvider>
        <DropdownMenu open>
          <DropdownMenuContent>
            <ReviewNotesSendMenuContent
              worktreeId={wtId}
              groupId={wtId}
              prompt="Please fix the null check in src/a.ts"
              mode="send"
              onPromptDelivered={onDelivered}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </TooltipProvider>
    )

    fireEvent.click(screen.getByText('Sidebar Refactor'))

    await waitFor(() => {
      expect(mocks.sendStructuredAgentSessionMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: 'ide-sess-1',
          text: 'Please fix the null check in src/a.ts'
        })
      )
      expect(onDelivered).toHaveBeenCalledTimes(1)
    })
    expect(getPelagoIdeLayoutState().rightAgentOpen).toBe(true)
  })

  it('[P1-22] exposes cold-start right-sidebar Coding Assistant in Engineering Mode, fills draft / launches session, and triggers narrow right sheet', async () => {
    const wtId = 'repo-1::/repo'
    setPelagoIdeDedicatedEditorWorktree(wtId, true, LOCAL_EXECUTION_HOST_ID)
    const narrowSides: ('left' | 'right' | null)[] = []
    const unsub = subscribePelagoIdeNarrowSheetRequests((side) => narrowSides.push(side))
    try {
      const { rerender } = render(
        <TooltipProvider>
          <DropdownMenu open>
            <DropdownMenuContent>
              <ReviewNotesSendMenuContent
                worktreeId={wtId}
                groupId={wtId}
                prompt="> src/b.ts:10-12"
                mode="add-to-chat"
              />
            </DropdownMenuContent>
          </DropdownMenu>
        </TooltipProvider>
      )

      const coldStartItem = screen.getByText('AI Coding Agent')
      expect(coldStartItem).toBeTruthy()
      fireEvent.click(coldStartItem)

      expect(getPelagoIdeLayoutState().rightAgentOpen).toBe(true)
      expect(narrowSides).toEqual(['right'])
      expect(getPelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, wtId).draft).toContain(
        '> src/b.ts:10-12'
      )

      // Cold-start send mode launches a new right-sidebar Coding Assistant session directly.
      setPelagoIdeRightAgentOpen(false)
      const onDelivered = vi.fn()
      rerender(
        <TooltipProvider>
          <DropdownMenu open>
            <DropdownMenuContent>
              <ReviewNotesSendMenuContent
                worktreeId={wtId}
                groupId={wtId}
                prompt="Fix edge case in src/b.ts"
                mode="send"
                onPromptDelivered={onDelivered}
              />
            </DropdownMenuContent>
          </DropdownMenu>
        </TooltipProvider>
      )

      fireEvent.click(screen.getByText('AI Coding Agent'))

      await waitFor(() => {
        expect(mocks.launchPelagoIdeAgentSession).toHaveBeenCalledWith(
          expect.objectContaining({
            worktreeId: wtId,
            agent: 'pelago-direct',
            prompt: 'Fix edge case in src/b.ts'
          })
        )
        expect(onDelivered).toHaveBeenCalledTimes(1)
      })
      expect(getPelagoIdeLayoutState().rightAgentOpen).toBe(true)
      expect(narrowSides).toEqual(['right', 'right'])
    } finally {
      unsub()
    }
  })

  it('[P1-22] reveals collapsed Engineering Mode bottom dock from explain-commit, agent shortcut, and new terminal tab creation', async () => {
    const wtId = 'folder:/tmp/proj'
    setPelagoIdeDedicatedEditorWorktree(wtId, true, LOCAL_EXECUTION_HOST_ID)
    useAppStore.setState({
      activeWorktreeId: wtId,
      activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID
    })

    // 1) Explain commit with agent reveals collapsed bottom dock on Terminal tab.
    setPelagoIdeBottomOpen(false)
    setPelagoIdeBottomTab('ports')
    mocks.resolveDefaultAgentForWorktreeNewTab.mockResolvedValue('pelago-direct')
    await explainCommitWithDefaultAgent(wtId, {
      id: 'abc1234',
      displayId: 'abc1234',
      subject: 'fix: handle null'
    } as never)
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('terminal')

    // 2) Agent tab keyboard shortcut reveals collapsed bottom dock.
    setPelagoIdeBottomOpen(false)
    setPelagoIdeBottomTab('checks')
    launchAgentTabShortcut(wtId, { agent: 'pelago-direct', pendingAgent: undefined }, () => true)
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('terminal')

    // 3) Opening a new terminal tab reveals collapsed bottom dock.
    setPelagoIdeBottomOpen(false)
    setPelagoIdeBottomTab('ports')
    await openNewTerminalTabInWorkspace(useAppStore.getState, wtId)
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('terminal')
  })
})
