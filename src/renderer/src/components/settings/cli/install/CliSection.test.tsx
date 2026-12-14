// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { AgentSkillSetupPanel } from '../../../skills/setup/AgentSkillSetupPanel'
import { CliSection } from './CliSection'

const mocks = vi.hoisted(() => ({
  getInstallStatus: vi.fn(),
  installCli: vi.fn(),
  removeCli: vi.fn(),
  useInstalledAgentSkill: vi.fn(),
  useBundledSkillInstallAction: vi.fn(),
  useBundledSkillInstall: vi.fn(),
  syncSurfacesAfterAgentSkillRecheck: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn()
  }
}))

vi.mock('@/hooks/skills/discovery/useInstalledAgentSkills', () => ({
  GLOBAL_AGENT_SKILL_SOURCE_KINDS: ['global'],
  useInstalledAgentSkill: (...args: unknown[]) => mocks.useInstalledAgentSkill(...args)
}))

vi.mock('@/hooks/skills/installation/use-bundled-skill-install-action', () => ({
  useBundledSkillInstallAction: (...args: unknown[]) => mocks.useBundledSkillInstallAction(...args)
}))

vi.mock('@/hooks/skills/installation/use-bundled-skill-install', () => ({
  bundledSkillInstallNeedsAttention: () => false,
  useBundledSkillInstall: (...args: unknown[]) => mocks.useBundledSkillInstall(...args)
}))

vi.mock('../../../skills/setup/agent-skill-recheck-surface-sync', () => ({
  recheckSurfacesAfterAgentSkillInstall: vi.fn(),
  syncSurfacesAfterAgentSkillRecheck: (...args: unknown[]) =>
    mocks.syncSurfacesAfterAgentSkillRecheck(...args)
}))

vi.mock('./WslCliRegistration', () => ({
  WslCliRegistration: () => null
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getInstallStatus.mockResolvedValue({
    platform: 'win32',
    commandName: 'pelago',
    commandPath: 'C:\\Program Files\\Pelago\\resources\\bin\\pelago.exe',
    pathDirectory: 'C:\\Program Files\\Pelago\\resources\\bin',
    pathConfigured: true,
    launcherPath: 'C:\\Program Files\\Pelago\\resources\\bin\\pelago.exe',
    installMethod: 'wrapper',
    supported: true,
    state: 'installed',
    currentTarget: 'C:\\Program Files\\Pelago\\resources\\bin\\pelago.exe',
    unsupportedReason: null,
    detail: 'Registered at C:\\Program Files\\Pelago\\resources\\bin\\pelago.exe.'
  })
  mocks.useInstalledAgentSkill.mockReturnValue({
    installed: true,
    loading: false,
    error: null,
    refresh: vi.fn().mockResolvedValue(undefined)
  })
  mocks.useBundledSkillInstallAction.mockReturnValue({
    kind: 'none',
    plan: null
  })
  mocks.useBundledSkillInstall.mockReturnValue({
    state: { kind: 'idle' },
    ready: true,
    install: vi.fn().mockResolvedValue(undefined)
  })
  Object.defineProperty(window, 'api', {
    configurable: true,
    writable: true,
    value: {
      cli: {
        getInstallStatus: mocks.getInstallStatus,
        install: mocks.installCli,
        remove: mocks.removeCli
      },
      shell: {
        openPath: vi.fn()
      }
    }
  })
})

afterEach(() => {
  cleanup()
})

describe('CliSection Pelago CLI polish', () => {
  it('shows pelago in other terminals and hides the external-CLI skill row when no external agents are enabled', async () => {
    const settings = {
      ...getDefaultSettings('/Users/test'),
      pelagoEnabledExternalAgents: []
    }
    render(<CliSection currentPlatform="win32" settings={settings} />)

    expect(await screen.findByText('pelago in other terminals')).toBeTruthy()
    expect(screen.queryByText('Pelago skill for agents')).toBeNull()
    expect(mocks.useInstalledAgentSkill).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ enabled: false })
    )
  })

  it('shows the external-CLI skill row with an Installed badge when external agents are enabled', async () => {
    const settings = {
      ...getDefaultSettings('/Users/test'),
      pelagoEnabledExternalAgents: ['claude' as const]
    }
    render(<CliSection currentPlatform="win32" settings={settings} />)

    expect(await screen.findByText('Pelago skill for agents')).toBeTruthy()
    expect(screen.getByText('Installed')).toBeTruthy()
    expect(mocks.useInstalledAgentSkill).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ enabled: true })
    )
  })
})

describe('AgentSkillSetupPanel row state & re-check feedback', () => {
  it('renders an Installed pill in row variant when action is none and shows a toast after Re-check', async () => {
    const onRecheck = vi.fn().mockResolvedValue(undefined)
    render(
      <AgentSkillSetupPanel
        variant="row"
        title="Pelago skill for agents"
        description="Enables agents to use Pelago workspace commands."
        skillNames={['orca-cli']}
        target={{ kind: 'local' }}
        terminalRuntime={{ runtime: 'host', label: 'Windows' }}
        installed={true}
        loading={false}
        error={null}
        onRecheck={onRecheck}
        freshnessSkillName="orca-cli"
      />
    )

    expect(screen.getByText('Installed')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Re-check' }))

    await waitFor(() => expect(onRecheck).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Skill status re-checked.')
    )
    expect(mocks.syncSurfacesAfterAgentSkillRecheck).toHaveBeenCalledWith('orca-cli')
  })
})
