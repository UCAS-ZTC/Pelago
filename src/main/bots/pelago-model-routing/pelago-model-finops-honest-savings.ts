// Honest multi-tier FinOps savings reconciliation against real configured higher-tier models.
import type {
  PelagoFinopsSavingsBasis,
  PelagoModelFinopsSummary,
  PelagoModelTierUsageBucket
} from '../../../shared/ztc-bots/pelago-model-finops-types'
import {
  defaultEstimatedPricing,
  formatModelRegistryKey
} from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoModelCatalogEntry,
  PelagoModelPolicy,
  PelagoRoutableTier,
  PelagoRoutingMode
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { roundQuota, roundUsd } from './pelago-model-finops-aggregation'

const TIER_RANK: Record<PelagoRoutableTier, number> = { economy: 0, balanced: 1, frontier: 2 }

export type HonestSavingsPolicyContext = {
  routingMode?: PelagoRoutingMode
  maxTier?: PelagoRoutableTier
  tierChains?: PelagoModelPolicy['tierChains']
}

function isHealthyRoutableEntry(entry: PelagoModelCatalogEntry, maxTierRank: number): boolean {
  return (
    entry.tier !== 'excluded' &&
    TIER_RANK[entry.tier] <= maxTierRank &&
    entry.installed &&
    entry.health !== 'unauthenticated' &&
    entry.health !== 'not_installed'
  )
}

const isMeteredApiEntry = (entry: PelagoModelCatalogEntry): boolean =>
  entry.billingKind !== 'local' && entry.billingKind !== 'subscription'

function resolveEntryRates(entry: PelagoModelCatalogEntry) {
  const p = entry.pricing ?? defaultEstimatedPricing(entry.tier, entry.billingKind).pricing
  return {
    inputPer1MUsd: p?.inputPer1MUsd ?? 0,
    outputPer1MUsd: p?.outputPer1MUsd ?? 0,
    cacheReadPer1MUsd: p?.cacheReadPer1MUsd ?? 0
  }
}

function pickRealBaselineModel(
  healthy: readonly PelagoModelCatalogEntry[],
  policy: HonestSavingsPolicyContext | null
): {
  tier: PelagoRoutableTier
  label: string
  quotaWeight: number
  inputPer1MUsd: number
  outputPer1MUsd: number
  cacheReadPer1MUsd: number
} | null {
  const byKey = new Map(healthy.map((entry) => [entry.key.toLowerCase(), entry]))
  for (const tier of ['frontier', 'balanced'] as const) {
    // 1. Prefer user's explicitly prioritized model whose actual tier matches `tier`.
    for (const ref of policy?.tierChains?.[tier] ?? []) {
      if (!ref.model) {
        continue
      }
      const key = formatModelRegistryKey(ref.agent, ref.model, ref.providerId).toLowerCase()
      const hit = byKey.get(key)
      if (hit && hit.tier === tier && isMeteredApiEntry(hit)) {
        const p = resolveEntryRates(hit)
        if (p.inputPer1MUsd > 0 || p.outputPer1MUsd > 0) {
          return {
            tier,
            label: hit.displayName || hit.modelId,
            quotaWeight: hit.quotaWeight > 0 ? hit.quotaWeight : tier === 'frontier' ? 5 : 1,
            ...p
          }
        }
      }
    }
    // 2. Otherwise pick the median/representative healthy metered model in this tier (avoid cherry-picking max outlier).
    const candidates = healthy
      .filter((entry) => entry.tier === tier && isMeteredApiEntry(entry))
      .toSorted((a, b) => {
        const pa = resolveEntryRates(a)
        const pb = resolveEntryRates(b)
        return pa.inputPer1MUsd + pa.outputPer1MUsd - (pb.inputPer1MUsd + pb.outputPer1MUsd)
      })
    const representative = candidates[Math.floor((candidates.length - 1) / 2)]
    if (representative) {
      const p = resolveEntryRates(representative)
      if (p.inputPer1MUsd > 0 || p.outputPer1MUsd > 0) {
        return {
          tier,
          label: representative.displayName || representative.modelId,
          quotaWeight: representative.quotaWeight > 0 ? representative.quotaWeight : tier === 'frontier' ? 5 : 1,
          ...p
        }
      }
    }
  }
  return null
}

function tierPricedCalls(bucket: PelagoModelTierUsageBucket): number {
  const metered = Math.max(0, bucket.calls - (bucket.unmeteredCalls ?? 0) - (bucket.localFreeCalls ?? 0))
  return bucket.measuredCostUsd + bucket.estimatedCostUsd > 0 ? metered : 0
}

function zeroSavings<T extends Omit<PelagoModelFinopsSummary, 'budgetAlerts'>>(
  summary: T,
  basis: PelagoFinopsSavingsBasis,
  meta: {
    configuredRoutableTierCount?: number
    activeTierCount: number
    distinctModelsUsed: number
  }
): T {
  const actualUsd = roundUsd(summary.measuredCostUsd + summary.estimatedCostUsd)
  return {
    ...summary,
    frontierBaselineUsd: actualUsd,
    estimatedSavingsUsd: 0,
    estimatedSavingsPercent: 0,
    frontierBaselineQuotaUnits: roundQuota(summary.totalQuotaUnits),
    savedQuotaUnits: 0,
    savingsBasis: basis,
    ...(meta.configuredRoutableTierCount !== undefined
      ? { configuredRoutableTierCount: meta.configuredRoutableTierCount }
      : {}),
    activeTierCount: meta.activeTierCount,
    distinctModelsUsed: meta.distinctModelsUsed,
    savingsBaselineLabel: null
  }
}

/** Fail-closed fallback when live catalog could not be loaded (never exposes virtual savings). */
export function failClosedFinopsSavings<
  T extends Omit<PelagoModelFinopsSummary, 'budgetAlerts'>
>(summary: T): T {
  const activeTierCount = summary.byTier.filter((b) => b.calls > 0).length
  const distinctModelsUsed = summary.byModel?.length ?? 0
  if (summary.totalCalls <= 0) {
    return zeroSavings(summary, 'no_usage', { activeTierCount, distinctModelsUsed })
  }
  const actualUsd = summary.measuredCostUsd + summary.estimatedCostUsd
  if (actualUsd <= 0) {
    return zeroSavings(summary, 'unmetered_or_local_only', { activeTierCount, distinctModelsUsed })
  }
  const allFrontier = summary.byTier.every((b) => tierPricedCalls(b) === 0 || b.tier === 'frontier')
  return zeroSavings(summary, allFrontier ? 'all_frontier' : 'single_model_direct', {
    activeTierCount,
    distinctModelsUsed
  })
}

/**
 * Reconciles FinOps savings against the user's ACTUAL configured healthy multi-tier model catalog
 * bounded by the effective scoped policy (`routingMode`, `maxTier`).
 */
export function reconcileHonestFinopsSavings<
  T extends Omit<PelagoModelFinopsSummary, 'budgetAlerts'>
>(
  summary: T,
  catalogEntries: readonly PelagoModelCatalogEntry[],
  policy: HonestSavingsPolicyContext | null
): T {
  const maxTierRank = TIER_RANK[policy?.maxTier ?? 'frontier']
  const healthy = catalogEntries.filter((entry) => isHealthyRoutableEntry(entry, maxTierRank))
  const configuredTiers = new Set<PelagoRoutableTier>(
    healthy.map((e) => e.tier as PelagoRoutableTier)
  )
  const distinctConfiguredModels = new Set(healthy.map((e) => e.key.toLowerCase())).size
  const activeTierCount = summary.byTier.filter((b) => b.calls > 0).length
  const distinctModelsUsed = summary.byModel?.length ?? 0
  const meta = {
    configuredRoutableTierCount: configuredTiers.size,
    activeTierCount,
    distinctModelsUsed
  }

  if (summary.totalCalls <= 0) {
    return zeroSavings(summary, 'no_usage', meta)
  }

  const actualUsd = summary.measuredCostUsd + summary.estimatedCostUsd
  const totalPricedCalls = summary.byTier.reduce((acc, b) => acc + tierPricedCalls(b), 0)
  if (totalPricedCalls <= 0 || actualUsd <= 0) {
    return zeroSavings(summary, 'unmetered_or_local_only', meta)
  }

  const multiTierConfigured =
    configuredTiers.size >= 2 &&
    distinctConfiguredModels >= 2 &&
    policy?.routingMode !== 'fixed'
  if (!multiTierConfigured) {
    return zeroSavings(summary, 'single_model_direct', meta)
  }

  // Honest ledger rule: even with multiple tiers configured in the catalog, if 100% of calls
  // in the reporting window landed in a single tier (zero real multi-tier split occurred),
  // report honest single-tier/all-frontier status with 0% savings.
  if (activeTierCount <= 1) {
    const allFrontier = summary.byTier.every((b) => tierPricedCalls(b) === 0 || b.tier === 'frontier')
    return zeroSavings(summary, allFrontier ? 'all_frontier' : 'single_model_direct', meta)
  }

  const baseline = pickRealBaselineModel(healthy, policy)
  if (!baseline) {
    return zeroSavings(summary, 'single_model_direct', meta)
  }

  const hasLowerTierPricedCalls = summary.byTier.some(
    (b) => tierPricedCalls(b) > 0 && TIER_RANK[b.tier] < TIER_RANK[baseline.tier]
  )
  if (!hasLowerTierPricedCalls) {
    const allFrontier = summary.byTier.every((b) => tierPricedCalls(b) === 0 || b.tier === 'frontier')
    return zeroSavings(summary, allFrontier ? 'all_frontier' : 'single_model_direct', meta)
  }

  let realBaselineUsd = 0
  let realBaselineQuota = 0
  for (const b of summary.byTier) {
    const tierCost = b.measuredCostUsd + b.estimatedCostUsd
    const pricedCalls = tierPricedCalls(b)
    const nonLocalCalls = Math.max(0, b.calls - (b.localFreeCalls ?? 0))
    if (TIER_RANK[b.tier] >= TIER_RANK[baseline.tier]) {
      realBaselineQuota += b.quotaUnits
    } else if (nonLocalCalls > 0) {
      realBaselineQuota += Math.max(b.quotaUnits, baseline.quotaWeight * nonLocalCalls)
    }
    if (pricedCalls <= 0) {
      continue
    }
    if (TIER_RANK[b.tier] >= TIER_RANK[baseline.tier]) {
      realBaselineUsd += tierCost
    } else {
      const inTok = b.pricedInputTokens ?? b.inputTokens
      const outTok = b.pricedOutputTokens ?? b.outputTokens
      const cacheTok = b.pricedCacheReadTokens ?? b.cacheReadTokens
      const tokenBaseline =
        (inTok / 1_000_000) * baseline.inputPer1MUsd +
        (outTok / 1_000_000) * baseline.outputPer1MUsd +
        (cacheTok / 1_000_000) * baseline.cacheReadPer1MUsd
      realBaselineUsd += Math.max(tierCost, tokenBaseline)
    }
  }

  const savingsUsd = Math.max(0, realBaselineUsd - actualUsd)
  const savingsPct =
    realBaselineUsd > 0 ? Math.min(99, Math.round((savingsUsd / realBaselineUsd) * 100)) : 0
  if (savingsUsd <= 0 || savingsPct <= 0) {
    const allFrontier = summary.byTier.every((b) => tierPricedCalls(b) === 0 || b.tier === 'frontier')
    return zeroSavings(summary, allFrontier ? 'all_frontier' : 'single_model_direct', meta)
  }

  const savedQuota = Math.max(0, realBaselineQuota - summary.totalQuotaUnits)
  return {
    ...summary,
    frontierBaselineUsd: roundUsd(realBaselineUsd),
    estimatedSavingsUsd: roundUsd(savingsUsd),
    estimatedSavingsPercent: savingsPct,
    frontierBaselineQuotaUnits: roundQuota(realBaselineQuota),
    savedQuotaUnits: roundQuota(savedQuota),
    savingsBasis: 'configured_higher_tier',
    configuredRoutableTierCount: meta.configuredRoutableTierCount,
    activeTierCount: meta.activeTierCount,
    distinctModelsUsed: meta.distinctModelsUsed,
    savingsBaselineLabel: baseline.label
  }
}

/** Standalone honest savings finalizer used by pure ledger aggregation before live catalog reconciliation. */
export function finalizeStandaloneFinopsSavings(input: {
  totalCalls: number
  activeTierCount: number
  distinctModelsUsed: number
  frontierCalls: number
  measuredCostUsd: number
  estimatedCostUsd: number
  totalQuotaUnits: number
  frontierBaselineUsd: number
  frontierBaselineQuotaUnits: number
}): {
  savingsBasis: PelagoFinopsSavingsBasis
  frontierBaselineUsd: number
  estimatedSavingsUsd: number
  estimatedSavingsPercent: number
  frontierBaselineQuotaUnits: number
  savedQuotaUnits: number
} {
  const actualUsd = input.measuredCostUsd + input.estimatedCostUsd
  // Require at least 2 distinct active tiers before claiming standalone savings (prevents single-tier multi-model fabrication).
  const isSingleTierDirect = input.totalCalls > 0 && input.activeTierCount <= 1
  const hasPricedCalls = actualUsd > 0 && input.frontierBaselineUsd > 0
  let savingsBasis: PelagoFinopsSavingsBasis = 'no_usage'
  let savingsUsd = 0
  let savedQuota = 0
  let savingsPct = 0
  if (input.totalCalls > 0) {
    if (!hasPricedCalls) {
      savingsBasis = 'unmetered_or_local_only'
    } else if (isSingleTierDirect) {
      savingsBasis = input.frontierCalls === input.totalCalls ? 'all_frontier' : 'single_model_direct'
    } else {
      savingsUsd = Math.max(0, input.frontierBaselineUsd - actualUsd)
      savedQuota = Math.max(0, input.frontierBaselineQuotaUnits - input.totalQuotaUnits)
      savingsPct = Math.min(99, Math.round((savingsUsd / input.frontierBaselineUsd) * 100))
      savingsBasis = savingsPct > 0 ? 'configured_higher_tier' : 'all_frontier'
    }
  }
  const activeSavings = savingsBasis === 'configured_higher_tier'
  return {
    savingsBasis,
    frontierBaselineUsd: roundUsd(activeSavings ? input.frontierBaselineUsd : actualUsd),
    estimatedSavingsUsd: roundUsd(savingsUsd),
    estimatedSavingsPercent: savingsPct,
    frontierBaselineQuotaUnits: roundQuota(
      activeSavings ? input.frontierBaselineQuotaUnits : input.totalQuotaUnits
    ),
    savedQuotaUnits: roundQuota(savedQuota)
  }
}
