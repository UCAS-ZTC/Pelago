import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-schemas'
import * as providerStoreModule from '../model-fabric/model-fabric-provider-store'
import {
  listPelagoDirectModelOptions,
  resolvePelagoDirectSelection
} from './pelago-direct-model-catalog'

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
})
