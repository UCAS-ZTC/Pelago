import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-schemas'
import * as providerStoreModule from '../model-fabric/model-fabric-provider-store'
import { enforcePelagoDirectModelPolicy } from './pelago-direct-model-policy'
import {
  listPelagoDirectModelOptions,
  resolvePelagoDirectSelection
} from './pelago-direct-model-catalog'
import { PelagoDirectSession } from './pelago-direct-session-state'

function makeProvider(
  id: string,
  models: string[],
  overrides: Partial<ModelFabricProvider> = {}
): ModelFabricProvider {
  return {
    id,
    label: id.toUpperCase(),
    presetId: 'openai',
    protocol: 'openai-chat',
    enabled: true,
    baseUrl: 'https://api.example.com/v1',
    authHeaderMode: 'bearer',
    keys: [
      {
        keyId: 'k1',
        label: 'Primary',
        maskedTail: '...1234',
        enabled: true,
        order: 0,
        addedAt: 0
      }
    ],
    models: models.map((modelId) => ({ id: modelId, enabled: true })),
    failover: { cooldownMs: 60_000, maxAttempts: 3 },
    createdAt: 0,
    updatedAt: 0,
    ...overrides
  }
}

describe('pelago-direct-model-catalog global default resolution', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('prefers ready globalDefaultModelFabric (including route groups) and skips stale defaults safely', async () => {
    const providers = [
      makeProvider('openai', ['gpt-4o']),
      makeProvider('deepseek', ['deepseek-chat', 'deepseek-reasoner'])
    ]
    const routeGroups: ModelFabricRouteGroup[] = [
      {
        id: 'coding-pool',
        label: 'Coding Pool',
        enabled: true,
        strategy: 'smart',
        targets: [{ providerId: 'deepseek', modelId: 'deepseek-reasoner', enabled: true }],
        createdAt: 0,
        updatedAt: 0
      }
    ]
    vi.spyOn(providerStoreModule, 'getHostModelFabricProviderStore').mockReturnValue({
      listProviders: async () => ({ providers, routeGroups })
    } as ReturnType<typeof providerStoreModule.getHostModelFabricProviderStore>)

    const routeGroupDefault = { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: 'coding-pool' }
    const expectedGroupOptionId = `${PELAGO_ROUTE_GROUP_PROVIDER_ID}/coding-pool`
    const catalog = await listPelagoDirectModelOptions(routeGroupDefault)
    expect(catalog.defaultModelId).toBe(expectedGroupOptionId)
    expect(catalog.models.find((m) => m.id === expectedGroupOptionId)?.isDefault).toBe(true)
    expect(catalog.models.find((m) => m.id === 'openai/gpt-4o')?.isDefault).toBe(false)

    const resolvedFromGlobal = await resolvePelagoDirectSelection({
      globalDefaultModelFabric: routeGroupDefault
    })
    expect(resolvedFromGlobal).toEqual({ selection: routeGroupDefault, explicit: false })

    // Explicit bot or turn selection still outranks global default.
    const resolvedFromBot = await resolvePelagoDirectSelection({
      botModelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' },
      globalDefaultModelFabric: routeGroupDefault
    })
    expect(resolvedFromBot).toEqual({
      selection: { providerId: 'deepseek', modelId: 'deepseek-chat' },
      explicit: false
    })

    // Deleted/disabled or unlisted global default falls back gracefully to the first ready model.
    const resolvedFromStale = await resolvePelagoDirectSelection({
      globalDefaultModelFabric: { providerId: 'deleted-provider', modelId: 'missing-model' }
    })
    expect(resolvedFromStale).toEqual({
      selection: { providerId: 'openai', modelId: 'gpt-4o' },
      explicit: false
    })

    const resolvedFromUnlisted = await resolvePelagoDirectSelection({
      globalDefaultModelFabric: { providerId: 'openai', modelId: 'deleted-model-id' }
    })
    expect(resolvedFromUnlisted).toEqual({
      selection: { providerId: 'openai', modelId: 'gpt-4o' },
      explicit: false
    })
  })

  it('persists inline Pelago Direct model picks across restart/eviction, allows Bot Settings override, enforces policy, and falls back on removed models', async () => {
    const providers = [
      makeProvider('openai', ['gpt-4o', 'gpt-4o-mini'], {
        models: [
          { id: 'gpt-4o', enabled: true, tier: 'frontier' },
          { id: 'gpt-4o-mini', enabled: true, tier: 'economy' }
        ]
      }),
      makeProvider('deepseek', ['deepseek-chat', 'deepseek-reasoner'], {
        models: [
          { id: 'deepseek-chat', enabled: true, tier: 'balanced' },
          { id: 'deepseek-reasoner', enabled: true, tier: 'frontier' }
        ]
      }),
      makeProvider('anthropic', ['claude-sonnet-4'], {
        models: [{ id: 'claude-sonnet-4', enabled: true, tier: 'frontier' }]
      })
    ]
    const providerStore = {
      listProviders: async () => ({ providers, routeGroups: [] as ModelFabricRouteGroup[] })
    }
    vi.spyOn(providerStoreModule, 'getHostModelFabricProviderStore').mockReturnValue(
      providerStore as ReturnType<typeof providerStoreModule.getHostModelFabricProviderStore>
    )

    let record = {
      schemaVersion: 2,
      sessionId: 'sess-direct-persist',
      provider: 'pelago-direct',
      location: { executionHostId: 'local', workspaceId: 'fw-bot', wslDistro: null },
      launchDirectory: '/tmp/bot',
      accountHome: { variable: 'PELAGO_DIRECT_HOME', path: '/tmp/direct' },
      providerHandleChain: [],
      lease: { runtimeFence: 1, ownerProcess: null, claimStatus: 'released', provenHandleLinkId: null },
      modelFabric: { providerId: 'openai', modelId: 'gpt-4o' },
      options: {},
      createdAt: 1,
      updatedAt: 1
    } as unknown as AgentSessionRecord
    let bot = {
      id: 'bot-1',
      agent: 'pelago-direct',
      modelFabric: { providerId: 'openai', modelId: 'gpt-4o' }
    } as Bot

    const makeSession = () =>
      new PelagoDirectSession({
        sessionId: record.sessionId,
        fence: record.lease.runtimeFence,
        spawnToken: 'spawn-1',
        generation: 'gen-1',
        launchDirectory: '/tmp/bot',
        readOnlyMode: null,
        standingInstructions: null,
        sink: { appendItem: vi.fn(), publish: vi.fn() } as never,
        reads: () => ({ contextFloor: vi.fn(), visitItems: vi.fn(), cursor: vi.fn() }) as never,
        readRecord: () => record,
        readBot: () => bot,
        readGlobalDefaultModelFabric: () => ({ providerId: 'openai', modelId: 'gpt-4o-mini' }),
        onLifecycle: vi.fn(),
        initialOptions: record.options ?? {}
      })

    // 1. Initial open uses bot/record modelFabric A (openai/gpt-4o).
    const firstSession = makeSession()
    const opened1 = await firstSession.open()
    expect(opened1.reportedOptions.model).toBe('openai/gpt-4o')

    // 2. User picks model B inline -> persisted into record.options.model AND set on live session.
    record = { ...record, options: { ...record.options, model: 'deepseek/deepseek-chat' } }
    firstSession.setOption('model', 'deepseek/deepseek-chat')
    expect(firstSession.selected.get('model')).toBe('deepseek/deepseek-chat')

    // 3. App restarts / session evicts -> new PelagoDirectSession (userPickedModel=false) STILL resolves model B!
    const reopenedSession = makeSession()
    const opened2 = await reopenedSession.open()
    expect(opened2.reportedOptions.model).toBe('deepseek/deepseek-chat')

    // 4. Bot Settings later changes default model to C -> replaceOptions clears record.options.model & record.modelFabric.
    bot = { ...bot, modelFabric: { providerId: 'anthropic', modelId: 'claude-sonnet-4' } }
    record = { ...record, options: undefined, modelFabric: undefined }
    const afterSettingsSession = makeSession()
    const opened3 = await afterSettingsSession.open()
    expect(opened3.reportedOptions.model).toBe('anthropic/claude-sonnet-4')

    // 5. Invalid/removed persisted pick falls back gracefully to bot.modelFabric (C).
    record = { ...record, options: { model: 'deleted-provider/gone-model' } }
    const fallbackSession = makeSession()
    const opened4 = await fallbackSession.open()
    expect(opened4.reportedOptions.model).toBe('anthropic/claude-sonnet-4')

    // 6. Policy fence still enforces allowedTiers on a persisted frontier inline pick after restart.
    record = { ...record, options: { model: 'deepseek/deepseek-reasoner' } }
    const persistedFrontier = await resolvePelagoDirectSelection({
      explicitUserModelOption: record.options?.model,
      botModelFabric: bot.modelFabric
    })
    expect(persistedFrontier).toEqual({
      selection: { providerId: 'deepseek', modelId: 'deepseek-reasoner' },
      explicit: true
    })
    const enforced = await enforcePelagoDirectModelPolicy({
      selection: persistedFrontier!.selection,
      allowedTiers: ['economy', 'balanced'],
      providerStore,
      overrides: []
    })
    expect(enforced).toMatchObject({
      ok: true,
      downgraded: true,
      selection: { providerId: 'deepseek', modelId: 'deepseek-chat' }
    })

    // 7. Deleting a model entry from an active provider causes restarted sessions to fall back cleanly,
    //    while explicitUserModelOption continues to allow custom/unlisted model IDs on active providers.
    const deepseekProvider = providers.find((p) => p.id === 'deepseek')!
    deepseekProvider.models = [{ id: 'deepseek-reasoner', enabled: true, tier: 'frontier' }]
    record = { ...record, options: { model: 'deepseek/deepseek-chat' }, modelFabric: undefined }
    const afterModelDeletedSession = makeSession()
    const opened5 = await afterModelDeletedSession.open()
    expect(opened5.reportedOptions.model).toBe('anthropic/claude-sonnet-4')

    const fallbackToGlobal = await resolvePelagoDirectSelection({
      savedModelOption: 'deepseek/deepseek-chat',
      globalDefaultModelFabric: { providerId: 'openai', modelId: 'gpt-4o-mini' }
    })
    expect(fallbackToGlobal).toEqual({
      selection: { providerId: 'openai', modelId: 'gpt-4o-mini' },
      explicit: false,
      passedOver: { providerId: 'deepseek', modelId: 'deepseek-chat' }
    })

    const explicitCustomPick = await resolvePelagoDirectSelection({
      explicitUserModelOption: 'deepseek/deepseek-custom-preview',
      botModelFabric: bot.modelFabric
    })
    expect(explicitCustomPick).toEqual({
      selection: { providerId: 'deepseek', modelId: 'deepseek-custom-preview' },
      explicit: true
    })
  })
})
