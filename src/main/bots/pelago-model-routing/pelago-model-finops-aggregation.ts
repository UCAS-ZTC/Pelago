// Pure FinOps usage row aggregation separating measured USD, estimated USD, local free, and quotaWeight.
import type {
  PelagoModelAgentUsageRow,
  PelagoModelBotUsageRow,
  PelagoModelBreakdownRow,
  PelagoModelFinopsSummary,
  PelagoModelTierUsageBucket
} from '../../../shared/ztc-bots/pelago-model-finops-types'
import {
  PELAGO_ROUTABLE_TIERS,
  type PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'

// Reference frontier rates used strictly to compute estimated savings vs running every call on frontier.
export const FRONTIER_REF_INPUT_PER_1M = 10
export const FRONTIER_REF_OUTPUT_PER_1M = 35
export const FRONTIER_REF_CACHE_READ_PER_1M = 1.5
export const FRONTIER_REF_QUOTA_WEIGHT = 5

export type RawUsageEventRow = {
  bot_id: string
  agent: string
  model?: string | null
  tier: string
  billing_kind: string
  quota_weight: number
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_creation_tokens?: number
  cost_usd: number
  cost_basis: string
  routing_source: string
  /** Optional SQL GROUP BY call count (defaults to 1 for ungrouped event rows). */
  calls?: number
  /** Optional SQL-computed per-row sum of frontier baseline USD. */
  baseline_usd?: number
}

export function safeNonNegNumber(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

export function safeNonNegInt(value: number | undefined): number {
  return Math.floor(safeNonNegNumber(value))
}

export function roundUsd(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

export function roundQuota(value: number): number {
  return Math.round(value * 100) / 100
}

function roundTierRecord(
  record: Partial<Record<PelagoRoutableTier, number>> | undefined,
  roundFn: (value: number) => number
): Partial<Record<PelagoRoutableTier, number>> {
  const out: Partial<Record<PelagoRoutableTier, number>> = {}
  for (const tier of PELAGO_ROUTABLE_TIERS) {
    const val = record?.[tier]
    if (typeof val === 'number' && val > 0) {
      out[tier] = roundFn(val)
    }
  }
  return out
}

export type PelagoModelBreakdownRowWithCache = PelagoModelBreakdownRow & {
  cacheReadTokens: number
}

export function aggregateUsageEventRows(
  rows: readonly RawUsageEventRow[],
  windowDays: number,
  now: number
): Omit<PelagoModelFinopsSummary, 'budgetAlerts' | 'byModel'> & {
  byModel: PelagoModelBreakdownRowWithCache[]
} {
  const tierMap = new Map<PelagoRoutableTier, PelagoModelTierUsageBucket>(
    PELAGO_ROUTABLE_TIERS.map((tier) => [
      tier,
      {
        tier,
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        measuredCostUsd: 0,
        estimatedCostUsd: 0,
        quotaUnits: 0
      }
    ])
  )
  const agentMap = new Map<string, PelagoModelAgentUsageRow>()
  const modelMap = new Map<string, PelagoModelBreakdownRowWithCache>()
  const botMap = new Map<string, PelagoModelBotUsageRow>()

  let totalCalls = 0
  let totalInputTokens = 0
  let totalOutputTokens = 0
  let totalCacheReadTokens = 0
  let measuredCostUsd = 0
  let estimatedCostUsd = 0
  let totalQuotaUnits = 0
  let frontierBaselineUsd = 0
  let frontierBaselineQuotaUnits = 0
  let failoverCalls = 0

  for (const r of rows) {
    const tier: PelagoRoutableTier =
      r.tier === 'economy' || r.tier === 'frontier' ? r.tier : 'balanced'
    const inTok = safeNonNegInt(r.input_tokens)
    const outTok = safeNonNegInt(r.output_tokens)
    const cacheTok = safeNonNegInt(r.cache_read_tokens)
    const cacheCreateTok = safeNonNegInt(r.cache_creation_tokens)
    const cost = safeNonNegNumber(r.cost_usd)
    const measured = r.cost_basis === 'measured' ? cost : 0
    const estimated = r.cost_basis === 'estimated' ? cost : 0
    const rawQuota = safeNonNegNumber(r.quota_weight)
    const callCount = r.calls === undefined ? 1 : safeNonNegInt(r.calls)
    if (callCount <= 0) {
      continue
    }
    const quota = r.billing_kind !== 'local' ? (rawQuota > 0 ? rawQuota : callCount) : 0
    const isFailover = r.routing_source === 'failover'
    totalCalls += callCount
    totalInputTokens += inTok + cacheCreateTok
    totalOutputTokens += outTok
    totalCacheReadTokens += cacheTok
    measuredCostUsd += measured
    estimatedCostUsd += estimated
    totalQuotaUnits += quota
    if (isFailover) {
      failoverCalls += callCount
    }
    if (r.billing_kind !== 'local') {
      frontierBaselineQuotaUnits +=
        tier === 'frontier' ? quota : Math.max(quota, FRONTIER_REF_QUOTA_WEIGHT * callCount)
    }
    // Only compute frontier baseline on priced non-local calls so free local models don't inflate savings to 99%.
    const isPricedCall = r.billing_kind !== 'local' && !(r.cost_basis === 'free' && cost <= 0)
    if (isPricedCall) {
      if (r.baseline_usd !== undefined) {
        frontierBaselineUsd += safeNonNegNumber(r.baseline_usd)
      } else if (tier === 'frontier') {
        frontierBaselineUsd += cost
      } else {
        const tokenBaseline =
          ((inTok + cacheCreateTok) / 1_000_000) * FRONTIER_REF_INPUT_PER_1M +
          (outTok / 1_000_000) * FRONTIER_REF_OUTPUT_PER_1M +
          (cacheTok / 1_000_000) * FRONTIER_REF_CACHE_READ_PER_1M
        frontierBaselineUsd += Math.max(cost, tokenBaseline)
      }
    }

    const tb = tierMap.get(tier)!
    tb.calls += callCount
    tb.inputTokens += inTok + cacheCreateTok
    tb.outputTokens += outTok
    tb.cacheReadTokens += cacheTok
    tb.measuredCostUsd += measured
    tb.estimatedCostUsd += estimated
    tb.quotaUnits += quota

    const ab = agentMap.get(r.agent) ?? {
      agent: r.agent,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      measuredCostUsd: 0,
      estimatedCostUsd: 0,
      quotaUnits: 0
    }
    ab.calls += callCount
    ab.inputTokens += inTok + cacheCreateTok
    ab.outputTokens += outTok
    ab.measuredCostUsd += measured
    ab.estimatedCostUsd += estimated
    ab.quotaUnits += quota
    agentMap.set(r.agent, ab)

    const modelKey = r.model?.trim() || r.agent
    const mb = modelMap.get(modelKey) ?? {
      model: modelKey,
      agent: r.agent,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      measuredCostUsd: 0,
      estimatedCostUsd: 0,
      quotaUnits: 0
    }
    mb.calls += callCount
    mb.inputTokens += inTok + cacheCreateTok
    mb.outputTokens += outTok
    mb.cacheReadTokens += cacheTok
    mb.measuredCostUsd += measured
    mb.estimatedCostUsd += estimated
    mb.quotaUnits += quota
    modelMap.set(modelKey, mb)

    const bb = botMap.get(r.bot_id) ?? {
      botId: r.bot_id,
      calls: 0,
      measuredCostUsd: 0,
      estimatedCostUsd: 0,
      quotaUnits: 0,
      failoverCalls: 0,
      tierCalls: {},
      tierMeasuredCostUsd: {},
      tierEstimatedCostUsd: {},
      tierQuotaUnits: {}
    }
    bb.calls += callCount
    bb.measuredCostUsd += measured
    bb.estimatedCostUsd += estimated
    bb.quotaUnits += quota
    if (bb.tierCalls) {
      bb.tierCalls[tier] = (bb.tierCalls[tier] ?? 0) + callCount
    }
    if (measured > 0 && bb.tierMeasuredCostUsd) {
      bb.tierMeasuredCostUsd[tier] = (bb.tierMeasuredCostUsd[tier] ?? 0) + measured
    }
    if (estimated > 0 && bb.tierEstimatedCostUsd) {
      bb.tierEstimatedCostUsd[tier] = (bb.tierEstimatedCostUsd[tier] ?? 0) + estimated
    }
    if (quota > 0 && bb.tierQuotaUnits) {
      bb.tierQuotaUnits[tier] = (bb.tierQuotaUnits[tier] ?? 0) + quota
    }
    if (isFailover) {
      bb.failoverCalls += callCount
    }
    botMap.set(r.bot_id, bb)
  }

  const actualUsd = measuredCostUsd + estimatedCostUsd
  const savingsUsd = Math.max(0, frontierBaselineUsd - actualUsd)
  const savedQuota = Math.max(0, frontierBaselineQuotaUnits - totalQuotaUnits)
  const savingsPct =
    frontierBaselineUsd > 0
      ? Math.min(99, Math.round((savingsUsd / frontierBaselineUsd) * 100))
      : frontierBaselineQuotaUnits > 0
        ? Math.min(99, Math.round((savedQuota / frontierBaselineQuotaUnits) * 100))
        : 0

  return {
    windowDays,
    generatedAt: now,
    totalCalls,
    totalInputTokens,
    totalOutputTokens,
    totalCacheReadTokens,
    measuredCostUsd: roundUsd(measuredCostUsd),
    estimatedCostUsd: roundUsd(estimatedCostUsd),
    totalQuotaUnits: roundQuota(totalQuotaUnits),
    frontierBaselineUsd: roundUsd(frontierBaselineUsd),
    estimatedSavingsUsd: roundUsd(savingsUsd),
    estimatedSavingsPercent: savingsPct,
    frontierBaselineQuotaUnits: roundQuota(frontierBaselineQuotaUnits),
    savedQuotaUnits: roundQuota(savedQuota),
    failoverCalls,
    byTier: [...tierMap.values()].map((b) => ({
      ...b,
      measuredCostUsd: roundUsd(b.measuredCostUsd),
      estimatedCostUsd: roundUsd(b.estimatedCostUsd),
      quotaUnits: roundQuota(b.quotaUnits)
    })),
    byAgent: [...agentMap.values()]
      .toSorted((a, b) => b.calls - a.calls)
      .map((a) => ({
        ...a,
        measuredCostUsd: roundUsd(a.measuredCostUsd),
        estimatedCostUsd: roundUsd(a.estimatedCostUsd),
        quotaUnits: roundQuota(a.quotaUnits)
      })),
    byModel: [...modelMap.values()]
      .toSorted((a, b) => b.calls - a.calls)
      .map((m) => ({
        ...m,
        measuredCostUsd: roundUsd(m.measuredCostUsd),
        estimatedCostUsd: roundUsd(m.estimatedCostUsd),
        quotaUnits: roundQuota(m.quotaUnits)
      })),
    byBot: [...botMap.values()]
      .toSorted((a, b) => b.calls - a.calls)
      .map((b) => ({
        ...b,
        measuredCostUsd: roundUsd(b.measuredCostUsd),
        estimatedCostUsd: roundUsd(b.estimatedCostUsd),
        quotaUnits: roundQuota(b.quotaUnits),
        tierCalls: roundTierRecord(b.tierCalls, (v) => Math.floor(v)),
        tierMeasuredCostUsd: roundTierRecord(b.tierMeasuredCostUsd, roundUsd),
        tierEstimatedCostUsd: roundTierRecord(b.tierEstimatedCostUsd, roundUsd),
        tierQuotaUnits: roundTierRecord(b.tierQuotaUnits, roundQuota)
      }))
  }
}
