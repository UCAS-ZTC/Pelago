// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  openZtcDashboardPage: vi.fn(),
  callRuntimeRpc: vi.fn(),
  bot: null as Bot | null
}))

vi.mock('@/store/index', () => {
  const state = {
    openZtcDashboardPage: (...args: unknown[]) => mocks.openZtcDashboardPage(...args)
  }
  const useAppStore = (selector: (s: typeof state) => unknown) => selector(state)
  useAppStore.getState = () => state
  return { useAppStore }
})
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mocks.callRuntimeRpc(...args)
}))
vi.mock('./bot-workspace', () => ({
  useBotForWorkspace: () => mocks.bot
}))
vi.mock('../native-chat/host-access/native-chat-host-setup', () => ({
  useNativeChatHostSetupView: () => ({
    install: null,
    signIn: null
  })
}))
vi.mock('../native-chat/media/visuals/native-chat-visual-owner', () => ({
  useNativeChatVisualOwner: () => ({ worktreeId: 'fw-1', owner: { kind: 'local' } })
}))
vi.mock('../native-chat/session/status/structured-agent-session-status-hooks', () => ({
  useStructuredAgentSessionHostExecutionPhase: () => 'idle'
}))
vi.mock('./BotSetupInstall', () => ({
  useBotSetupInstall: () => ({
    button: null,
    notice: null
  })
}))
vi.mock('./BotAvatar', () => ({
  BotAvatar: () => <span data-testid="bot-avatar" />
}))
vi.mock('../settings/navigation/open-agent-settings', () => ({
  openAgentSettingsAction: () => ({ label: 'Open Agent Settings', onClick: vi.fn() })
}))

import { BotFirstScreen } from './BotFirstScreen'

function makeDirectBot(): Bot {
  return {
    id: 'bot-direct-1',
    name: 'Chief of Staff',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'bot-direct-1',
    folderWorkspaceId: 'fw-1',
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'sess-1',
    createdAt: 1,
    updatedAt: 1
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.bot = makeDirectBot()
})

afterEach(() => {
  cleanup()
})

describe('[R1-35] BotFirstScreen Pelago Direct modelNotSelected recovery UX', () => {
  it('shows localized Pelago Direct setup guidance without sign-in wording and navigates to Model Routing Center', () => {
    render(
      <BotFirstScreen
        isVisible
        firstScreen={{
          phase: 'failed',
          turn: [],
          refused: {
            reason: 'Pelago Direct has no model selected. Check your Pelago Direct sign-in.',
            kind: 'modelNotSelected'
          }
        }}
      />
    )

    expect(screen.queryByText(/sign-in|sign in/i)).toBeNull()
    expect(screen.getAllByText(/Model Routing Center/i).length).toBeGreaterThanOrEqual(2)

    const cta = document.querySelector('[data-pelago-open-model-routing-cta]') as HTMLButtonElement
    expect(cta).not.toBeNull()
    fireEvent.click(cta)
    expect(mocks.openZtcDashboardPage).toHaveBeenCalledWith('shared', { sharedTab: 'models' })
  })

  it('falls back cleanly when a legacy English modelNotSelected string arrives without failureKind', () => {
    render(
      <BotFirstScreen
        isVisible
        firstScreen={{
          phase: 'failed',
          turn: [],
          refused: {
            reason: 'Pelago Direct has no model selected — check your Pelago Direct sign-in.'
          }
        }}
      />
    )

    expect(screen.queryByText(/sign-in|sign in/i)).toBeNull()
    expect(document.querySelector('[data-pelago-open-model-routing-cta]')).not.toBeNull()
  })
})
