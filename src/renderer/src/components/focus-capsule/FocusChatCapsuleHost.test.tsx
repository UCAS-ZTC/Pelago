// @vitest-environment happy-dom
// Tests for FocusChatCapsuleHost wiring: real prompt submission (zero dropped prompts) & live working pulse.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  setPelagoExperienceMode,
  setPelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import {
  getPelagoIdeAgentComposerDraft,
  resetPelagoIdeAgentSessionRegistryForTest,
  setPelagoIdeAgentSession
} from '@/pelago-shell/pelago-ide-agent-session-registry'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeDedicatedEditorWorktree,
  setPelagoIdeRightAgentOpen
} from '@/pelago-shell/pelago-ide-layout-store'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  dashboardCards: [] as Record<string, unknown>[],
  sendStructuredAgentSessionMessage: vi.fn(),
  launchPelagoIdeAgentSession: vi.fn(),
  requestNativeChatComposerFocus: vi.fn()
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: mocks.dashboardCards })
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [],
  openBotHomeTab: vi.fn(async () => true)
}))

vi.mock('@/pelago-shell/pelago-stage-geometry', () => ({
  useActiveWorktreeHasVisibleBrowserPane: () => false
}))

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

vi.mock('@/components/native-chat/composer/focus/native-chat-composer-focus-intent', () => ({
  requestNativeChatComposerFocus: (...args: unknown[]) =>
    mocks.requestNativeChatComposerFocus(...args)
}))

vi.mock(
  '@/runtime/native-chat/session-ownership/structured-agent-session-owner',
  async (importOriginal) => {
    const actual = (await importOriginal()) as Record<string, unknown>
    return {
      ...actual,
      resolveStructuredAgentSessionOwner: () => LOCAL_EXECUTION_HOST_ID,
      structuredAgentSessionTargetForHost: () => ({ kind: 'local' })
    }
  }
)

import { FocusChatCapsuleHost } from './FocusChatCapsuleHost'

const initialStoreState = useAppStore.getState()

describe('FocusChatCapsuleHost live wiring (W2-02 P1-2)', () => {
  const wtId = 'repo-1::/repo'

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.dashboardCards = []
    resetPelagoIdeAgentSessionRegistryForTest()
    useAppStore.setState(
      {
        ...initialStoreState,
        activeView: 'terminal',
        activeWorktreeId: wtId
      },
      true
    )
    setPelagoWorkspaceTier('pro')
    setPelagoExperienceMode('pro')
    setPelagoIdeDedicatedEditorWorktree(wtId, true, LOCAL_EXECUTION_HOST_ID)
    setPelagoIdeRightAgentOpen(false)
    mocks.sendStructuredAgentSessionMessage.mockReturnValue({
      outcome: Promise.resolve('recorded')
    })
    mocks.launchPelagoIdeAgentSession.mockResolvedValue({ ok: true })
  })

  afterEach(() => {
    cleanup()
    resetPelagoIdeAgentSessionRegistryForTest()
    setPelagoIdeDedicatedEditorWorktree(null, false)
    useAppStore.setState(initialStoreState, true)
  })

  it('forwards submitted prompt to live worktree IDE agent session without dropping it', async () => {
    setPelagoIdeAgentSession({
      sessionId: 'ide-live-1',
      tabId: 'ide-tab-1',
      agent: 'pelago-direct',
      title: 'Live Refactor',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: wtId
    })

    render(<FocusChatCapsuleHost />)
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI...' }))
    const input = screen.getByPlaceholderText('Ask AI about this workspace...')
    fireEvent.change(input, { target: { value: 'FOCUS_CAPSULE_PROMPT_SENT_CHECK_8842' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => {
      expect(mocks.sendStructuredAgentSessionMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: 'ide-live-1',
          text: 'FOCUS_CAPSULE_PROMPT_SENT_CHECK_8842'
        })
      )
    })
    expect(getPelagoIdeLayoutState().rightAgentOpen).toBe(true)
  })

  it('preserves prompt in right-sidebar composer draft if cold-start launch cannot run (zero dropped prompts)', async () => {
    mocks.launchPelagoIdeAgentSession.mockResolvedValue({ ok: false, message: 'No model configured' })

    render(<FocusChatCapsuleHost />)
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI...' }))
    const input = screen.getByPlaceholderText('Ask AI about this workspace...')
    fireEvent.change(input, { target: { value: 'KEEP_MY_PROMPT_OFFLINE' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => {
      expect(getPelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, wtId).draft).toContain(
        'KEEP_MY_PROMPT_OFFLINE'
      )
    })
    expect(getPelagoIdeLayoutState().rightAgentOpen).toBe(true)
  })

  it('shows live working pulse and workingLabel when an agent is working in the active worktree', () => {
    mocks.dashboardCards = [
      {
        paneKey: 'pane-1',
        worktreeId: wtId,
        bucket: 'working',
        conversationName: 'Fixing TypeScript errors',
        task: 'tsc check'
      }
    ]

    render(<FocusChatCapsuleHost />)
    expect(screen.getByTestId('focus-capsule-working-pulse')).toBeTruthy()
    expect(screen.getByText('Fixing TypeScript errors')).toBeTruthy()
  })
})
