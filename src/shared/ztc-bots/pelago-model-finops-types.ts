// Shared FinOps, budget guardrail, and Tier 3 handoff checkpoint types.
import type { BotAgent } from '../bots/bot-agent-ids'
import type {
  PelagoBillingKind,
  PelagoRoutableTier,
  PelagoTaskKind
} from './pelago-model-registry-schema'

export type PelagoCostBasis = 'measured' | 'estimated' | 'unmetered' | 'free'

export const PELAGO_USAGE_SCOPES = ['company', 'engineering', 'system'] as const
export type PelagoUsageScope = (typeof PELAGO_USAGE_SCOPES)[number]

export type PelagoTokenSource = 'gateway' | 'cli_context' | 'char_estimate' | 'none' | 'unknown'

export type PelagoFinopsSavingsBasis =
  | 'configured_higher_tier'
  | 'single_model_direct'
  | 'all_frontier'
  | 'unmetered_or_local_only'
  | 'no_usage'

export type PelagoModelTierUsageBucket = {
  tier: PelagoRoutableTier
  calls: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  measuredCostUsd: number
  estimatedCostUsd: number
  quotaUnits: number
  unmeteredCalls?: number
  localFreeCalls?: number
  /** Metered-API-only token totals used for honest higher-tier savings baselines. */
  pricedInputTokens?: number
  pricedOutputTokens?: number
  pricedCacheReadTokens?: number
}

export type PelagoModelAgentUsageRow = {
  agent: string
  calls: number
  inputTokens: number
  outputTokens: number
  measuredCostUsd: number
  estimatedCostUsd: number
  quotaUnits: number
  unmeteredCalls?: number
  localFreeCalls?: number
}

export type PelagoModelBreakdownRow = {
  /** Provider-qualified model ID (e.g. `openai/gpt-5`) or agent fallback when model is absent. */
  model: string
  agent: string
  calls: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  measuredCostUsd: number
  estimatedCostUsd: number
  quotaUnits: number
  measuredCalls?: number
  estimatedCalls?: number
  unmeteredCalls?: number
  localFreeCalls?: number
}

export type PelagoModelBotUsageRow = {
  botId: string
  calls: number
  measuredCostUsd: number
  estimatedCostUsd: number
  quotaUnits: number
  failoverCalls: number
  unmeteredCalls?: number
  localFreeCalls?: number
  /** Per-tier call breakdown (absent on older remote hosts before v0.0.9). */
  tierCalls?: Partial<Record<PelagoRoutableTier, number>>
  /** Per-tier measured USD breakdown (kept strictly separate from estimated USD). */
  tierMeasuredCostUsd?: Partial<Record<PelagoRoutableTier, number>>
  /** Per-tier estimated USD breakdown (kept strictly separate from measured USD). */
  tierEstimatedCostUsd?: Partial<Record<PelagoRoutableTier, number>>
  /** Per-tier subscription quota units breakdown. */
  tierQuotaUnits?: Partial<Record<PelagoRoutableTier, number>>
}

export type PelagoBotBudgetLevel = 'ok' | 'soft_warn' | 'hard_locked'

export type PelagoBotBudgetStatus = {
  botId: string
  botName?: string
  level: PelagoBotBudgetLevel
  hardLocked: boolean
  dailyUsd: number
  weeklyUsd: number
  dailyQuotaUnits: number
  dailySoftUsd?: number
  dailyHardUsd?: number
  weeklySoftUsd?: number
  weeklyHardUsd?: number
  dailySoftQuotaUnits?: number
  dailyHardQuotaUnits?: number
  reasons: string[]
}

export type PelagoModelTaskKindUsageRow = {
  taskKind: string
  calls: number
  measuredCostUsd: number
  estimatedCostUsd: number
  unmeteredCalls: number
  tierCalls: Partial<Record<PelagoRoutableTier, number>>
}

export type PelagoModelScopeUsageRow = {
  scope: PelagoUsageScope
  calls: number
  measuredCostUsd: number
  estimatedCostUsd: number
  unmeteredCalls: number
  localFreeCalls: number
}

export type PelagoRecentRouteEntry = {
  id: string
  botId: string
  agent: string
  model: string | null
  tier: PelagoRoutableTier
  taskKind: string | null
  routingSource: string
  routingReason: string | null
  escalatedFromTier: PelagoRoutableTier | null
  costBasis: PelagoCostBasis
  costUsd: number
  usageScope: PelagoUsageScope
  tokenSource: PelagoTokenSource
  createdAt: number
}

export type PelagoOutputCompressionEventInput = {
  id: string
  sessionId: string
  botId?: string | null
  commandFamily: string
  rawTokens: number
  compressedTokens: number
  savedTokens: number
  usageScope?: PelagoUsageScope
  createdAt?: number
}

export type PelagoOutputCompressionFamilyRow = {
  commandFamily: string
  events: number
  rawTokens: number
  compressedTokens: number
  savedTokens: number
  savingsPercent: number
}

export type PelagoOutputCompressionSavingsSummary = {
  events: number
  rawTokens: number
  compressedTokens: number
  savedTokens: number
  savingsPercent: number
  byFamily: PelagoOutputCompressionFamilyRow[]
}

export type PelagoModelFinopsSummary = {
  windowDays: number
  /** Set when the caller named a start; everything since then was added up. */
  sinceMs?: number
  generatedAt: number
  totalCalls: number
  totalInputTokens: number
  totalOutputTokens: number
  totalCacheReadTokens: number
  measuredCostUsd: number
  estimatedCostUsd: number
  totalQuotaUnits: number
  frontierBaselineUsd: number
  estimatedSavingsUsd: number
  estimatedSavingsPercent: number
  frontierBaselineQuotaUnits: number
  savedQuotaUnits: number
  /** Honest savings provenance so single-model users never see fake virtual savings. */
  savingsBasis?: PelagoFinopsSavingsBasis
  configuredRoutableTierCount?: number
  activeTierCount?: number
  distinctModelsUsed?: number
  savingsBaselineLabel?: string | null
  failoverCalls: number
  measuredCalls?: number
  estimatedCalls?: number
  unmeteredCalls?: number
  localFreeCalls?: number
  escalationCalls?: number
  unmeteredInputTokens?: number
  unmeteredOutputTokens?: number
  byTier: PelagoModelTierUsageBucket[]
  byAgent: PelagoModelAgentUsageRow[]
  /** Real provider/model breakdown (absent on older remote hosts before v0.1.19). */
  byModel?: PelagoModelBreakdownRow[]
  byBot: PelagoModelBotUsageRow[]
  byTaskKind?: PelagoModelTaskKindUsageRow[]
  byScope?: PelagoModelScopeUsageRow[]
  recentRoutes?: PelagoRecentRouteEntry[]
  /** Honest token savings recorded by the post-policy RTK shell output compressor. */
  outputCompressionSavings?: PelagoOutputCompressionSavingsSummary
  budgetAlerts: PelagoBotBudgetStatus[]
}

export type PelagoModelDailySpendBucket = {
  /** Local calendar key `YYYY-MM-DD`. */
  dayKey: string
  measuredCostUsd: number
  estimatedCostUsd: number
  measuredCalls: number
  estimatedCalls: number
  /** Metered/non-local calls whose model had no pricing table entry (`cost_basis='estimated'`, `cost_usd<=0`). */
  unpricedCalls: number
  /** Subscription calls counted without fabricating a `$0` dollar amount. */
  unmeteredCalls: number
  localFreeCalls: number
  totalCalls: number
}

export type PelagoModelFinopsDailySummary = {
  days: PelagoModelDailySpendBucket[]
  budgetAlerts: PelagoBotBudgetStatus[]
  generatedAt: number
}

export type PelagoModelUsageEventInput = {
  id: string
  botId: string
  deptId?: string | null
  sessionId: string
  agent: BotAgent | string
  model?: string | null
  tier: PelagoRoutableTier
  billingKind: PelagoBillingKind
  quotaWeight: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheCreationTokens?: number
  costUsd: number
  costBasis: PelagoCostBasis
  routingSource: string
  taskKind?: PelagoTaskKind | string | null
  routingReason?: string | null
  escalatedFromTier?: PelagoRoutableTier | null
  usageScope?: PelagoUsageScope
  tokenSource?: PelagoTokenSource
  createdAt?: number
}

export type PelagoHandoffCheckpointSummary = {
  goals: string[]
  decisions: string[]
  modifiedFiles: string[]
  openTodos: string[]
  constraints: string[]
  latestState: string
}
