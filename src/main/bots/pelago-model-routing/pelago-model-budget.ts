// Budget evaluation & cost calculation separating measured USD, estimated USD, local free, and quotaWeight.
import type { BotAgent } from '../../../shared/bot-types'
import type {
  PelagoBotBudgetStatus,
  PelagoCostBasis
} from '../../../shared/ztc-bots/pelago-model-finops-types'
import {
  defaultEstimatedPricing,
  defaultQuotaWeightForTier,
  type ModelClassificationDefaultOverrides
} from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoBillingKind,
  PelagoModelBudget,
  PelagoModelClassificationOverride,
  PelagoModelPricing,
  PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  MODEL_PRICING as CODEX_MODEL_PRICING,
  normalizeModelForPricing
} from '../../codex-usage/codex-model-pricing'
import type { PelagoModelLedgerRemote } from '../db-worker/pelago-model-ledger-ops'
import { resolveEffectiveModelClassification } from './pelago-model-effective-classification'
import { getHostModelLedgerRemote, type PelagoModelLedgerStore } from './pelago-model-ledger-store'

export { resolveEffectiveModelClassification } from './pelago-model-effective-classification'

export function evaluateBotBudgetStatus(
  botId: string,
  budget: PelagoModelBudget | undefined,
  totals: { dailyUsd: number; weeklyUsd: number; dailyQuotaUnits: number },
  botName?: string
): PelagoBotBudgetStatus {
  const reasons: string[] = []
  let hardLocked = false
  let softWarn = false

  if (budget) {
    if (budget.dailyHardUsd !== undefined && totals.dailyUsd >= budget.dailyHardUsd) {
      hardLocked = true
      reasons.push(`Daily spend $${totals.dailyUsd.toFixed(2)} >= hard cap $${budget.dailyHardUsd}`)
    } else if (budget.dailySoftUsd !== undefined && totals.dailyUsd >= budget.dailySoftUsd) {
      softWarn = true
      reasons.push(
        `Daily spend $${totals.dailyUsd.toFixed(2)} >= soft warn $${budget.dailySoftUsd}`
      )
    }
    if (budget.weeklyHardUsd !== undefined && totals.weeklyUsd >= budget.weeklyHardUsd) {
      hardLocked = true
      reasons.push(
        `Weekly spend $${totals.weeklyUsd.toFixed(2)} >= hard cap $${budget.weeklyHardUsd}`
      )
    } else if (budget.weeklySoftUsd !== undefined && totals.weeklyUsd >= budget.weeklySoftUsd) {
      softWarn = true
      reasons.push(
        `Weekly spend $${totals.weeklyUsd.toFixed(2)} >= soft warn $${budget.weeklySoftUsd}`
      )
    }
    if (
      budget.dailyHardQuotaUnits !== undefined &&
      totals.dailyQuotaUnits >= budget.dailyHardQuotaUnits
    ) {
      hardLocked = true
      reasons.push(
        `Daily quota ${totals.dailyQuotaUnits}u >= hard cap ${budget.dailyHardQuotaUnits}u`
      )
    } else if (
      budget.dailySoftQuotaUnits !== undefined &&
      totals.dailyQuotaUnits >= budget.dailySoftQuotaUnits
    ) {
      softWarn = true
      reasons.push(
        `Daily quota ${totals.dailyQuotaUnits}u >= soft warn ${budget.dailySoftQuotaUnits}u`
      )
    }
  }

  return {
    botId,
    ...(botName ? { botName } : {}),
    level: hardLocked ? 'hard_locked' : softWarn ? 'soft_warn' : 'ok',
    hardLocked,
    dailyUsd: totals.dailyUsd,
    weeklyUsd: totals.weeklyUsd,
    dailyQuotaUnits: totals.dailyQuotaUnits,
    ...(budget?.dailySoftUsd !== undefined ? { dailySoftUsd: budget.dailySoftUsd } : {}),
    ...(budget?.dailyHardUsd !== undefined ? { dailyHardUsd: budget.dailyHardUsd } : {}),
    ...(budget?.weeklySoftUsd !== undefined ? { weeklySoftUsd: budget.weeklySoftUsd } : {}),
    ...(budget?.weeklyHardUsd !== undefined ? { weeklyHardUsd: budget.weeklyHardUsd } : {}),
    ...(budget?.dailySoftQuotaUnits !== undefined
      ? { dailySoftQuotaUnits: budget.dailySoftQuotaUnits }
      : {}),
    ...(budget?.dailyHardQuotaUnits !== undefined
      ? { dailyHardQuotaUnits: budget.dailyHardQuotaUnits }
      : {}),
    reasons
  }
}

export function measuredPricingFor(agent: BotAgent, modelId: string): PelagoModelPricing | undefined {
  const lower = modelId.trim().toLowerCase()
  const bare = lower.includes('/') ? lower.slice(lower.lastIndexOf('/') + 1) : lower
  const normalized = normalizeModelForPricing(bare) ?? bare
  if (agent === 'codex' || normalized.startsWith('gpt-5') || normalized.startsWith('gpt-6')) {
    const exact = CODEX_MODEL_PRICING[normalized] ?? CODEX_MODEL_PRICING[bare]
    if (exact) {
      return {
        inputPer1MUsd: exact.input,
        outputPer1MUsd: exact.output,
        cacheReadPer1MUsd: exact.cachedInput
      }
    }
  }
  return undefined
}

export function computeUsageEventCost(input: {
  agent: BotAgent
  providerId?: string
  model?: string
  overrideLookupModel?: string
  tierOverride?: PelagoRoutableTier
  billingKindOverride?: PelagoBillingKind
  isModelFabric?: boolean
  overrides: readonly PelagoModelClassificationOverride[]
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheCreationTokens?: number
  cacheCreationMultiplier?: number
  reportedCostUsd?: number
  /** True when token counts came from char-length heuristics rather than API telemetry. */
  tokensEstimated?: boolean
  /** True when a direct native-account subscription CLI ran outside Model Routing Center (unmetered $0 API). */
  nativeUnmetered?: boolean
}): {
  tier: PelagoRoutableTier
  billingKind: PelagoBillingKind
  quotaWeight: number
  costUsd: number
  costBasis: PelagoCostBasis
} {
  const modelId = input.overrideLookupModel?.trim() || input.model?.trim() || 'default'
  const defaultOverrides: ModelClassificationDefaultOverrides | undefined =
    input.tierOverride !== undefined || input.billingKindOverride !== undefined
      ? {
          ...(input.tierOverride !== undefined ? { tier: input.tierOverride } : {}),
          ...(input.billingKindOverride !== undefined
            ? { billingKind: input.billingKindOverride }
            : {})
        }
      : undefined
  const cls = resolveEffectiveModelClassification(
    input.agent,
    modelId,
    input.overrides,
    input.providerId,
    defaultOverrides,
    input.isModelFabric === true
  )
  const explicitLocalOverride = Boolean(
    cls.source !== 'default' &&
    cls.matchedPattern &&
    input.overrides.some(
      (ov) =>
        ov.pattern.trim().toLowerCase() === cls.matchedPattern!.trim().toLowerCase() &&
        ov.billingKind === 'local'
    )
  )
  const hasPositiveReportedCost =
    typeof input.reportedCostUsd === 'number' &&
    Number.isFinite(input.reportedCostUsd) &&
    input.reportedCostUsd > 0
  const promotedFromLocal =
    cls.billingKind === 'local' && hasPositiveReportedCost && !explicitLocalOverride
  const billingKind: PelagoBillingKind = promotedFromLocal ? 'api' : cls.billingKind
  // Honor explicit user/pattern classification overrides (e.g. `agent@provider::model`) over provider defaults.
  const tier: PelagoRoutableTier =
    cls.tier === 'excluded' ? (input.tierOverride ?? 'balanced') : cls.tier
  const useTierFallback = !input.model?.trim() && input.tierOverride !== undefined
  const quotaWeight =
    billingKind === 'local'
      ? 0
      : useTierFallback || promotedFromLocal
        ? defaultQuotaWeightForTier(tier, billingKind)
        : cls.quotaWeight

  if (billingKind === 'local') {
    return { tier, billingKind: 'local', quotaWeight: 0, costUsd: 0, costBasis: 'free' }
  }
  const hasReportedCost =
    typeof input.reportedCostUsd === 'number' &&
    Number.isFinite(input.reportedCostUsd) &&
    input.reportedCostUsd >= 0
  if (
    input.nativeUnmetered === true &&
    billingKind === 'subscription' &&
    !input.isModelFabric &&
    !hasReportedCost &&
    cls.pricingSource !== 'user'
  ) {
    return {
      tier,
      billingKind: 'subscription',
      quotaWeight,
      costUsd: 0,
      costBasis: 'unmetered'
    }
  }
  const useUserPricingOverride = Boolean(
    input.isModelFabric && cls.pricingSource === 'user' && cls.pricing
  )
  if (!useUserPricingOverride && hasReportedCost) {
    return {
      tier,
      billingKind,
      quotaWeight,
      costUsd: input.reportedCostUsd!,
      costBasis: input.tokensEstimated ? 'estimated' : 'measured'
    }
  }
  const inTok = Math.max(0, Number.isFinite(input.inputTokens) ? input.inputTokens : 0)
  const outTok = Math.max(0, Number.isFinite(input.outputTokens) ? input.outputTokens : 0)
  const cacheTok = Math.max(
    0,
    Number.isFinite(input.cacheReadTokens) ? (input.cacheReadTokens ?? 0) : 0
  )
  const cacheCreateTok = Math.max(
    0,
    Number.isFinite(input.cacheCreationTokens) ? (input.cacheCreationTokens ?? 0) : 0
  )
  const cacheCreateMult =
    typeof input.cacheCreationMultiplier === 'number' &&
    Number.isFinite(input.cacheCreationMultiplier) &&
    input.cacheCreationMultiplier > 0
      ? input.cacheCreationMultiplier
      : 1
  const measured =
    !input.isModelFabric && !useTierFallback && cls.pricingSource !== 'user'
      ? measuredPricingFor(input.agent, modelId)
      : undefined
  const pricing =
    measured ?? (useTierFallback ? defaultEstimatedPricing(tier, billingKind).pricing : cls.pricing)
  if (!pricing) {
    return {
      tier,
      billingKind,
      quotaWeight,
      costUsd: 0,
      costBasis: 'estimated'
    }
  }
  const usd =
    (inTok / 1_000_000) * pricing.inputPer1MUsd +
    (outTok / 1_000_000) * pricing.outputPer1MUsd +
    (cacheTok / 1_000_000) * (pricing.cacheReadPer1MUsd ?? pricing.inputPer1MUsd * 0.2) +
    (cacheCreateTok / 1_000_000) * pricing.inputPer1MUsd * cacheCreateMult
  return {
    tier,
    billingKind,
    quotaWeight,
    costUsd: Math.round(usd * 100_000) / 100_000,
    costBasis: (measured || useUserPricingOverride) && !input.tokensEstimated ? 'measured' : 'estimated'
  }
}

export async function isBotBudgetHardLocked(
  botId: string,
  budget: PelagoModelBudget | undefined,
  ledger?: PelagoModelLedgerStore | PelagoModelLedgerRemote
): Promise<boolean> {
  if (!budget) {
    return false
  }
  const hasHard =
    budget.dailyHardUsd !== undefined ||
    budget.weeklyHardUsd !== undefined ||
    budget.dailyHardQuotaUnits !== undefined
  if (!hasHard) {
    return false
  }
  try {
    const totals = ledger
      ? await ledger.readBotSpendTotals(botId)
      : await getHostModelLedgerRemote().readBotSpendTotals(botId)
    return evaluateBotBudgetStatus(botId, budget, totals).hardLocked
  } catch {
    // Fail closed to economy whenever a hard cap is configured but the ledger cannot be read.
    return true
  }
}
