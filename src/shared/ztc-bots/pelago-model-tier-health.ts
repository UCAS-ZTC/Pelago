// Pure tier pool health summary and empty-frontier advisory helpers for Model Routing Center & CLI.
import { isCatalogEntryHealthyForRouting } from './pelago-model-policy-resolution'
import type { PelagoModelCatalogEntry, PelagoRoutableTier } from './pelago-model-registry-schema'

export type PelagoTierPoolSummary = {
  tier: PelagoRoutableTier
  healthyCount: number
  totalCount: number
  fallbackTarget: PelagoRoutableTier | null
}

export type PelagoTierHealthSummary = {
  economy: PelagoTierPoolSummary
  balanced: PelagoTierPoolSummary
  frontier: PelagoTierPoolSummary
}

export type PelagoTierHealthAdvisory = {
  code: 'frontier_pool_empty'
  tier: 'frontier'
  fallbackTarget: PelagoRoutableTier | null
  message: string
  messageZh: string
}

const FALLBACK_ORDER: Record<PelagoRoutableTier, readonly PelagoRoutableTier[]> = {
  frontier: ['balanced', 'economy'],
  balanced: ['economy', 'frontier'],
  economy: ['balanced', 'frontier']
}

export function summarizePelagoTierHealth(
  entries: readonly PelagoModelCatalogEntry[]
): PelagoTierHealthSummary {
  const counts: Record<PelagoRoutableTier, { healthyCount: number; totalCount: number }> = {
    economy: { healthyCount: 0, totalCount: 0 },
    balanced: { healthyCount: 0, totalCount: 0 },
    frontier: { healthyCount: 0, totalCount: 0 }
  }
  for (const entry of entries) {
    if (entry.tier === 'excluded') {
      continue
    }
    const bucket = counts[entry.tier]
    bucket.totalCount += 1
    if (isCatalogEntryHealthyForRouting(entry)) {
      bucket.healthyCount += 1
    }
  }
  const makePool = (tier: PelagoRoutableTier): PelagoTierPoolSummary => {
    const { healthyCount, totalCount } = counts[tier]
    const fallbackTarget =
      healthyCount > 0
        ? null
        : (FALLBACK_ORDER[tier].find((candidate) => counts[candidate].healthyCount > 0) ?? null)
    return { tier, healthyCount, totalCount, fallbackTarget }
  }
  return {
    economy: makePool('economy'),
    balanced: makePool('balanced'),
    frontier: makePool('frontier')
  }
}

export function buildFrontierTierHealthAdvisory(
  summary: PelagoTierHealthSummary,
  tierCeiling?: PelagoRoutableTier
): PelagoTierHealthAdvisory | null {
  if (tierCeiling !== undefined && tierCeiling !== 'frontier') {
    return null
  }
  if (summary.frontier.healthyCount > 0) {
    return null
  }
  const fallbackTarget = summary.frontier.fallbackTarget
  const fallbackEn =
    fallbackTarget === 'balanced'
      ? 'Balanced'
      : fallbackTarget === 'economy'
        ? 'Economy'
        : 'no healthy fallback tier'
  const fallbackZh =
    fallbackTarget === 'balanced'
      ? '\u5e73\u8861\u6863'
      : fallbackTarget === 'economy'
        ? '\u7ecf\u6d4e\u6863'
        : '\u65e0\u53ef\u7528\u5065\u5eb7\u964d\u7ea7\u6863\u4f4d'
  return {
    code: 'frontier_pool_empty',
    tier: 'frontier',
    fallbackTarget,
    message:
      fallbackTarget !== null
        ? `Frontier tier currently has 0 healthy models; complex tasks will automatically fall back to ${fallbackEn}. Configure a Frontier model in Model Routing Center.`
        : 'Frontier tier currently has 0 healthy models and no healthy fallback tier is available. Configure a model in Model Routing Center.',
    messageZh:
      fallbackTarget === 'balanced' || fallbackTarget === null
        ? '\u5f53\u524d\u300c\u524d\u6cbf\u6863\u300d\u6682\u65e0\u53ef\u7528\u5065\u5eb7\u6a21\u578b\uff0c\u9ad8\u96be\u4efb\u52a1\u5c06\u81ea\u52a8\u964d\u7ea7\u81f3\u5e73\u8861\u6863\uff1b\u53ef\u5728\u6a21\u578b\u8def\u7531\u4e2d\u5fc3\u4e3a\u524d\u6cbf\u6863\u914d\u7f6e\u6a21\u578b\u3002'
        : `\u5f53\u524d\u300c\u524d\u6cbf\u6863\u300d\u6682\u65e0\u53ef\u7528\u5065\u5eb7\u6a21\u578b\uff0c\u9ad8\u96be\u4efb\u52a1\u5c06\u81ea\u52a8\u964d\u7ea7\u81f3${fallbackZh}\uff1b\u53ef\u5728\u6a21\u578b\u8def\u7531\u4e2d\u5fc3\u4e3a\u524d\u6cbf\u6863\u914d\u7f6e\u6a21\u578b\u3002`
  }
}
