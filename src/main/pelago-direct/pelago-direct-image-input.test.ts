import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-schemas'
import * as providerStoreModule from '../model-fabric/model-fabric-provider-store'
import { listPelagoDirectModelOptions } from './pelago-direct-model-catalog'
import { PelagoDirectSessionAdapter } from './pelago-direct-session-adapter'
import { resolveStructuredSessionOptionsImageInput } from '../native-chat/agent-session-wire/options/structured-agent-session-image-input'

function makeProvider(
  id: string,
  models: ModelFabricProvider['models']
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
    models,
    failover: { cooldownMs: 60_000, maxAttempts: 3 },
    createdAt: 0,
    updatedAt: 0
  }
}

describe('Pelago Direct tri-state image input capability', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('reports supported, unsupported, and unknown per model and route group', async () => {
    const providers: ModelFabricProvider[] = [
      makeProvider('openai', [
        { id: 'gpt-4o', enabled: true, supportsVision: true },
        { id: 'custom-no-vision', enabled: true, supportsVision: false },
        { id: 'custom-unknown', enabled: true },
        { id: 'group/gm', enabled: true, isRouteGroup: true }
      ]),
      makeProvider('deepseek', [{ id: 'deepseek-chat', enabled: true }])
    ]
    const routeGroups: ModelFabricRouteGroup[] = [
      {
        id: 'text-only-group',
        label: 'Text Only',
        enabled: true,
        strategy: 'order',
        targets: [{ providerId: 'deepseek', modelId: 'deepseek-chat', enabled: true }],
        createdAt: 0,
        updatedAt: 0
      },
      {
        id: 'mixed-group',
        label: 'Mixed',
        enabled: true,
        strategy: 'order',
        targets: [
          { providerId: 'openai', modelId: 'gpt-4o', enabled: true },
          { providerId: 'deepseek', modelId: 'deepseek-chat', enabled: true }
        ],
        createdAt: 0,
        updatedAt: 0
      }
    ]
    vi.spyOn(providerStoreModule, 'getHostModelFabricProviderStore').mockReturnValue({
      listProviders: async () => ({ providers, routeGroups })
    } as ReturnType<typeof providerStoreModule.getHostModelFabricProviderStore>)

    const { models } = await listPelagoDirectModelOptions(null)
    const byId = new Map(models.map((m) => [m.id, m]))
    expect(byId.get('openai/gpt-4o')?.supportsVision).toBe(true)
    expect(byId.get('openai/custom-no-vision')?.supportsVision).toBe(false)
    expect(byId.get('deepseek/deepseek-chat')?.supportsVision).toBe(false)
    expect(byId.get('openai/custom-unknown')?.supportsVision).toBeUndefined()
    expect(byId.get('openai/group/gm')?.supportsVision).toBeUndefined()
    expect(byId.get(`${PELAGO_ROUTE_GROUP_PROVIDER_ID}/text-only-group`)?.supportsVision).toBe(false)
    expect(byId.get(`${PELAGO_ROUTE_GROUP_PROVIDER_ID}/mixed-group`)?.supportsVision).toBeUndefined()

    const botModelFabric: Bot['modelFabric'] = { providerId: 'deepseek', modelId: 'deepseek-chat' }
    const record = {
      schemaVersion: 2,
      sessionId: 'sess-img-cap',
      provider: 'pelago-direct',
      location: { executionHostId: 'local', workspaceId: 'fw-bot', wslDistro: null },
      launchDirectory: process.cwd(),
      accountHome: { variable: 'PELAGO_DIRECT_HOME', path: '/tmp/direct' },
      providerHandleChain: [],
      lease: { runtimeFence: 1, ownerProcess: null, claimStatus: 'released', provenHandleLinkId: null },
      options: {},
      createdAt: 1,
      updatedAt: 1
    } as unknown as AgentSessionRecord
    const adapter = new PelagoDirectSessionAdapter({
      sources: {
        resolveWorkspacePath: async () => process.cwd(),
        resolveBaseEnvironment: async () => ({}),
        resolveAgentEnvironment: async () => ({}),
        store: {} as never
      },
      reads: () => ({ contextFloor: vi.fn(), visitItems: vi.fn(), cursor: vi.fn() }) as never,
      readRecord: () => record,
      readBotForSession: () =>
        ({ id: 'bot-1', agent: 'pelago-direct', modelFabric: botModelFabric }) as Bot,
      onLifecycle: vi.fn()
    })
    const acq = await adapter.acquire({
      identity: {
        sessionId: record.sessionId,
        workspaceId: 'fw-bot',
        agent: 'pelago-direct',
        hostId: 'local',
        providerHandle: null
      },
      fence: 1,
      spawnToken: 'spawn-1',
      events: { appendItem: vi.fn(), publish: vi.fn() } as never
    })
    await adapter.open({
      sessionId: record.sessionId,
      fence: 1,
      acquisitionGeneration: acq.acquisitionGeneration,
      signal: new AbortController().signal
    })

    const optsUnsupported = await adapter.readOptions({
      sessionId: record.sessionId,
      fence: 1
    })
    expect(optsUnsupported.imageInput).toBe('unsupported')

    await adapter.setOption({
      sessionId: record.sessionId,
      fence: 1,
      key: 'model',
      value: 'openai/gpt-4o'
    })
    const optsSupported = await adapter.readOptions({
      sessionId: record.sessionId,
      fence: 1
    })
    expect(optsSupported.imageInput).toBe('supported')

    await adapter.setOption({
      sessionId: record.sessionId,
      fence: 1,
      key: 'model',
      value: 'openai/custom-unknown'
    })
    const optsUnknown = await adapter.readOptions({
      sessionId: record.sessionId,
      fence: 1
    })
    expect(optsUnknown.imageInput).toBe('unknown')

    await adapter.closeAll()

    // Resting options resolution honors bot.modelFabric, record.modelFabric, saved model, and opt-out.
    expect(
      resolveStructuredSessionOptionsImageInput(
        'pelago-direct',
        models,
        undefined,
        'openai/gpt-4o',
        null,
        record,
        () => ({ providerId: 'deepseek', modelId: 'deepseek-chat' })
      )
    ).toBe('unsupported')
    expect(
      resolveStructuredSessionOptionsImageInput(
        'pelago-direct',
        models,
        undefined,
        'openai/gpt-4o',
        null,
        { ...record, modelFabric: null },
        () => ({ providerId: 'deepseek', modelId: 'deepseek-chat' })
      )
    ).toBe('supported')
    expect(
      resolveStructuredSessionOptionsImageInput(
        'pelago-direct',
        models,
        'openai/custom-unknown',
        'openai/gpt-4o',
        null,
        record
      )
    ).toBe('unknown')
    // Non-Pelago-Direct agents stay untouched unless live options explicitly supply imageInput.
    expect(
      resolveStructuredSessionOptionsImageInput('claude', [], undefined, 'claude-sonnet', null, record)
    ).toBeUndefined()
  })
})
