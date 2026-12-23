// Pure FinOps cost-reduction & failover ROI rule engine (strictly separates measured USD, estimated USD, and quota units).
import type { PelagoModelFinopsSummary } from './pelago-model-finops-types'
import type { PelagoModelPolicy, PelagoRoutableTier } from './pelago-model-registry-schema'

export const PELAGO_ROI_MIN_CALLS = 5
export const PELAGO_ROI_FRONTIER_SHARE_THRESHOLD = 0.7
export const PELAGO_ROI_FAILOVER_RATE_THRESHOLD = 0.25
export const PELAGO_DIRECT_UNASSIGNED_BOT_ID = '__direct__'

/** True for internal pseudo-bot buckets (e.g. `__direct__`) that cannot hold a per-bot routing policy. */
export function isPseudoFinopsBotId(botId: string): boolean {
  const trimmed = botId.trim()
  return !trimmed || trimmed === PELAGO_DIRECT_UNASSIGNED_BOT_ID || /^__.*__$/.test(trimmed)
}

const TIER_RANK: Record<PelagoRoutableTier, number> = {
  economy: 0,
  balanced: 1,
  frontier: 2
}

export type PelagoFinopsRoiRecommendation =
  | {
      kind: 'frontier_overload'
      botId: string
      totalCalls: number
      frontierCalls: number
      frontierSharePct: number
      /** Strictly measured API USD spent on frontier calls for this employee. */
      frontierMeasuredUsd: number
      /** Strictly estimated USD spent on frontier calls for this employee. */
      frontierEstimatedUsd: number
      /** Strictly subscription quota units spent on frontier calls for this employee. */
      frontierQuotaUnits: number
      suggestedPatch: { routingMode: 'policy'; maxTier: 'balanced' }
    }
  | {
      kind: 'high_failover'
      botId: string
      totalCalls: number
      failoverCalls: number
      failoverRatePct: number
    }

export type PelagoFinopsRoiReport = {
  windowDays: number
  legacyHostMissingBreakdown: boolean
  recommendations: PelagoFinopsRoiRecommendation[]
}

export function isTierAlreadyCappedBelowFrontier(maxTier: PelagoRoutableTier | undefined): boolean {
  return maxTier === 'balanced' || maxTier === 'economy'
}

export function wouldWidenMaxTier(
  existingMaxTier: PelagoRoutableTier | undefined,
  nextMaxTier: PelagoRoutableTier
): boolean {
  return existingMaxTier !== undefined && TIER_RANK[nextMaxTier] > TIER_RANK[existingMaxTier]
}

function safeNonNeg(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function compareAscii(a: string, b: string): number {
  if (a === b) {
    return 0
  }
  return a < b ? -1 : 1
}

/**
 * Evaluates per-employee ledger rows for high-confidence routing ROI actions.
 * Enforces minimum sample threshold (`>= 5` calls), handles null/missing `tierCalls` safely,
 * and never mixes measured USD, estimated USD, and quota units.
 */
export function analyzePelagoFinopsRoi(
  summary: PelagoModelFinopsSummary,
  effectiveMaxTierByBot?: ReadonlyMap<string, PelagoRoutableTier | undefined>,
  fallbackMaxTier?: PelagoRoutableTier
): PelagoFinopsRoiReport {
  let legacyHostMissingBreakdown = false
  const frontierItems: Extract<PelagoFinopsRoiRecommendation, { kind: 'frontier_overload' }>[] = []
  const failoverItems: Extract<PelagoFinopsRoiRecommendation, { kind: 'high_failover' }>[] = []

  const singleTierOnly =
    summary.savingsBasis === 'single_model_direct' ||
    (summary.configuredRoutableTierCount !== undefined && summary.configuredRoutableTierCount < 2)

  for (const row of summary.byBot) {
    if (isPseudoFinopsBotId(row.botId)) {
      continue
    }
    const calls = Math.floor(safeNonNeg(row.calls))
    if (calls < PELAGO_ROI_MIN_CALLS) {
      continue
    }

    const tierCalls = row.tierCalls
    if (!tierCalls || typeof tierCalls !== 'object') {
      legacyHostMissingBreakdown = true
    } else if (!singleTierOnly) {
      const frontierCalls = Math.floor(safeNonNeg(tierCalls.frontier))
      const share = frontierCalls / calls
      const effectiveMax = effectiveMaxTierByBot?.has(row.botId)
        ? effectiveMaxTierByBot.get(row.botId)
        : fallbackMaxTier
      if (
        share >= PELAGO_ROI_FRONTIER_SHARE_THRESHOLD &&
        !isTierAlreadyCappedBelowFrontier(effectiveMax)
      ) {
        frontierItems.push({
          kind: 'frontier_overload',
          botId: row.botId,
          totalCalls: calls,
          frontierCalls,
          frontierSharePct: Math.min(100, Math.round(share * 100)),
          frontierMeasuredUsd: safeNonNeg(row.tierMeasuredCostUsd?.frontier),
          frontierEstimatedUsd: safeNonNeg(row.tierEstimatedCostUsd?.frontier),
          frontierQuotaUnits: safeNonNeg(row.tierQuotaUnits?.frontier),
          suggestedPatch: {
            routingMode: 'policy',
            maxTier: 'balanced'
          }
        })
      }
    }

    const failovers = Math.floor(safeNonNeg(row.failoverCalls))
    const failoverRate = failovers / calls
    if (failoverRate >= PELAGO_ROI_FAILOVER_RATE_THRESHOLD) {
      failoverItems.push({
        kind: 'high_failover',
        botId: row.botId,
        totalCalls: calls,
        failoverCalls: failovers,
        failoverRatePct: Math.min(100, Math.round(failoverRate * 100))
      })
    }
  }

  frontierItems.sort((a, b) =>
    b.frontierCalls !== a.frontierCalls
      ? b.frontierCalls - a.frontierCalls
      : compareAscii(a.botId, b.botId)
  )
  failoverItems.sort((a, b) =>
    b.failoverRatePct !== a.failoverRatePct
      ? b.failoverRatePct - a.failoverRatePct
      : compareAscii(a.botId, b.botId)
  )

  return {
    windowDays: summary.windowDays,
    legacyHostMissingBreakdown,
    recommendations: [...frontierItems, ...failoverItems]
  }
}

/**
 * Merges a tier-cap ROI patch into an existing bot policy without discarding unrelated fields
 * (budget, taskRules, tierChains, inheritParent) and NEVER widens an existing stricter cap
 * (including `economy` or fail-closed corrupt locks).
 */
export function mergePelagoRoiPolicyPatch(
  existing: PelagoModelPolicy | null | undefined,
  patch: { routingMode: 'policy'; maxTier: 'balanced' | 'economy' }
): PelagoModelPolicy | null {
  if (wouldWidenMaxTier(existing?.maxTier, patch.maxTier)) {
    return null
  }
  return {
    ...existing,
    routingMode: patch.routingMode,
    maxTier: patch.maxTier
  }
}
