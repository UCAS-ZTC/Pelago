import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'

const mocks = vi.hoisted(() => ({
  startMcpAgentFileSync: vi.fn(() => vi.fn()),
  startCodexHooks: vi.fn(),
  reconcileStartupManagedAgentHooks: vi.fn(),
  refreshInstalledOpenCodeStatusPlugins: vi.fn(),
  reconcileAgentView: vi.fn(async () => {})
}))

vi.mock('../../claude/agent-view/agent-view-service', () => ({
  getClaudeAgentViewService: () => ({ reconcile: mocks.reconcileAgentView })
}))
vi.mock('../../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({ isPackaged: () => false })
}))
vi.mock('../../codex/hooks/reconciliation/codex-hook-reconcile', () => ({
  startCodexHooks: mocks.startCodexHooks
}))
vi.mock('../../agent-hooks/installation/agent-home-login-shell', () => ({
  adoptLoginShellAgentHomes: vi.fn(async () => {})
}))
vi.mock('../../agent-hooks/installation/local-agent-cli-presence', () => ({
  hydrateAgentCliShellPath: vi.fn(async () => {})
}))
vi.mock('../../agent-hooks/installation/managed-agent-hook-startup', () => ({
  reconcileStartupManagedAgentHooks: mocks.reconcileStartupManagedAgentHooks
}))
vi.mock('../../opencode/status-hooks/opencode-status-plugin-startup-refresh', () => ({
  refreshInstalledOpenCodeStatusPlugins: mocks.refreshInstalledOpenCodeStatusPlugins
}))
vi.mock('../../mcp-servers/agent-files/mcp-agent-file-sync', () => ({
  startMcpAgentFileSync: mocks.startMcpAgentFileSync
}))

import { startOrcadManagedAgentHooks } from './orcad-managed-agent-hooks'

describe('startOrcadManagedAgentHooks MCP external-agent gate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('passes isAgentEnabled and onPolicyChanged gated by isExternalAgentVisibleInPelago into startMcpAgentFileSync', async () => {
    let settings = {
      agentStatusHooksEnabled: true,
      pelagoEnabledExternalAgents: [],
      disabledTuiAgents: []
    } as unknown as GlobalSettings
    const listeners = new Set<
      (updates: Partial<GlobalSettings>, next: GlobalSettings) => void
    >()
    const cleanups: unknown[] = []

    const handle = startOrcadManagedAgentHooks(
      {
        getSettings: () => settings,
        getBots: () => [],
        onBotsChanged: () => () => undefined,
        onSettingsChanged: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        }
      },
      vi.fn(),
      (cleanup) => cleanups.push(cleanup)
    )

    handle.readinessPublished()
    await Promise.resolve()
    await Promise.resolve()

    expect(mocks.startMcpAgentFileSync).toHaveBeenCalledTimes(1)
    const firstCall = (mocks.startMcpAgentFileSync.mock.calls as unknown[][])[0]
    const opts = firstCall?.[0] as {
      isAgentEnabled?: (agent: 'cursor' | 'grok' | 'droid') => boolean
      onPolicyChanged?: (listener: () => void) => () => void
    }
    expect(opts.isAgentEnabled).toBeTypeOf('function')
    expect(opts.onPolicyChanged).toBeTypeOf('function')

    // Default empty opt-in list blocks all external MCP file agents
    expect(opts.isAgentEnabled!('cursor')).toBe(false)
    expect(opts.isAgentEnabled!('grok')).toBe(false)

    // Policy listener fires when pelagoEnabledExternalAgents or disabledTuiAgents changes
    const policySpy = vi.fn()
    const unsubscribe = opts.onPolicyChanged!(policySpy)
    settings = {
      ...settings,
      pelagoEnabledExternalAgents: ['cursor']
    } as unknown as GlobalSettings
    for (const l of listeners) {
      l({ pelagoEnabledExternalAgents: ['cursor'] }, settings)
    }
    expect(policySpy).toHaveBeenCalledTimes(1)
    expect(opts.isAgentEnabled!('cursor')).toBe(true)
    expect(opts.isAgentEnabled!('grok')).toBe(false)

    // Unrelated setting updates do NOT trigger MCP file sync
    for (const l of listeners) {
      l({ theme: 'dark' } as Partial<GlobalSettings>, settings)
    }
    expect(policySpy).toHaveBeenCalledTimes(1)

    unsubscribe()
    for (const cleanup of cleanups) {
      if (typeof cleanup === 'function') {
        cleanup()
      }
    }
  })
})
