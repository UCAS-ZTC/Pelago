// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { ActiveSettingsSectionProvider } from '../section-layout/SettingsSection'
import { renderLinearSettingsSection } from './settings-capability-section-renderers'

vi.mock('../accounts/AccountsPane', () => ({ AccountsPane: () => null }))
vi.mock('../agents/AgentsPane', () => ({ AgentsPane: () => null }))
vi.mock('../models/ModelsSettingsPane', () => ({ ModelsSettingsPane: () => null }))
vi.mock('../agents/surfaces/AgentDefaultSurfaceSection', () => ({ AgentDefaultSurfaceSection: () => null }))
vi.mock('../computer-use/ComputerUsePane', () => ({ ComputerUsePane: () => null }))
vi.mock('../orchestration/OrchestrationPane', () => ({ OrchestrationPane: () => null }))
vi.mock('../voice/VoicePane', () => ({ VoicePane: () => null }))
vi.mock('../mcp-servers/McpServersSettings', () => ({ McpServersSettings: () => null }))
vi.mock('../skills/linear/LinearAgentSkillPane', () => ({
  LinearAgentSkillPane: () => <div data-testid="linear-skill-pane">Linear Skill Pane</div>
}))

const initialState = useAppStore.getState()

function makeContext(linearConnected: boolean) {
  return {
    model: { linearConnected },
    navigation: {
      getSectionSearchEntries: () => []
    },
    view: {
      isSectionMounted: () => true
    }
  } as never
}

describe('renderLinearSettingsSection', () => {
  beforeEach(() => {
    useAppStore.setState(initialState, true)
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialState, true)
  })

  it('renders a non-blank setup guidance card with Pelago copy when Linear is disconnected', () => {
    const openSettingsTarget = vi.fn()
    const openSettingsPage = vi.fn()
    const openZtcDashboardPage = vi.fn()
    useAppStore.setState({ openSettingsTarget, openSettingsPage, openZtcDashboardPage })

    const section = renderLinearSettingsSection(makeContext(false))
    expect(section).not.toBeNull()
    render(<ActiveSettingsSectionProvider value="linear">{section}</ActiveSettingsSectionProvider>)

    expect(document.querySelector('[data-pelago-linear-setup-card]')).not.toBeNull()
    expect(screen.getByText(/Connect Linear to enable the Linear skill/i)).toBeTruthy()
    expect(screen.queryByText(/Orca/i)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Connect Linear/i }))
    expect(openZtcDashboardPage).toHaveBeenCalledWith('shared', { sharedTab: 'tools' })

    fireEvent.click(screen.getByRole('button', { name: /Task sources/i }))
    expect(openSettingsTarget).toHaveBeenCalledWith({ pane: 'tasks', repoId: null })
  })

  it('renders LinearAgentSkillPane when Linear is connected', () => {
    const section = renderLinearSettingsSection(makeContext(true))
    render(<ActiveSettingsSectionProvider value="linear">{section}</ActiveSettingsSectionProvider>)
    expect(screen.getByTestId('linear-skill-pane')).toBeTruthy()
  })
})
