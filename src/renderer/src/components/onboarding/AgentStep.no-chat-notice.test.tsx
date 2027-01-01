// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'

const mocks = vi.hoisted(() => ({
  settings: {
    pelagoEnabledExternalAgents: [] as TuiAgent[],
    disabledTuiAgents: ['pelago-direct'] as TuiAgent[]
  }
}))

vi.mock('@/store/index', () => ({
  useAppStore: Object.assign(
    (selector: (s: { settings: typeof mocks.settings }) => unknown) =>
      selector({ settings: mocks.settings }),
    {
      getState: () => ({
        settings: mocks.settings,
        activeView: 'terminal',
        closeModal: vi.fn(),
        closeSettingsPage: vi.fn(),
        openZtcDashboardPage: vi.fn()
      })
    }
  )
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { AgentStep } from './AgentStep'

beforeEach(() => {
  mocks.settings = {
    pelagoEnabledExternalAgents: [],
    disabledTuiAgents: ['pelago-direct']
  }
})

afterEach(cleanup)

describe('AgentStep empty chat agent notice (Y26)', () => {
  it('still renders NoChatAgentsNotice with the Connect API key / Ollama button when pelago-direct is disabled and no external CLIs are enabled', () => {
    render(
      <TooltipProvider>
        <AgentStep
          agentSurface="chat"
          selectedAgent={null}
          onSelect={vi.fn()}
          detectedSet={new Set<TuiAgent>()}
          isDetecting={false}
          chatAgents={['claude', 'codex']}
          chatDetected={[]}
        />
      </TooltipProvider>
    )

    expect(screen.getByRole('button', { name: /Connect API key \/ Ollama/i })).toBeTruthy()
    // Never emit the broken empty list sentence "Chat UI works with .".
    expect(document.body.textContent).not.toContain('Chat UI works with .')
  })
})
