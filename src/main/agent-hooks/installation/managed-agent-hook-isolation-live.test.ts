import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'

const mocks = vi.hoisted(() => ({
  removeClaude: vi.fn(),
  removeCodex: vi.fn(),
  removeOpenCode: vi.fn(),
  detectLocalManagedAgentCliPresence: vi.fn(),
  refreshOpenCode: vi.fn(),
  refreshOpenCode2: vi.fn()
}))

vi.mock('./local-agent-cli-presence', () => ({
  detectLocalManagedAgentCliPresence: mocks.detectLocalManagedAgentCliPresence
}))

vi.mock('./managed-agent-hook-registry', () => ({
  MANAGED_AGENT_HOOK_INSTALLERS: [
    ['claude', vi.fn(async () => ({ agent: 'claude', state: 'installed', configPath: '', managedHooksPresent: true }))],
    ['codex', vi.fn(async () => ({ agent: 'codex', state: 'installed', configPath: '', managedHooksPresent: true }))]
  ],
  MANAGED_AGENT_HOOK_REMOVERS: [
    ['claude', mocks.removeClaude],
    ['codex', mocks.removeCodex],
    ['opencode', mocks.removeOpenCode]
  ],
  MANAGED_AGENT_HOOK_ASYNC_REMOVERS: [],
  MANAGED_AGENT_HOOK_SCRIPT_REFRESHERS: [],
  MANAGED_AGENT_HOOK_STATUS_READERS: []
}))

vi.mock('../../opencode/status-hooks/hook-service', () => ({
  openCodeHookService: { refreshInstalledPlugins: mocks.refreshOpenCode },
  openCode2HookService: { refreshInstalledPlugins: mocks.refreshOpenCode2 }
}))

import { isAgentStatusHooksEnabledForAgent } from '../../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import { registerOpenCodeStatusPluginRefresh } from '../../core-desktop/desktop-core-deferred-maintenance'
import { applyAgentStatusHooksEnabled } from './managed-agent-hook-controls'

describe('live external-agent toggle hook removal & OpenCode plugin refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.detectLocalManagedAgentCliPresence.mockResolvedValue({})
    mocks.removeClaude.mockResolvedValue({
      agent: 'claude',
      state: 'not_installed',
      configPath: '',
      managedHooksPresent: false
    })
    mocks.removeCodex.mockResolvedValue({
      agent: 'codex',
      state: 'not_installed',
      configPath: '',
      managedHooksPresent: false
    })
    mocks.removeOpenCode.mockResolvedValue({
      agent: 'opencode',
      state: 'not_installed',
      configPath: '',
      managedHooksPresent: false
    })
  })

  it('uninstalls managed hooks for external agents removed from pelagoEnabledExternalAgents', async () => {
    const settings = {
      agentStatusHooksEnabled: true,
      disabledTuiAgents: [],
      pelagoEnabledExternalAgents: ['codex'] as ('codex' | 'claude')[]
    }
    const results = await applyAgentStatusHooksEnabled(true, settings, {
      shouldContinue: (agent) => isAgentStatusHooksEnabledForAgent(settings, agent)
    })

    expect(mocks.removeClaude).toHaveBeenCalledTimes(1)
    expect(mocks.removeOpenCode).toHaveBeenCalledTimes(1)
    expect(mocks.removeCodex).not.toHaveBeenCalled()
    expect(results.find((r) => r.agent === 'claude')?.state).toBe('not_installed')
  })

  it('dynamically triggers OpenCode status plugin refresh when opencode/opencode2 is enabled live', async () => {
    let settings = {
      agentStatusHooksEnabled: true,
      disabledTuiAgents: [],
      pelagoEnabledExternalAgents: []
    } as unknown as GlobalSettings
    const listeners: ((updates: Partial<GlobalSettings>, settings: GlobalSettings) => void)[] = []

    const unsub = registerOpenCodeStatusPluginRefresh({
      getSettings: () => settings,
      onSettingsChanged: (listener) => {
        listeners.push(listener)
        return () => {}
      }
    })

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.refreshOpenCode).not.toHaveBeenCalled()
    expect(mocks.refreshOpenCode2).not.toHaveBeenCalled()

    // Live-enable opencode2 -> triggers refresh without app restart
    settings = {
      ...settings,
      pelagoEnabledExternalAgents: ['opencode2']
    } as unknown as GlobalSettings
    for (const listener of listeners) {
      listener({ pelagoEnabledExternalAgents: ['opencode2'] }, settings)
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.refreshOpenCode).not.toHaveBeenCalled()
    expect(mocks.refreshOpenCode2).toHaveBeenCalledTimes(1)

    // Live-enable opencode -> triggers refresh for opencode too
    settings = {
      ...settings,
      pelagoEnabledExternalAgents: ['opencode2', 'opencode']
    } as unknown as GlobalSettings
    for (const listener of listeners) {
      listener({ pelagoEnabledExternalAgents: ['opencode2', 'opencode'] }, settings)
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.refreshOpenCode).toHaveBeenCalledTimes(1)
    unsub()
  })
})
