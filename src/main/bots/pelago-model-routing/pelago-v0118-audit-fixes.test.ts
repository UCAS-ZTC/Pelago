// Targeted verification suite for Pelago v0.1.18 audit fixes: Direct failover, FinOps, pricing, budgets & Tier 3 handoff.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { resolveEffectiveModelPolicy } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import {
  formatModelRegistryKey,
  lookupBuiltinModelPricing,
  resolveModelClassification
} from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoModelCatalogEntry,
  PelagoModelClassificationOverride
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-runtime-service'
import {
  DEFAULT_INFLIGHT_RESERVE_USD,
  evaluateLayeredBotBudgetStatus,
  trackInFlightBudgetRequest
} from './pelago-layered-budget'
import { computeUsageEventCost } from './pelago-model-budget'
import { filterEligibleCatalogEntries } from './pelago-model-candidate-ranking'
import { PelagoModelLedgerStore } from './pelago-model-ledger-store'
import { resolveModelRoute } from './pelago-model-router'
import { tryRunHandoffCheckpointViaModelFabric } from './pelago-model-subrun-http'
import { registerModelRoutingDepartmentsReader } from './pelago-org-departments-readonly'

const stores: PelagoModelLedgerStore[] = []
function memLedger(): PelagoModelLedgerStore {
  const s = PelagoModelLedgerStore.open(':memory:')
  stores.push(s)
  return s
}

function makeDirectEntry(
  providerId: string,
  modelId: string,
  tier: 'economy' | 'balanced' | 'frontier'
): PelagoModelCatalogEntry {
  return {
    key: formatModelRegistryKey('pelago-direct', modelId, providerId),
    agent: 'pelago-direct',
    providerId,
    modelId,
    displayName: modelId,
    tier,
    specialties: ['coding', 'reasoning'],
    billingKind: 'api',
    quotaWeight: 1,
    pricingSource: 'estimated',
    source: 'default',
    isNewDiscovery: false,
    isCustomOnly: false,
    defaultTier: tier,
    defaultSpecialties: ['coding', 'reasoning'],
    defaultBillingKind: 'api',
    defaultQuotaWeight: 1,
    botToolsOff: false,
    installed: true,
    health: 'healthy',
    compatibleAgents: ['pelago-direct']
  }
}

function makeDirectCatalog(): PelagoModelCatalogEntry[] {
  return [
    makeDirectEntry('openai-primary', 'gpt-5', 'frontier'),
    makeDirectEntry('deepseek-backup', 'deepseek-chat', 'economy'),
    makeDirectEntry('anthropic-backup', 'claude-sonnet-4', 'balanced')
  ]
}

afterEach(() => {
  registerModelRoutingDepartmentsReader(null)
  while (stores.length > 0) {
    stores.pop()!.close()
  }
  vi.restoreAllMocks()
})

describe('Pelago Direct failover, economy routing & budget downgrade [一.8]', () => {
  it('keeps pelago-direct Model Fabric candidates eligible even when allowHttpDirect is false and requiresTools is true', () => {
    const entries = makeDirectCatalog()
    const policy = resolveEffectiveModelPolicy({
      company: { routingMode: 'policy', maxTier: 'frontier', quotaFailover: true }
    })
    const eligible = filterEligibleCatalogEntries({
      entries,
      policy,
      effectiveCeiling: 'frontier',
      requiresTools: true,
      allowHttpDirect: false,
      preferredAgent: 'pelago-direct'
    })
    expect(eligible.map((e) => `${e.providerId}/${e.modelId}`)).toEqual([
      'openai-primary/gpt-5',
      'deepseek-backup/deepseek-chat',
      'anthropic-backup/claude-sonnet-4'
    ])
  })

  it('routes pelago-direct failover across Model Fabric providers on 429 and downgrades cleanly to economy under budget hard-lock', () => {
    const entries = makeDirectCatalog()
    const policy = resolveEffectiveModelPolicy({
      company: { routingMode: 'policy', maxTier: 'frontier', quotaFailover: true }
    })

    // Cross-provider failover: exclude openai-primary/gpt-5, land on another Model Fabric provider
    const failoverDecision = resolveModelRoute(
      {
        taskKind: 'direct_chat',
        tier: 'balanced',
        requiresTools: true,
        allowHttpDirect: true,
        actsForOwner: true,
        fallbackAgent: 'pelago-direct',
        fallbackProviderId: 'openai-primary',
        fallbackModel: 'gpt-5',
        excludeKeys: new Set(['pelago-direct@openai-primary::gpt-5'])
      },
      policy,
      entries
    )
    expect(failoverDecision.agent).toBe('pelago-direct')
    expect(failoverDecision.providerId).toBe('anthropic-backup')
    expect(failoverDecision.model).toBe('claude-sonnet-4')

    // Background look_around under budget hard-lock downgrades to Economy Model Fabric model instead of throwing
    const lockedEconomy = resolveModelRoute(
      {
        taskKind: 'look_around',
        tier: 'economy',
        requiresTools: true,
        allowHttpDirect: true,
        actsForOwner: true,
        budgetHardLocked: true,
        fallbackAgent: 'pelago-direct',
        fallbackProviderId: 'openai-primary',
        fallbackModel: 'gpt-5',
        fallbackModelTier: 'frontier'
      },
      policy,
      entries
    )
    expect(lockedEconomy.agent).toBe('pelago-direct')
    expect(lockedEconomy.providerId).toBe('deepseek-backup')
    expect(lockedEconomy.model).toBe('deepseek-chat')
    expect(lockedEconomy.tier).toBe('economy')
  })
})

describe('FinOps pricing table, provider-scoped overrides, savings & subtree budgets [一.10 & 二.4]', () => {
  it('prices deepseek-r1 accurately ($0.55/$2.19) and provides built-in pricing for modern families', () => {
    const r1 = lookupBuiltinModelPricing('pelago-direct', 'deepseek-r1')
    expect(r1).toBeDefined()
    expect(r1!.inputPer1MUsd).toBeCloseTo(0.55, 2)
    expect(r1!.outputPer1MUsd).toBeCloseTo(2.19, 2)

    expect(lookupBuiltinModelPricing('pelago-direct', 'gpt-5')?.inputPer1MUsd).toBeLessThan(2)
    expect(lookupBuiltinModelPricing('pelago-direct', 'gpt-4.1-mini')?.inputPer1MUsd).toBeCloseTo(0.4, 2)
    expect(lookupBuiltinModelPricing('pelago-direct', 'gpt-4o-mini')?.inputPer1MUsd).toBeCloseTo(0.15, 2)
    expect(lookupBuiltinModelPricing('pelago-direct', 'gemini-2.5-flash')?.inputPer1MUsd).toBeLessThan(0.5)
    expect(lookupBuiltinModelPricing('pelago-direct', 'claude-sonnet-4')?.inputPer1MUsd).toBe(3)
    expect(lookupBuiltinModelPricing('pelago-direct', 'totally-unknown-custom-xyz')).toBeUndefined()
  })

  it('applies provider-scoped agent@provider::model pricing and tier overrides in computeUsageEventCost', () => {
    const overrides: PelagoModelClassificationOverride[] = [
      {
        pattern: 'pelago-direct@custom-gateway::deepseek-r1',
        matchKind: 'exact',
        tier: 'economy',
        pricingOverride: { inputPer1MUsd: 0.1, outputPer1MUsd: 0.2 },
        updatedAt: 1
      }
    ]
    const cls = resolveModelClassification(
      'pelago-direct',
      'deepseek-r1',
      overrides,
      'custom-gateway'
    )
    expect(cls.tier).toBe('economy')
    expect(cls.pricing?.inputPer1MUsd).toBe(0.1)

    const cost = computeUsageEventCost({
      agent: 'pelago-direct',
      providerId: 'custom-gateway',
      model: 'deepseek-r1',
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      overrides
    })
    expect(cost.costUsd).toBeCloseTo(0.3, 4)
  })

  it('excludes free local calls from frontierBaselineUsd, aggregates byModel, and enforces unified daily quota', () => {
    const store = memLedger()
    const now = 1_800_000_000_000

    // 100% local calls should report 0% savings instead of inflated 99% savings
    store.recordUsageEvent({
      id: 'local-only-1',
      botId: 'bot-local',
      sessionId: 's-local',
      agent: 'pelago-direct',
      model: 'ollama/qwen3:8b',
      tier: 'economy',
      billingKind: 'local',
      quotaWeight: 0,
      inputTokens: 500_000,
      outputTokens: 200_000,
      costUsd: 0,
      costBasis: 'free',
      routingSource: 'pelago-direct',
      createdAt: now - 1_000
    })
    const localSummary = store.summarizeUsage({ windowDays: 7, now })
    expect(localSummary.frontierBaselineUsd).toBe(0)
    expect(localSummary.estimatedSavingsPercent).toBe(0)
    expect(localSummary.totalQuotaUnits).toBe(0)
    expect(localSummary.byModel).toHaveLength(1)
    expect(localSummary.byModel![0]).toMatchObject({
      agent: 'pelago-direct',
      model: 'ollama/qwen3:8b',
      calls: 1
    })

    // API call increments daily_quota even when billingKind === 'api'
    store.recordUsageEvent({
      id: 'api-direct-1',
      botId: 'bot-direct',
      deptId: 'dept-child',
      sessionId: 's-api',
      agent: 'pelago-direct',
      model: 'openai/gpt-4o-mini',
      tier: 'economy',
      billingKind: 'api',
      quotaWeight: 1,
      inputTokens: 100_000,
      outputTokens: 50_000,
      costUsd: 0.045,
      costBasis: 'estimated',
      routingSource: 'pelago-direct',
      createdAt: now - 500
    })
    const totals = store.readBotSpendTotals('bot-direct', now)
    expect(totals.dailyQuotaUnits).toBe(1)

    const allSummary = store.summarizeUsage({ windowDays: 7, now })
    expect(allSummary.byModel?.map((r) => r.model).sort()).toEqual([
      'ollama/qwen3:8b',
      'openai/gpt-4o-mini'
    ])
  })

  it('aggregates department subtree + headBotId in summarizeUsage({ deptId }) and reserves in-flight USD', async () => {
    const store = memLedger()
    const now = 1_800_000_000_000
    const departments: PelagoDepartmentRecord[] = [
      {
        deptId: 'dept-root',
        name: 'Engineering',
        kind: 'department',
        kindLabel: null,
        parentDeptId: null,
        headBotId: 'bot-vp',
        linkedGroupId: null,
        autoSyncChannel: false,
        charter: null,
        accentToken: 'primary',
        sortOrder: 0,
        createdAt: now,
        updatedAt: now
      },
      {
        deptId: 'dept-child',
        name: 'Platform',
        kind: 'squad',
        kindLabel: null,
        parentDeptId: 'dept-root',
        headBotId: null,
        linkedGroupId: null,
        autoSyncChannel: false,
        charter: null,
        accentToken: 'chart-1',
        sortOrder: 1,
        createdAt: now,
        updatedAt: now
      }
    ]
    registerModelRoutingDepartmentsReader(() => departments)

    // Child department member
    store.recordUsageEvent({
      id: 'child-1',
      botId: 'bot-ic',
      deptId: 'dept-child',
      sessionId: 's-1',
      agent: 'pelago-direct',
      model: 'openai/gpt-4o-mini',
      tier: 'economy',
      billingKind: 'api',
      quotaWeight: 1,
      inputTokens: 10_000,
      outputTokens: 5_000,
      costUsd: 0.2,
      costBasis: 'measured',
      routingSource: 'pelago-direct',
      createdAt: now - 100
    })
    // Head bot recorded without deptId
    store.recordUsageEvent({
      id: 'head-1',
      botId: 'bot-vp',
      sessionId: 's-2',
      agent: 'pelago-direct',
      model: 'openai/gpt-5',
      tier: 'frontier',
      billingKind: 'api',
      quotaWeight: 1,
      inputTokens: 10_000,
      outputTokens: 5_000,
      costUsd: 0.3,
      costBasis: 'measured',
      routingSource: 'pelago-direct',
      createdAt: now - 50
    })

    const rootSummary = store.summarizeUsage({ windowDays: 7, deptId: 'dept-root', now })
    expect(rootSummary.totalCalls).toBe(2)
    expect(rootSummary.measuredCostUsd).toBeCloseTo(0.5, 4)

    // In-flight USD reserve prevents concurrent burst past dailyHardUsd
    const bot = { id: 'bot-burst', name: 'Burst', agent: 'pelago-direct' } as Bot
    const release = trackInFlightBudgetRequest('bot-burst', { estimatedUsd: 0.6 })
    try {
      const status = await evaluateLayeredBotBudgetStatus({
        bot,
        effectiveBudget: { dailyHardUsd: 0.5 },
        ledger: store,
        now
      })
      expect(status.hardLocked).toBe(true)
    } finally {
      release()
    }
    expect(DEFAULT_INFLIGHT_RESERVE_USD).toBeGreaterThan(0)
  })
})

describe('Tier 3 Handoff Checkpoint over Model Fabric [三.4]', () => {
  it('uses pelago-direct agent, passes botId, and falls back to frontier when only frontier models exist', async () => {
    const svc = getHostModelFabricService()
    vi.spyOn(svc.store, 'listProviders').mockResolvedValue({
      providers: [
        {
          id: 'p-frontier',
          label: 'Frontier Only',
          presetId: 'openai',
          protocol: 'openai-chat',
          baseUrl: 'https://api.openai.com/v1',
          authHeaderMode: 'bearer',
          enabled: true,
          keys: [
            {
              keyId: 'k1',
              label: 'primary',
              maskedTail: '…0001',
              enabled: true,
              order: 0,
              addedAt: 1
            }
          ],
          models: [{ id: 'gpt-5', tier: 'frontier', enabled: true }],
          failover: { cooldownMs: 60_000, maxAttempts: 1 },
          createdAt: 1,
          updatedAt: 1
        }
      ],
      routeGroups: [],
      recoveredFromBackup: false
    })
    const completeSpy = vi.spyOn(svc, 'completeIrText').mockResolvedValue({
      providerId: 'p-frontier',
      modelId: 'gpt-5',
      protocol: 'openai-chat',
      text: '{"goals":["g"],"decisions":[],"modifiedFiles":[],"openTodos":[],"constraints":[],"latestState":"ok"}',
      response: {
        id: 'resp-ckpt-1',
        model: 'gpt-5',
        parts: [
          {
            kind: 'text',
            text: '{"goals":["g"],"decisions":[],"modifiedFiles":[],"openTodos":[],"constraints":[],"latestState":"ok"}'
          }
        ],
        stopReason: 'end_turn',
        usage: { inputTokens: 100, outputTokens: 40, cacheReadTokens: 0, cacheCreationTokens: 0 }
      },
      usage: { inputTokens: 100, outputTokens: 40, cacheReadTokens: 0, cacheCreationTokens: 0 }
    })

    const out = await tryRunHandoffCheckpointViaModelFabric(
      'summarize this',
      new AbortController().signal,
      { botId: 'bot-ckpt-1' }
    )
    expect(out?.modelUsed).toBe('p-frontier/gpt-5')
    expect(completeSpy).toHaveBeenCalledTimes(1)
    const callCtx = completeSpy.mock.calls[0]![0]
    expect(callCtx.agent).toBe('pelago-direct')
    expect(callCtx.botId).toBe('bot-ckpt-1')
    expect(callCtx.tier).toBe('frontier')
  })
})
