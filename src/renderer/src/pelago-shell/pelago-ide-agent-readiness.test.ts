import { describe, expect, it } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type {
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../../shared/model-fabric/model-fabric-schemas'
import { isModelFabricReady, resolvePelagoIdeAvailableAgents } from './pelago-ide-agent-readiness'

function makeProvider(overrides: Partial<ModelFabricProvider> = {}): ModelFabricProvider {
  return {
    id: 'openai',
    label: 'OpenAI',
    presetId: 'openai',
    protocol: 'openai-chat',
    enabled: true,
    baseUrl: 'https://api.openai.com/v1',
    authHeaderMode: 'bearer',
    keys: [],
    models: [{ id: 'gpt-4o', enabled: true }],
    failover: { cooldownMs: 60_000, maxAttempts: 3 },
    createdAt: 0,
    updatedAt: 0,
    ...overrides
  }
}

function makeKey(enabled: boolean) {
  return {
    keyId: 'k1',
    label: 'Primary',
    maskedTail: '...1234',
    enabled,
    order: 0,
    addedAt: 0
  }
}

describe('pelago-ide-agent-readiness', () => {
  it('treats Pelago Direct as ready only when an enabled provider or route group has runnable credentials and model', () => {
    expect(isModelFabricReady([], [])).toBe(false)
    expect(isModelFabricReady([makeProvider({ keys: [] })], [])).toBe(false)
    expect(isModelFabricReady([makeProvider({ keys: [makeKey(false)] })], [])).toBe(false)
    expect(isModelFabricReady([makeProvider({ keys: [makeKey(true)] })], [])).toBe(true)
    expect(
      isModelFabricReady([makeProvider({ id: 'ollama', authHeaderMode: 'none', keys: [] })], [])
    ).toBe(true)

    const disabledModelProvider = makeProvider({
      keys: [makeKey(true)],
      models: [{ id: 'gpt-4o', enabled: false }]
    })
    const routeGroup: ModelFabricRouteGroup = {
      id: 'rg-1',
      label: 'Primary',
      enabled: true,
      strategy: 'order',
      targets: [{ providerId: 'openai', modelId: 'gpt-4o', enabled: true }],
      createdAt: 0,
      updatedAt: 0
    }
    expect(isModelFabricReady([disabledModelProvider], [routeGroup])).toBe(false)

    // Route group targeting an authenticated provider without enumerated provider.models is ready.
    const authOnlyProvider = makeProvider({ keys: [makeKey(true)], models: [] })
    expect(isModelFabricReady([authOnlyProvider], [routeGroup])).toBe(true)
  })

  it('orders installed external agents ahead of unconfigured Pelago Direct while keeping Pelago Direct first when ready', () => {
    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: ['opencode', 'cursor'],
        hostId: LOCAL_EXECUTION_HOST_ID,
        pelagoDirectReady: false,
        fabricLoading: false
      })
    ).toEqual(['opencode', 'cursor', 'pelago-direct'])

    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: ['opencode', 'cursor'],
        hostId: LOCAL_EXECUTION_HOST_ID,
        pelagoDirectReady: true,
        fabricLoading: false
      })
    ).toEqual(['pelago-direct', 'opencode', 'cursor'])

    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: [],
        hostId: LOCAL_EXECUTION_HOST_ID,
        pelagoDirectReady: false,
        fabricLoading: false
      })
    ).toEqual(['pelago-direct'])
  })

  it('hides unenabled external IDEs when pelagoEnabledExternalAgents is provided', () => {
    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: ['opencode', 'cursor', 'claude', 'codex'],
        hostId: LOCAL_EXECUTION_HOST_ID,
        pelagoDirectReady: false,
        fabricLoading: false,
        pelagoEnabledExternalAgents: []
      })
    ).toEqual(['pelago-direct'])

    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: ['opencode', 'cursor', 'claude', 'codex'],
        hostId: LOCAL_EXECUTION_HOST_ID,
        pelagoDirectReady: true,
        fabricLoading: false,
        pelagoEnabledExternalAgents: ['cursor']
      })
    ).toEqual(['pelago-direct', 'cursor'])
  })

  it('enables pelago-direct on remote SSH/runtime hosts and local WSL 2 worktrees via local Model Routing Center BYOK', () => {
    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: ['pelago-direct', 'codex', 'claude'],
        hostId: LOCAL_EXECUTION_HOST_ID,
        isWslWorktree: true,
        pelagoDirectReady: true,
        fabricLoading: false
      })
    ).toEqual(['pelago-direct', 'codex', 'claude'])

    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: [],
        hostId: LOCAL_EXECUTION_HOST_ID,
        isWslWorktree: true,
        pelagoDirectReady: true,
        fabricLoading: false
      })
    ).toEqual(['pelago-direct'])

    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: ['claude', 'codex'],
        hostId: LOCAL_EXECUTION_HOST_ID,
        isWslWorktree: true,
        pelagoDirectReady: false,
        fabricLoading: false,
        pelagoEnabledExternalAgents: []
      })
    ).toEqual(['pelago-direct'])

    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: ['pelago-direct', 'opencode'],
        hostId: 'ssh:remote-dev',
        pelagoDirectReady: true,
        fabricLoading: false
      })
    ).toEqual(['pelago-direct', 'opencode'])

    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: ['opencode'],
        hostId: 'ssh:remote-dev',
        pelagoDirectReady: false,
        fabricLoading: false,
        pelagoEnabledExternalAgents: ['opencode']
      })
    ).toEqual(['opencode', 'pelago-direct'])

    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: [],
        hostId: 'runtime:wsl-ubuntu',
        pelagoDirectReady: true,
        fabricLoading: false,
        pelagoEnabledExternalAgents: []
      })
    ).toEqual(['pelago-direct'])
  })

  it('respects explicitly disabled pelago-direct even when no external agents are enabled', () => {
    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: [],
        hostId: LOCAL_EXECUTION_HOST_ID,
        pelagoDirectReady: true,
        fabricLoading: false,
        disabledTuiAgents: ['pelago-direct'],
        pelagoEnabledExternalAgents: []
      })
    ).toEqual([])

    expect(
      resolvePelagoIdeAvailableAgents({
        detectedAgents: ['cursor', 'claude'],
        hostId: LOCAL_EXECUTION_HOST_ID,
        pelagoDirectReady: true,
        fabricLoading: false,
        disabledTuiAgents: ['pelago-direct'],
        pelagoEnabledExternalAgents: ['cursor']
      })
    ).toEqual(['cursor'])
  })
})
