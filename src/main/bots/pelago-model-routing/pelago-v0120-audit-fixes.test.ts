// Regression suite for Pelago model routing & FinOps v0.1.20 audit fixes (#3, #10, #16).
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { resolveEffectiveModelPolicy } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoModelCatalogEntry,
  PelagoModelClassificationOverride
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { computeUsageEventCost } from './pelago-model-budget'
import { aggregateUsageEventRows } from './pelago-model-finops-aggregation'
import { PelagoModelLedgerStore } from './pelago-model-ledger-store'
import { resolveModelRoute } from './pelago-model-router'
import {
  recordQuotaFailoverAttempt,
  resetQuotaFailoverForTest,
  resolveFailedModelFabricTarget
} from './pelago-quota-failover-state'
import { isRateLimitFailureText } from './pelago-turn-usage-stats'

afterEach(() => {
  resetQuotaFailoverForTest()
  vi.restoreAllMocks()
})

describe('[P0-3] Zero-CLI 429 cross-provider rate-limit detection & failedProviderId resolution', () => {
  it('matches [HTTP 429]/[HTTP 529] and Chinese/DeepSeek/Anthropic rate-limit or balance phrases', () => {
    const positives = [
      '[HTTP 429] 请求过于频繁',
      '[HTTP 529] Overloaded',
      '[HTTP 503] Service temporarily unavailable',
      '当前并发超限，请稍后重试',
      '账户余额不足，请充值后重试',
      '触发频率限制',
      'API 额度不足',
      '配额用尽',
      'Insufficient balance for DeepSeek API',
      'RESOURCE_EXHAUSTED: quota exceeded'
    ]
    for (const msg of positives) {
      expect(isRateLimitFailureText(msg), `must match rate limit: ${msg}`).toBe(true)
    }
    expect(isRateLimitFailureText('SyntaxError: unexpected token')).toBe(false)
  })

  it('resolves failedProviderId from providerId/modelId and switches away from failed mf:<providerId>', () => {
    const bot = { id: 'bot-1', agent: 'pelago-direct' } as unknown as Bot
    const target = resolveFailedModelFabricTarget({
      bot,
      failedAgent: 'pelago-direct',
      record: {
        sessionId: 'sess-1',
        provider: 'pelago-direct',
        options: { model: 'deepseek-a/deepseek-chat' }
      }
    })
    expect(target.providerId).toBe('deepseek-a')
    expect(target.bareModel).toBe('deepseek-chat')

    recordQuotaFailoverAttempt(
      'sess-1',
      Date.now(),
      'pelago-direct',
      target.bareModel,
      target.providerId
    )

    const catalog: PelagoModelCatalogEntry[] = [
      {
        key: 'pelago-direct@deepseek-a::deepseek-chat',
        agent: 'pelago-direct',
        providerId: 'deepseek-a',
        modelId: 'deepseek-chat',
        displayName: 'DeepSeek A',
        tier: 'balanced',
        specialties: ['tool_use'],
        billingKind: 'api',
        quotaWeight: 1,
        pricingSource: 'estimated',
        source: 'default',
        isNewDiscovery: false,
        isCustomOnly: false,
        defaultTier: 'balanced',
        defaultSpecialties: ['tool_use'],
        defaultBillingKind: 'api',
        defaultQuotaWeight: 1,
        botToolsOff: false,
        installed: true,
        health: 'healthy'
      },
      {
        key: 'pelago-direct@openai-b::gpt-4o',
        agent: 'pelago-direct',
        providerId: 'openai-b',
        modelId: 'gpt-4o',
        displayName: 'OpenAI B',
        tier: 'balanced',
        specialties: ['tool_use'],
        billingKind: 'api',
        quotaWeight: 1,
        pricingSource: 'estimated',
        source: 'default',
        isNewDiscovery: false,
        isCustomOnly: false,
        defaultTier: 'balanced',
        defaultSpecialties: ['tool_use'],
        defaultBillingKind: 'api',
        defaultQuotaWeight: 1,
        botToolsOff: false,
        installed: true,
        health: 'healthy'
      }
    ]

    const decision = resolveModelRoute(
      {
        tier: 'balanced',
        actsForOwner: true,
        excludeProviders: new Set([`mf:${target.providerId}`]),
        excludeKeys: new Set([`pelago-direct@${target.providerId}::${target.bareModel}`]),
        fallbackAgent: 'pelago-direct',
        fallbackModel: 'deepseek-chat',
        fallbackProviderId: 'deepseek-a'
      },
      resolveEffectiveModelPolicy({
        company: {
          routingMode: 'policy',
          maxTier: 'frontier',
          externalMaxTier: 'frontier'
        },
        departmentChain: [],
        bot: null
      }),
      catalog
    )
    expect(decision.providerId).toBe('openai-b')
    expect(decision.model).toBe('gpt-4o')
  })
})

describe('[P1-17] Model Hub billingKind (local/subscription) & custom quotaWeight overrides', () => {
  it('honors explicit billingKind=local ($0, quotaWeight=0), billingKind=subscription & custom quotaWeight over api default', () => {
    const overrides: PelagoModelClassificationOverride[] = [
      {
        pattern: 'pelago-direct@lan-vllm::qwen2.5-72b',
        matchKind: 'exact',
        billingKind: 'local',
        updatedAt: 1
      },
      {
        pattern: 'pelago-direct@coding-plan::claude-sonnet-4',
        matchKind: 'exact',
        billingKind: 'subscription',
        quotaWeight: 2.5,
        updatedAt: 1
      },
      {
        pattern: 'codex@relay-api::gpt-5',
        matchKind: 'exact',
        quotaWeight: 7.5,
        pricingOverride: { inputPer1MUsd: 2, outputPer1MUsd: 8 },
        updatedAt: 1
      }
    ]

    const lanLocal = computeUsageEventCost({
      agent: 'pelago-direct',
      providerId: 'lan-vllm',
      model: 'lan-vllm/qwen2.5-72b',
      overrideLookupModel: 'qwen2.5-72b',
      billingKindOverride: 'api',
      isModelFabric: true,
      reportedCostUsd: 0.42,
      overrides,
      inputTokens: 100_000,
      outputTokens: 50_000
    })
    expect(lanLocal.billingKind).toBe('local')
    expect(lanLocal.quotaWeight).toBe(0)
    expect(lanLocal.costUsd).toBe(0)
    expect(lanLocal.costBasis).toBe('free')

    const subPlan = computeUsageEventCost({
      agent: 'pelago-direct',
      providerId: 'coding-plan',
      model: 'coding-plan/claude-sonnet-4',
      overrideLookupModel: 'claude-sonnet-4',
      billingKindOverride: 'api',
      isModelFabric: true,
      overrides,
      inputTokens: 10_000,
      outputTokens: 2_000
    })
    expect(subPlan.billingKind).toBe('subscription')
    expect(subPlan.quotaWeight).toBe(2.5)

    // Cross-harness provider-scoped override (`codex@relay-api::gpt-5` read during `pelago-direct` turn)
    const crossHarness = computeUsageEventCost({
      agent: 'pelago-direct',
      providerId: 'relay-api',
      model: 'relay-api/gpt-5',
      overrideLookupModel: 'gpt-5',
      billingKindOverride: 'api',
      isModelFabric: true,
      overrides,
      inputTokens: 1_000_000,
      outputTokens: 500_000
    })
    expect(crossHarness.quotaWeight).toBe(7.5)
    expect(crossHarness.costUsd).toBeCloseTo(6, 4)
  })
})

describe('[P2-44] FinOps byModel aggregation includes cacheReadTokens', () => {
  it('accumulates cacheReadTokens per model in aggregateUsageEventRows and SQLite ledger summary', () => {
    const now = 1_800_000_000_000
    const agg = aggregateUsageEventRows(
      [
        {
          bot_id: 'bot-1',
          agent: 'pelago-direct',
          model: 'anthropic/claude-sonnet-4',
          tier: 'balanced',
          billing_kind: 'api',
          quota_weight: 1,
          input_tokens: 10_000,
          output_tokens: 2_000,
          cache_read_tokens: 80_000,
          cost_usd: 0.12,
          cost_basis: 'measured',
          routing_source: 'pelago-direct'
        },
        {
          bot_id: 'bot-1',
          agent: 'pelago-direct',
          model: 'anthropic/claude-sonnet-4',
          tier: 'balanced',
          billing_kind: 'api',
          quota_weight: 1,
          input_tokens: 5_000,
          output_tokens: 1_000,
          cache_read_tokens: 40_000,
          cost_usd: 0.06,
          cost_basis: 'measured',
          routing_source: 'pelago-direct'
        }
      ],
      7,
      now
    )
    expect(agg.totalCacheReadTokens).toBe(120_000)
    expect(agg.byModel).toHaveLength(1)
    expect(agg.byModel[0]?.cacheReadTokens).toBe(120_000)

    const ledger = PelagoModelLedgerStore.open(':memory:')
    try {
      ledger.recordUsageEvent({
        id: 'ev-cache-1',
        botId: 'bot-1',
        sessionId: 's-1',
        agent: 'pelago-direct',
        model: 'anthropic/claude-sonnet-4',
        tier: 'balanced',
        billingKind: 'api',
        quotaWeight: 1,
        inputTokens: 10_000,
        outputTokens: 2_000,
        cacheReadTokens: 90_000,
        costUsd: 0.1,
        costBasis: 'measured',
        routingSource: 'pelago-direct',
        createdAt: now - 1_000
      })
      const summary = ledger.summarizeUsage({ windowDays: 7, now })
      const row = summary.byModel?.[0] as { cacheReadTokens?: number } | undefined
      expect(row?.cacheReadTokens).toBe(90_000)
    } finally {
      ledger.close()
    }
  })
})
