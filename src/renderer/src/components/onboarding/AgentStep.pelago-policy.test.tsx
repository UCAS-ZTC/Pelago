// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'

const mocks = vi.hoisted(() => ({
  settings: {
    pelagoEnabledExternalAgents: [] as TuiAgent[],
    disabledTuiAgents: [] as TuiAgent[]
  } as Record<string, unknown> | null
}))

vi.mock('@/store/index', () => ({
  useAppStore: (selector: (s: { settings: typeof mocks.settings }) => unknown) =>
    selector({ settings: mocks.settings })
}))
vi.mock('@/lib/browser/navigation/app-http-link-open', () => ({
  openAppHttpLink: vi.fn()
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { AgentStep } from './AgentStep'
import { resolveWelcomeDefaultBotAgent } from '../ztc-dashboard/pelago-welcome-default-agent'
import { PelagoWelcomeEnvironmentStep } from '../ztc-dashboard/PelagoWelcomeEnvironmentStep'

describe('AgentStep Plan A gating and Pelago branding', () => {
  beforeEach(() => {
    mocks.settings = { pelagoEnabledExternalAgents: [], disabledTuiAgents: [] }
  })

  afterEach(cleanup)

  it('filters out unenabled external agents from getAgentCatalog when pelagoEnabledExternalAgents is empty', () => {
    render(
      <AgentStep
        selectedAgent="pelago-direct"
        onSelect={vi.fn()}
        detectedSet={new Set<TuiAgent>(['claude', 'codex', 'cursor'])}
        isDetecting={false}
      />
    )
    expect(screen.queryByRole('button', { name: /Claude Code/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Cursor/i })).toBeNull()
    expect(screen.getByRole('button', { name: /Pelago Direct/i })).toBeTruthy()
  })

  it('uses Pelago branding for uninstalled enabled external agents', () => {
    mocks.settings = { pelagoEnabledExternalAgents: ['claude'], disabledTuiAgents: [] }
    render(
      <AgentStep
        selectedAgent="claude"
        onSelect={vi.fn()}
        detectedSet={new Set<TuiAgent>()}
        isDetecting={false}
      />
    )
    expect(screen.getByText(/Pelago will set it as your default/i)).toBeTruthy()
    expect(screen.queryByText(/Orca will set it as your default/i)).toBeNull()
  })

  it('[Bug #8] treats built-in Pelago Direct as a ready Chat UI agent and never renders an empty "Chat UI works with ." notice', () => {
    render(
      <TooltipProvider>
        <AgentStep
          agentSurface="chat"
          selectedAgent="pelago-direct"
          onSelect={vi.fn()}
          detectedSet={new Set<TuiAgent>()}
          isDetecting={false}
          chatAgents={['claude', 'codex']}
          chatDetected={[]}
        />
      </TooltipProvider>
    )
    expect(screen.getByText(/Chat UI agents/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Pelago Direct/i })).toBeTruthy()
    expect(screen.queryByText(/Chat UI works with/i)).toBeNull()
  })

  it('[Bug #14] prefers pelago-direct in Welcome defaultBotAgent, honors explicit defaultTuiAgent, and avoids misleading "0 ready" when Model Fabric is ready', () => {
    expect(
      resolveWelcomeDefaultBotAgent(['claude'], {
        defaultTuiAgent: null,
        pelagoEnabledExternalAgents: ['claude']
      })
    ).toBe('pelago-direct')

    expect(
      resolveWelcomeDefaultBotAgent(['claude'], {
        defaultTuiAgent: 'claude',
        pelagoEnabledExternalAgents: ['claude']
      })
    ).toBe('claude')

    expect(
      resolveWelcomeDefaultBotAgent([], {
        defaultTuiAgent: 'claude',
        pelagoEnabledExternalAgents: []
      })
    ).toBe('pelago-direct')

    render(
      <PelagoWelcomeEnvironmentStep
        detectedAgents={[]}
        detectingAgents={false}
        detectionFailed={false}
        onRetryDetect={vi.fn()}
        uiLanguage="en"
        onSelectLanguage={vi.fn()}
        focus="both"
        onSelectFocus={vi.fn()}
        hasReadyFabric
      />
    )
    expect(screen.getByText('1 ready')).toBeTruthy()
    expect(screen.queryByText('0 ready')).toBeNull()
    expect(screen.queryByText(/No coding CLI detected on PATH/i)).toBeNull()
  })
})
