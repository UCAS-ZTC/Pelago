// R1-22, R1-23, and R1-17 backend tests:
// - R1-22: pre-flight 0-output failures with estimated tokens record 0 ghost rows; partial-output failures inherit provider tier & local billingKind
// - R1-23: aggregateUsageEventRows picks dominant agent per model (tie-break 'pelago-direct')
// - R1-17: recordBotModelUsageSafe debounces burst usage into 1 trailing notification; write RPCs emit notifyBotsChanged
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../../shared/bot-types'
import type { ModelFabricProvider } from '../../../shared/model-fabric/model-fabric-schemas'
import type * as FabricServiceModule from '../../model-fabric/model-fabric-runtime-service'
import type * as VaultStoreModule from '../pelago-vault/pelago-credential-vault-store'
import {
  callPelagoModelLedgerOp,
  type PelagoModelLedgerOp
} from '../db-worker/pelago-model-ledger-ops'
import { aggregateUsageEventRows, type RawUsageEventRow } from './pelago-model-finops-aggregation'
import {
  bindHostModelLedgerWorker,
  closeHostModelLedgerStore,
  PelagoModelLedgerStore
} from './pelago-model-ledger-store'
import type * as RegistryStoreModule from './pelago-model-registry-store'

const mocks = vi.hoisted(() => ({
  ledger: null as PelagoModelLedgerStore | null,
  turnItems: [] as AgentJournalRenderItem[],
  record: null as Record<string, unknown> | null,
  provider: null as ModelFabricProvider | null,
  hadMeasuredFabricUsage: false,
  journalReadsCalls: 0,
  getProviderCalls: 0,
  vaultUpsert: vi.fn(),
  vaultDelete: vi.fn(),
  registryUpsert: vi.fn(),
  registryWritePolicy: vi.fn()
}))

vi.mock('./pelago-model-registry-store', async (importOriginal) => {
  const actual = await importOriginal<typeof RegistryStoreModule>()
  return {
    ...actual,
    readModelCatalogOverrides: async () => [],
    upsertModelCatalogOverride: (...args: unknown[]) => mocks.registryUpsert(...args),
    writeCompanyModelPolicy: (...args: unknown[]) => mocks.registryWritePolicy(...args),
    readCompanyModelPolicyStrict: async () => null
  }
})
vi.mock('../../model-fabric/model-fabric-provider-store', () => ({
  getHostModelFabricProviderStore: () => ({
    getProvider: async () => {
      mocks.getProviderCalls += 1
      return mocks.provider
    }
  })
}))
vi.mock('../../model-fabric/model-fabric-runtime-service', async (importOriginal) => {
  const actual = await importOriginal<typeof FabricServiceModule>()
  return {
    ...actual,
    consumeSessionModelFabricMeasuredUsage: async () => mocks.hadMeasuredFabricUsage,
    isSessionModelFabricManaged: () => true,
    resolveEffectiveRecordModelFabric: () =>
      mocks.provider
        ? {
            selection: {
              providerId: mocks.provider.id,
              modelId: mocks.provider.models[0]?.id ?? 'local-mini'
            }
          }
        : null
  }
})
vi.mock('../bot-structured-host', () => ({
  requireStructuredHost: async () => ({
    deps: {
      store: {
        getRecord: () => mocks.record,
        getConversation: () => null
      }
    },
    journalReads: async () => {
      mocks.journalReadsCalls += 1
      return {
        operationWindow: async () => ({
          snapshot: { items: mocks.turnItems, submissions: [] }
        })
      }
    }
  })
}))
vi.mock('../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: {
      store: {
        getRecord: () => mocks.record,
        getConversation: () => null
      }
    }
  })
}))
vi.mock('../../native-chat/agent-session-journal/journal-turn-opener-rows', () => ({
  readJournalTurnOpenerRows: async () => ({
    items: mocks.turnItems,
    openerIds: new Map<string, string>()
  })
}))
vi.mock('../pelago-vault/pelago-credential-vault-store', async (importOriginal) => {
  const actual = await importOriginal<typeof VaultStoreModule>()
  return {
    ...actual,
    getHostPelagoCredentialVaultStore: () => ({
      upsertEntry: (...args: unknown[]) => mocks.vaultUpsert(...args),
      deleteEntry: (...args: unknown[]) => mocks.vaultDelete(...args)
    })
  }
})

vi.mock('./pelago-model-runtime-hook-helpers', () => ({
  enqueueSessionFailoverHook: async <T,>(_sessionId: string, fn: () => Promise<T>) => await fn(),
  isBotHardBudgetLocked: async () => false,
  resolveTurnActsForOwner: async () => true
}))

import { PELAGO_CREDENTIAL_VAULT_METHODS } from '../../runtime/rpc/methods/pelago-credential-vault-methods'
import { PELAGO_MODEL_CLEAR_LEDGER_METHOD } from '../../runtime/rpc/methods/pelago-model-finops-method'
import { PELAGO_MODEL_ROUTING_METHODS } from '../../runtime/rpc/methods/pelago-model-routing-methods'
import { recordAndHandleBotTurnEnd } from './pelago-model-runtime-hooks'
import * as usageRecorderModule from './pelago-model-usage-recorder'
import {
  recordBotModelUsageSafe,
  registerModelUsageRecordedListener
} from './pelago-model-usage-recorder'

const tempDirs: string[] = []

function makeTurnItems(userText: string, assistantText: string | null): AgentJournalRenderItem[] {
  const items: AgentJournalRenderItem[] = [
    {
      itemId: 'user-1',
      body: {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: userText }]
      }
    } as unknown as AgentJournalRenderItem,
    {
      itemId: 'turn-item-1',
      body: {
        kind: 'turn',
        turnId: 'turn-1',
        status: 'failed',
        userItemId: 'user-1'
      }
    } as unknown as AgentJournalRenderItem
  ]
  if (assistantText !== null) {
    items.push({
      itemId: 'asst-1',
      turnScope: { kind: 'turn', turnItemId: 'turn-item-1' },
      body: {
        kind: 'message',
        role: 'assistant',
        provider: 'pelago-direct',
        model: 'local-ollama/local-mini',
        blocks: [{ type: 'text', text: assistantText }]
      }
    } as unknown as AgentJournalRenderItem)
  }
  return items
}

beforeEach(() => {
  vi.clearAllMocks()
  const dir = mkdtempSync(join(tmpdir(), 'pelago-finops-r1-'))
  tempDirs.push(dir)
  mocks.ledger = PelagoModelLedgerStore.open(join(dir, 'ledger.sqlite'))
  bindHostModelLedgerWorker({
    call: async (_store, _path, op, args) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: op comes from PelagoModelLedgerRemote.
      callPelagoModelLedgerOp(mocks.ledger!, op as PelagoModelLedgerOp, args)
  })
  mocks.hadMeasuredFabricUsage = false
  mocks.journalReadsCalls = 0
  mocks.getProviderCalls = 0
  mocks.provider = {
    id: 'local-ollama',
    label: 'Local Ollama',
    presetId: 'ollama',
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    authHeaderMode: 'none',
    enabled: true,
    keys: [],
    models: [{ id: 'local-mini', enabled: true, tier: 'economy' }],
    failover: { cooldownMs: 60_000, maxAttempts: 2 },
    createdAt: 1,
    updatedAt: 1
  }
  mocks.record = {
    sessionId: 'sess-1',
    provider: 'pelago-direct',
    personaBotId: 'bot-1',
    options: { model: 'local-ollama/local-mini' },
    lease: { runtimeFence: 1 }
  }
  mocks.turnItems = []
})

afterEach(() => {
  registerModelUsageRecordedListener(null)
  bindHostModelLedgerWorker(null)
  vi.useRealTimers()
  closeHostModelLedgerStore()
  mocks.ledger?.close()
  mocks.ledger = null
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('R1-22 ghost FinOps guard & local tier/billing enrichment', () => {
  it('records 0 ledger rows on pre-flight failure with inputChars > 0, outputChars === 0, and estimated tokens', async () => {
    mocks.turnItems = makeTurnItems('x'.repeat(42), null)
    const bot = { id: 'bot-1', name: 'Worker', hostId: 'local', agent: 'pelago-direct' } as Bot
    const fakeRuntime = {
      bots: { enabled: () => true, list: () => [bot] },
      lookAround: { botOfLook: () => null }
    } as never

    await recordAndHandleBotTurnEnd(fakeRuntime, 'sess-1', 'turn-1', {
      outcome: 'failure',
      detail: 'HTTP 200 text/html proxy error'
    } as never)

    // Once for the usage, once for what follows a failure.
    expect(mocks.journalReadsCalls).toBe(2)
    expect(mocks.getProviderCalls).toBe(0)
    const summary = mocks.ledger!.summarizeUsage({ windowDays: 7 })
    expect(summary.totalCalls).toBe(0)
    expect(mocks.ledger!.hasUsageEvent('turn:sess-1:turn-1')).toBe(false)
  })

  it('records mid-stream partial-output failure with provider economy tier & local billingKind (not balanced/api)', async () => {
    mocks.turnItems = makeTurnItems(
      'Summarize this document please',
      'Partial streamed response before drop'
    )
    const bot = { id: 'bot-1', name: 'Worker', hostId: 'local', agent: 'pelago-direct' } as Bot
    const fakeRuntime = {
      bots: { enabled: () => true, list: () => [bot] },
      lookAround: { botOfLook: () => null }
    } as never

    const hasSpy = vi.spyOn(mocks.ledger!, 'hasUsageEvent')
    const recordSpy = vi.spyOn(mocks.ledger!, 'recordUsageEvent')
    const safeSpy = vi.spyOn(usageRecorderModule, 'recordBotModelUsageSafe')

    await recordAndHandleBotTurnEnd(fakeRuntime, 'sess-1', 'turn-1', {
      outcome: 'failure',
      detail: 'Upstream reset mid-stream'
    } as never)

    // Once for the usage, once for what follows a failure.
    expect(mocks.journalReadsCalls).toBe(2)
    expect(mocks.getProviderCalls).toBe(1)
    expect(safeSpy).toHaveBeenCalledTimes(1)
    const callArg = safeSpy.mock.calls[0]?.[0]
    expect(callArg?.tier).toBe('economy')
    expect(callArg?.billingKindOverride).toBe('local')
    expect(await safeSpy.mock.results[0]?.value).toBe(true)
    expect(hasSpy).toHaveBeenCalledTimes(1)
    expect(recordSpy).toHaveBeenCalledTimes(1)
    const summary = mocks.ledger!.summarizeUsage({ windowDays: 7 })
    expect(summary.totalCalls).toBe(1)
    const ecoBucket = summary.byTier.find((t) => t.tier === 'economy')
    expect(ecoBucket?.calls).toBe(1)
    expect(ecoBucket?.localFreeCalls).toBe(1)
    expect(summary.byTier.find((t) => t.tier === 'balanced')?.calls).toBe(0)
    expect(summary.measuredCostUsd).toBe(0)
    expect(summary.estimatedCostUsd).toBe(0)
  })

  it('R2-16: records 0 ghost rows when user aborts an economy model turn before any output arrives', async () => {
    mocks.provider = {
      id: 'fake-slow',
      label: 'Fake Slow Local',
      presetId: 'custom',
      protocol: 'openai-chat',
      baseUrl: 'http://127.0.0.1:18999/v1',
      authHeaderMode: 'none',
      enabled: true,
      keys: [],
      models: [{ id: 'slow-chat', enabled: true, tier: 'economy' }],
      failover: { cooldownMs: 60_000, maxAttempts: 2 },
      createdAt: 1,
      updatedAt: 1
    }
    mocks.record = {
      sessionId: 'sess-abort-0',
      provider: 'pelago-direct',
      personaBotId: 'bot-slow',
      options: {},
      lease: { runtimeFence: 1 }
    }
    mocks.turnItems = makeTurnItems('Explain quantum gravity slowly', null)
    const bot = {
      id: 'bot-slow',
      name: 'Slow Worker',
      hostId: 'local',
      agent: 'pelago-direct',
      modelFabric: { providerId: 'fake-slow', modelId: 'slow-chat' }
    } as Bot
    const fakeRuntime = {
      bots: { enabled: () => true, list: () => [bot] },
      lookAround: { botOfLook: () => null }
    } as never

    await recordAndHandleBotTurnEnd(fakeRuntime, 'sess-abort-0', 'turn-1', {
      outcome: 'cancellation'
    } as never)
    await recordAndHandleBotTurnEnd(fakeRuntime, 'sess-abort-0', 'turn-2', {
      outcome: 'interrupted'
    } as never)

    const summary = mocks.ledger!.summarizeUsage({ windowDays: 7 })
    expect(summary.totalCalls).toBe(0)
    expect(summary.byTier.find((t) => t.tier === 'balanced')?.calls).toBe(0)
  })

  it('R2-16: falls back to effectiveFabric.selection.modelId on mid-stream abort with partial output so economy never pollutes balanced', async () => {
    mocks.provider = {
      id: 'fake-slow',
      label: 'Fake Slow Local',
      presetId: 'custom',
      protocol: 'openai-chat',
      baseUrl: 'http://127.0.0.1:18999/v1',
      authHeaderMode: 'none',
      enabled: true,
      keys: [],
      models: [{ id: 'slow-chat', enabled: true, tier: 'economy' }],
      failover: { cooldownMs: 60_000, maxAttempts: 2 },
      createdAt: 1,
      updatedAt: 1
    }
    mocks.record = {
      sessionId: 'sess-abort-partial',
      provider: 'pelago-direct',
      personaBotId: 'bot-slow',
      options: {},
      lease: { runtimeFence: 1 }
    }
    // Assistant message has partial output but no model header on the item or session record.
    mocks.turnItems = [
      {
        itemId: 'user-1',
        body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Write a report' }] }
      } as unknown as AgentJournalRenderItem,
      {
        itemId: 'turn-item-1',
        body: {
          kind: 'turn',
          turnId: 'turn-partial',
          state: 'interrupted',
          outcome: 'cancellation',
          userItemId: 'user-1'
        }
      } as unknown as AgentJournalRenderItem,
      {
        itemId: 'asst-1',
        turnScope: { kind: 'turn', turnItemId: 'turn-item-1' },
        body: {
          kind: 'message',
          role: 'assistant',
          provider: 'pelago-direct',
          blocks: [{ type: 'text', text: 'Partial draft before user clicked stop' }]
        }
      } as unknown as AgentJournalRenderItem
    ]
    const bot = {
      id: 'bot-slow',
      name: 'Slow Worker',
      hostId: 'local',
      agent: 'pelago-direct',
      modelFabric: { providerId: 'fake-slow', modelId: 'slow-chat' }
    } as Bot
    const fakeRuntime = {
      bots: { enabled: () => true, list: () => [bot] },
      lookAround: { botOfLook: () => null }
    } as never

    await recordAndHandleBotTurnEnd(fakeRuntime, 'sess-abort-partial', 'turn-partial', {
      outcome: 'cancellation'
    } as never)

    const summary = mocks.ledger!.summarizeUsage({ windowDays: 7, includeRecentRoutes: true })
    expect(summary.totalCalls).toBe(1)
    expect(summary.byTier.find((t) => t.tier === 'economy')?.calls).toBe(1)
    expect(summary.byTier.find((t) => t.tier === 'economy')?.localFreeCalls).toBe(1)
    expect(summary.byTier.find((t) => t.tier === 'balanced')?.calls).toBe(0)
    expect(summary.recentRoutes?.[0]?.model).toBe('fake-slow/slow-chat')
    expect(summary.recentRoutes?.[0]?.tier).toBe('economy')
  })
})

describe('R1-23 dominant agent attribution in byModel aggregation', () => {
  it('assigns byModel.agent by highest call count and tie-breaks in favor of pelago-direct', () => {
    const makeRow = (agent: string, calls: number, model: string): RawUsageEventRow => ({
      bot_id: 'bot-1',
      agent,
      model,
      tier: 'balanced',
      cost_basis: 'measured',
      billing_kind: 'api',
      routing_source: 'user',
      calls,
      input_tokens: calls * 100,
      output_tokens: calls * 50,
      cache_read_tokens: 0,
      cost_usd: calls * 0.01,
      quota_weight: calls,
      baseline_usd: calls * 0.02
    })

    // Note: SQL GROUP BY sorts 'claude' alphabetically BEFORE 'pelago-direct'; dominant count must win!
    const summary = aggregateUsageEventRows(
      [
        makeRow('claude', 1, 'prov/shared-model'),
        makeRow('pelago-direct', 5, 'prov/shared-model'),
        makeRow('claude', 3, 'prov/tied-model'),
        makeRow('pelago-direct', 3, 'prov/tied-model')
      ],
      7,
      1_750_000_000_000
    )

    const shared = summary.byModel?.find((m) => m.model === 'prov/shared-model')
    const tied = summary.byModel?.find((m) => m.model === 'prov/tied-model')
    expect(shared?.agent).toBe('pelago-direct')
    expect(shared?.calls).toBe(6)
    expect(tied?.agent).toBe('pelago-direct')
    expect(tied?.calls).toBe(6)
  })
})

describe('R1-17 FinOps push debounce & write RPC notifyBotsChanged', () => {
  it('debounces a 5-call burst of recordBotModelUsageSafe into strictly 1 trailing listener notification', async () => {
    vi.useFakeTimers()
    const notified: (readonly string[] | undefined)[] = []
    registerModelUsageRecordedListener((botIds) => {
      notified.push(botIds)
    }, 1_000)

    const bot = { id: 'bot-burst', name: 'Burst', hostId: 'local', agent: 'pelago-direct' } as Bot
    for (let i = 0; i < 5; i += 1) {
      await recordBotModelUsageSafe({
        id: `burst-${i}`,
        bot,
        sessionId: 'sess-burst',
        agent: 'pelago-direct',
        model: 'gpt-5-mini',
        tier: 'economy',
        inputTokens: 100,
        outputTokens: 50,
        routingSource: 'user'
      })
    }

    expect(notified).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(notified).toHaveLength(1)
    expect(notified[0]).toEqual(['bot-burst'])
  })

  it('emits notifyBotsChanged on clearLedger, setOverride, policySet, and vault upsert/delete', async () => {
    const notifyBotsChanged = vi.fn()
    const baseCtx = {
      caller: { kind: 'desktop' },
      plugin: null,
      runtime: {
        notifyBotsChanged,
        pelagoModelLedger: {
          clearUsageEvents: async () => 3
        },
        bots: { enabled: () => true, list: () => [] }
      }
    } as never

    await PELAGO_MODEL_CLEAR_LEDGER_METHOD.handler({}, baseCtx)
    expect(notifyBotsChanged).toHaveBeenCalledWith({ kinds: ['finops'] })

    const setOverride = PELAGO_MODEL_ROUTING_METHODS.find((m) => m.name === 'pelago.models.setOverride')!
    mocks.registryUpsert.mockResolvedValueOnce({ overrides: [] })
    await setOverride.handler({ pattern: 'pelago-direct@p::m', tier: 'economy' } as never, baseCtx)
    expect(notifyBotsChanged).toHaveBeenCalledWith({ kinds: ['settings'] })

    const policySet = PELAGO_MODEL_ROUTING_METHODS.find((m) => m.name === 'pelago.models.policySet')!
    mocks.registryWritePolicy.mockResolvedValueOnce({})
    await policySet.handler({ scope: 'company', policy: {} } as never, baseCtx)
    expect(notifyBotsChanged).toHaveBeenCalledWith({ kinds: ['settings'] })

    const vaultUpsert = PELAGO_CREDENTIAL_VAULT_METHODS.find((m) => m.name === 'bots.vault.upsert')!
    mocks.vaultUpsert.mockResolvedValueOnce({ id: 'v1' })
    await vaultUpsert.handler({ label: 'Key', secret: 'val', kind: 'api_key' } as never, baseCtx)
    expect(notifyBotsChanged).toHaveBeenCalledWith({ kinds: ['settings'] })

    const vaultDelete = PELAGO_CREDENTIAL_VAULT_METHODS.find((m) => m.name === 'bots.vault.delete')!
    mocks.vaultDelete.mockResolvedValueOnce(true)
    await vaultDelete.handler({ id: 'v1' } as never, baseCtx)
    expect(notifyBotsChanged).toHaveBeenCalledWith({ kinds: ['settings'] })
  })
})
