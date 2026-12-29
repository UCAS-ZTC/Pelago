// P2-2 comprehensive tests: 3-tier auto-routing, failure escalation guardrails, transparent 4-way ledger, CLI telemetry, and Engineering Mode scope authz.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  resolveEffectiveModelPolicy,
  stepUpTier
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type { PelagoModelCatalogEntry } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { PELAGO_MODEL_FINOPS_METHOD } from '../../runtime/rpc/methods/pelago-model-finops-method'
import { attachBotCliAuthToContext } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import { isNonEscalatableErrorText } from './pelago-auto-escalation'
import { computeUsageEventCost, evaluateBotBudgetStatus } from './pelago-model-budget'
import { PelagoModelLedgerStore } from './pelago-model-ledger-store'
import { resolveModelRoute } from './pelago-model-router'
import {
  extractTurnContextUsageTokens,
  extractTurnUsageStats
} from './pelago-turn-usage-stats'

const tempDirs: string[] = []
const openStores: PelagoModelLedgerStore[] = []

function makeTempLedger(): PelagoModelLedgerStore {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-p2-2-ledger-'))
  tempDirs.push(dir)
  const store = PelagoModelLedgerStore.open(join(dir, 'ledger.sqlite'))
  openStores.push(store)
  return store
}

function makeEntry(input: {
  agent: PelagoModelCatalogEntry['agent']
  providerId?: string
  modelId: string
  tier: PelagoModelCatalogEntry['tier']
  specialties?: PelagoModelCatalogEntry['specialties']
  billingKind?: PelagoModelCatalogEntry['billingKind']
  quotaWeight?: number
}): PelagoModelCatalogEntry {
  const scope = input.providerId ? `${input.agent}@${input.providerId}` : input.agent
  const specialties = input.specialties ?? ['tool_use']
  const billingKind = input.billingKind ?? 'api'
  const quotaWeight =
    input.quotaWeight ?? (input.tier === 'frontier' ? 3 : input.tier === 'balanced' ? 1 : 0.3)
  return {
    key: `${scope}:${input.modelId}`,
    agent: input.agent,
    ...(input.providerId ? { providerId: input.providerId } : {}),
    modelId: input.modelId,
    displayName: input.modelId,
    tier: input.tier,
    defaultTier: input.tier,
    specialties,
    defaultSpecialties: specialties,
    billingKind,
    defaultBillingKind: billingKind,
    quotaWeight,
    defaultQuotaWeight: quotaWeight,
    installed: true,
    botToolsOff: false,
    health: 'healthy',
    source: 'default',
    pricingSource: 'estimated',
    isNewDiscovery: false,
    isCustomOnly: false
  }
}

afterEach(() => {
  while (openStores.length > 0) {
    openStores.pop()?.close()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('P2-2 three-tier auto-routing & escalation guardrails', () => {
  const defaultPolicy = resolveEffectiveModelPolicy({})
  const strictExternalPolicy = resolveEffectiveModelPolicy({
    company: { externalMaxTier: 'economy' }
  })
  const catalog: PelagoModelCatalogEntry[] = [
    makeEntry({
      agent: 'pelago-direct',
      providerId: 'prov-eco',
      modelId: 'fast-mini',
      tier: 'economy',
      specialties: ['tool_use', 'speed']
    }),
    makeEntry({
      agent: 'pelago-direct',
      providerId: 'prov-bal',
      modelId: 'workhorse-pro',
      tier: 'balanced',
      specialties: ['tool_use', 'coding']
    }),
    makeEntry({
      agent: 'pelago-direct',
      providerId: 'prov-frt',
      modelId: 'architect-max',
      tier: 'frontier',
      specialties: ['tool_use', 'coding', 'debugging', 'reasoning']
    })
  ]

  it('routes all daily scenarios into distinct default tiers and enforces externalMaxTier', () => {
    const reportRoute = resolveModelRoute(
      {
        taskKind: 'report_upward',
        actsForOwner: true,
        allowHttpDirect: true,
        fallbackAgent: 'pelago-direct'
      },
      defaultPolicy,
      catalog
    )
    expect(reportRoute.tier).toBe('economy')
    expect(reportRoute.model).toBe('fast-mini')

    const triageRoute = resolveModelRoute(
      {
        taskKind: 'group_triage',
        actsForOwner: true,
        allowHttpDirect: true,
        fallbackAgent: 'pelago-direct'
      },
      defaultPolicy,
      catalog
    )
    expect(triageRoute.tier).toBe('economy')

    const generalDelegation = resolveModelRoute(
      {
        taskKind: 'delegation_general',
        actsForOwner: true,
        allowHttpDirect: true,
        fallbackAgent: 'pelago-direct'
      },
      defaultPolicy,
      catalog
    )
    expect(generalDelegation.tier).toBe('balanced')
    expect(generalDelegation.model).toBe('workhorse-pro')

    const codeDelegation = resolveModelRoute(
      {
        taskKind: 'delegation_code',
        actsForOwner: true,
        allowHttpDirect: true,
        fallbackAgent: 'pelago-direct'
      },
      defaultPolicy,
      catalog
    )
    expect(codeDelegation.tier).toBe('frontier')
    expect(codeDelegation.model).toBe('architect-max')

    // Non-owner / external wake MUST be clamped by externalMaxTier (default balanced, or economy when tightened).
    const externalDefault = resolveModelRoute(
      {
        taskKind: 'delegation_code',
        actsForOwner: false,
        allowHttpDirect: true,
        fallbackAgent: 'pelago-direct'
      },
      defaultPolicy,
      catalog
    )
    expect(externalDefault.tier).toBe('balanced')
    expect(externalDefault.cappedByExternal).toBe(true)

    const externalStrict = resolveModelRoute(
      {
        taskKind: 'delegation_code',
        actsForOwner: false,
        allowHttpDirect: true,
        fallbackAgent: 'pelago-direct'
      },
      strictExternalPolicy,
      catalog
    )
    expect(externalStrict.tier).toBe('economy')
    expect(externalStrict.cappedByExternal).toBe(true)

    // Budget hard-lock forces economy even on frontier tasks.
    const budgetLocked = resolveModelRoute(
      {
        taskKind: 'delegation_code',
        actsForOwner: true,
        allowHttpDirect: true,
        budgetHardLocked: true,
        fallbackAgent: 'pelago-direct'
      },
      defaultPolicy,
      catalog
    )
    expect(budgetLocked.tier).toBe('economy')
    expect(budgetLocked.cappedByBudget).toBe(true)
  })

  it('steps up one tier at a time and refuses escalation on 429 / auth / budget / cancel errors', () => {
    expect(stepUpTier('economy')).toBe('balanced')
    expect(stepUpTier('balanced')).toBe('frontier')
    expect(stepUpTier('frontier')).toBeNull()

    expect(isNonEscalatableErrorText('HTTP 429 Too Many Requests: rate limit exceeded')).toBe(true)
    expect(isNonEscalatableErrorText('401 Unauthorized invalid api key')).toBe(true)
    expect(isNonEscalatableErrorText('Daily budget hard cap reached')).toBe(true)
    expect(isNonEscalatableErrorText('Turn canceled by user')).toBe(true)
    expect(isNonEscalatableErrorText('Turn interrupted')).toBe(true)
    expect(isNonEscalatableErrorText('ENOENT: file not found in workspace')).toBe(false)
    expect(isNonEscalatableErrorText('author field missing in response')).toBe(false)
    expect(isNonEscalatableErrorText('Invalid JSON schema output from model')).toBe(false)
    expect(isNonEscalatableErrorText('Test suite assertion failed on edge case')).toBe(false)
  })
})

describe('P2-2 transparent 4-way cost basis, SQLite ledger & Engineering Mode scope', () => {
  it('separates measured API, estimated API, native unmetered, and local free accurately', () => {
    const nativeUnmetered = computeUsageEventCost({
      agent: 'claude',
      model: 'claude-sonnet-4-6',
      overrides: [],
      inputTokens: 4_000,
      outputTokens: 1_200,
      tokensEstimated: true,
      nativeUnmetered: true
    })
    expect(nativeUnmetered.costBasis).toBe('unmetered')
    expect(nativeUnmetered.costUsd).toBe(0)
    expect(nativeUnmetered.quotaWeight).toBeGreaterThan(0)

    const estimatedWithReported = computeUsageEventCost({
      agent: 'pelago-direct',
      model: 'gpt-5-mini',
      overrides: [],
      inputTokens: 2_000,
      outputTokens: 800,
      tokensEstimated: true,
      reportedCostUsd: 0.012
    })
    expect(estimatedWithReported.costBasis).toBe('estimated')
    expect(estimatedWithReported.costUsd).toBe(0.012)

    const measuredDirect = computeUsageEventCost({
      agent: 'pelago-direct',
      model: 'gpt-5-mini',
      overrides: [],
      inputTokens: 2_000,
      outputTokens: 800,
      tokensEstimated: false,
      reportedCostUsd: 0.0085
    })
    expect(measuredDirect.costBasis).toBe('measured')
    expect(measuredDirect.costUsd).toBe(0.0085)

    const localFree = computeUsageEventCost({
      agent: 'pelago-direct',
      providerId: 'ollama-local',
      model: 'qwen3-coder',
      overrides: [],
      inputTokens: 3_000,
      outputTokens: 1_000,
      tokensEstimated: false,
      billingKindOverride: 'local'
    })
    expect(localFree.costBasis).toBe('free')
    expect(localFree.costUsd).toBe(0)
  })

  it('aggregates byTaskKind, byScope, recentRoutes, excludes unmetered from USD baseline, and enforces scope authz', async () => {
    const store = makeTempLedger()
    const now = Date.now()

    expect(
      store.recordUsageEvent({
        id: 'ev-1',
        botId: 'bot-chief',
        sessionId: 'sess-chief',
        agent: 'pelago-direct',
        model: 'group/gm',
        tier: 'economy',
        billingKind: 'api',
        quotaWeight: 0.3,
        routingSource: 'auto-route',
        taskKind: 'report_upward',
        routingReason: 'task=report_upward · tier=economy',
        usageScope: 'company',
        tokenSource: 'gateway',
        inputTokens: 1200,
        outputTokens: 400,
        costUsd: 0.002,
        costBasis: 'measured',
        createdAt: now - 3000
      })
    ).toBe(true)

    expect(
      store.recordUsageEvent({
        id: 'ev-2',
        botId: 'bot-eng',
        sessionId: 'sess-eng',
        agent: 'pelago-direct',
        model: 'group/gm',
        tier: 'frontier',
        billingKind: 'api',
        quotaWeight: 3,
        routingSource: 'escalation',
        taskKind: 'delegation_code',
        escalatedFromTier: 'balanced',
        routingReason: 'auto-escalate balanced->frontier',
        usageScope: 'company',
        tokenSource: 'gateway',
        inputTokens: 4000,
        outputTokens: 1800,
        costUsd: 0.045,
        costBasis: 'estimated',
        createdAt: now - 2000
      })
    ).toBe(true)

    expect(
      store.recordUsageEvent({
        id: 'ev-3',
        botId: '__engineering__',
        sessionId: 'sess-ide-1',
        agent: 'claude',
        model: 'claude-sonnet-4-6',
        tier: 'balanced',
        billingKind: 'subscription',
        quotaWeight: 1,
        routingSource: 'user',
        usageScope: 'engineering',
        tokenSource: 'cli_context',
        inputTokens: 18_000,
        outputTokens: 3_200,
        costUsd: 0,
        costBasis: 'unmetered',
        createdAt: now - 1000
      })
    ).toBe(true)

    const all = store.summarizeUsage({ windowDays: 7, includeRecentRoutes: true })
    expect(all.totalCalls).toBe(3)
    expect(all.measuredCalls).toBe(1)
    expect(all.estimatedCalls).toBe(1)
    expect(all.unmeteredCalls).toBe(1)
    expect(all.escalationCalls).toBe(1)
    expect(all.measuredCostUsd).toBeCloseTo(0.002, 5)
    expect(all.estimatedCostUsd).toBeCloseTo(0.045, 5)
    expect(all.byTaskKind?.find((r) => r.taskKind === 'report_upward')?.tierCalls.economy).toBe(1)
    expect(all.byTaskKind?.find((r) => r.taskKind === 'delegation_code')?.tierCalls.frontier).toBe(1)
    expect(all.byScope?.find((r) => r.scope === 'company')?.calls).toBe(2)
    expect(all.byScope?.find((r) => r.scope === 'engineering')?.calls).toBe(1)
    expect(all.recentRoutes?.[0]?.usageScope).toBe('engineering')
    expect(all.recentRoutes?.[1]?.escalatedFromTier).toBe('balanced')

    // Unmetered native subscription turns MUST NOT trigger USD budget hard-lock.
    const engOnly = store.summarizeUsage({ windowDays: 7, scope: 'engineering' })
    expect(engOnly.totalCalls).toBe(1)
    expect(engOnly.measuredCostUsd).toBe(0)
    expect(engOnly.estimatedCostUsd).toBe(0)
    expect(engOnly.frontierBaselineUsd).toBe(0)
    const totals = store.readBotSpendTotals('__engineering__')
    expect(totals.dailyUsd).toBe(0)
    expect(totals.dailyQuotaUnits).toBeGreaterThan(0)
    expect(
      evaluateBotBudgetStatus('__engineering__', { dailyHardUsd: 0.01 }, totals).hardLocked
    ).toBe(false)

    // Engineering Mode personal IDE spend MUST NOT trip Company budget hard caps!
    const syntheticApiKey = ['sk', '1234567890abcdefghijklmnop'].join('-')
    store.recordUsageEvent({
      id: 'ev-eng-paid',
      botId: '__engineering__',
      sessionId: 'sess-ide-2',
      agent: 'pelago-direct',
      model: 'openai/gpt-5',
      tier: 'frontier',
      billingKind: 'api',
      quotaWeight: 3,
      routingSource: 'user',
      routingReason: `Bearer ${syntheticApiKey}`,
      usageScope: 'engineering',
      tokenSource: 'gateway',
      inputTokens: 100_000,
      outputTokens: 50_000,
      costUsd: 12.5,
      costBasis: 'measured',
      createdAt: now - 500
    })
    const companyTotals = store.readCompanySpendTotals(now)
    expect(companyTotals.dailyUsd).toBeCloseTo(0.047, 5)
    expect(
      evaluateBotBudgetStatus('company', { dailyHardUsd: 1 }, companyTotals).hardLocked
    ).toBe(false)
    // Secrets inside routingReason MUST be redacted before persistence.
    const latestAll = store.summarizeUsage({ windowDays: 7, includeRecentRoutes: true })
    expect(latestAll.recentRoutes?.[0]?.routingReason).not.toContain(syntheticApiKey)

    // Non-owner verified bot caller MUST be rejected when requesting `scope: 'engineering'` or `'all'`.
    const botCtx = {
      caller: { kind: 'local-cli' as const },
      runtime: {
        bots: {
          enabled: () => true,
          list: () => [{ id: 'bot-chief', name: 'Chief', chatSessionId: 'sess-1' }]
        },
        lookAround: { botOfLook: (sid: string) => (sid === 'sess-1' ? 'bot-chief' : null) },
        pelagoOrg: { listDepartments: async () => [] }
      }
    }
    attachBotCliAuthToContext(botCtx, { kind: 'session', sessionId: 'sess-1' })
    await expect(
      PELAGO_MODEL_FINOPS_METHOD.handler(
        { windowDays: 7, scope: 'engineering', callerSessionId: 'sess-1' } as never,
        botCtx as never
      )
    ).rejects.toThrow(/company FinOps/i)
    await expect(
      PELAGO_MODEL_FINOPS_METHOD.handler(
        { windowDays: 7, scope: 'all', callerSessionId: 'sess-1' } as never,
        botCtx as never
      )
    ).rejects.toThrow(/company FinOps/i)
  })

  it('extracts real CLI contextUsage tokens and bounds tool-call/output char stats cleanly', () => {
    const ctx = extractTurnContextUsageTokens(
      {
        turnId: 't1',
        status: 'completed',
        contextUsage: {
          used: {
            kind: 'estimate',
            usage: {
              inputTokens: 12_000,
              outputTokens: 3_000,
              cacheReadInputTokens: 4_500,
              cacheCreationInputTokens: 200
            }
          }
        }
      } as never,
      50,
      20
    )
    expect(ctx).toEqual({
      inputTokens: 12_000,
      outputTokens: 3_000,
      cacheReadTokens: 4_500,
      cacheCreationTokens: 200,
      tokenSource: 'cli_context',
      tokensEstimated: false
    })

    const opener = [
      {
        itemId: 'item-u1',
        body: {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: 'Inspect the build failure' }]
        }
      }
    ] as unknown as AgentJournalRenderItem[]
    const items = [
      {
        itemId: 'item-t1',
        body: { kind: 'tool', command: 'rg CS0592', output: 'x'.repeat(2_000) }
      },
      {
        itemId: 'item-a1',
        body: {
          kind: 'message',
          role: 'assistant',
          provider: 'pelago-direct',
          model: 'group/gm',
          blocks: [{ type: 'text', text: 'Fixed the attribute cleanly.' }],
          pelagoRouting: {
            tier: 'frontier',
            source: 'escalation',
            taskKind: 'delegation_code',
            escalatedFromTier: 'balanced'
          }
        }
      }
    ] as unknown as AgentJournalRenderItem[]
    const stats = extractTurnUsageStats(items, opener)
    expect(stats.inputChars).toBeGreaterThan(2_000)
    expect(stats.outputChars).toBeGreaterThan(20)
    expect(stats.taskKind).toBe('delegation_code')
    expect(stats.escalatedFromTier).toBe('balanced')
  })
})
