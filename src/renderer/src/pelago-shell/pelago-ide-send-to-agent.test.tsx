// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import {
  resetPelagoIdeAgentSessionRegistryForTest,
  setPelagoIdeAgentSession
} from './pelago-ide-agent-session-registry'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeRightAgentOpen
} from './pelago-ide-layout-store'

const mocks = vi.hoisted(() => ({
  appendQuoteToChatDraft: vi.fn(),
  requestNativeChatComposerFocus: vi.fn(),
  sendStructuredAgentSessionMessage: vi.fn()
}))

vi.mock('@/components/native-chat/drafts/native-chat-selection-quote-draft', () => ({
  appendQuoteToChatDraft: (...args: unknown[]) => mocks.appendQuoteToChatDraft(...args)
}))
vi.mock('@/components/native-chat/composer/focus/native-chat-composer-focus-intent', () => ({
  requestNativeChatComposerFocus: (...args: unknown[]) =>
    mocks.requestNativeChatComposerFocus(...args)
}))
vi.mock(
  '@/components/native-chat/session/structured/delivery/structured-agent-session-message-sender',
  () => ({
    sendStructuredAgentSessionMessage: (...args: unknown[]) =>
      mocks.sendStructuredAgentSessionMessage(...args)
  })
)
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

const initialStoreState = useAppStore.getState()

describe('ReviewNotesSendMenuContent right-sidebar IDE Agent integration (Item 5)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetPelagoIdeAgentSessionRegistryForTest()
    useAppStore.setState(initialStoreState, true)
    setPelagoIdeRightAgentOpen(false)
    mocks.sendStructuredAgentSessionMessage.mockReturnValue({
      outcome: Promise.resolve('recorded')
    })
  })

  afterEach(() => {
    cleanup()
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
})
