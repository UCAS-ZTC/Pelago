// Shared FinOps, budget guardrail, and Tier 3 handoff checkpoint types.
import type { BotAgent } from '../bots/bot-agent-ids'
import type { PelagoBillingKind, PelagoRoutableTier } from './pelago-model-registry-schema'

export type PelagoCostBasis = 'measured' | 'estimated' | 'free'

export type PelagoModelTierUsageBucket = {
  tier: PelagoRoutableTier
  calls: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  measuredCostUsd: number
  estimatedCostUsd: number
  quotaUnits: number
}

export type PelagoModelAgentUsageRow = {
  agent: string
  calls: number
  inputTokens: number
  outputTokens: number
  measuredCostUsd: number
  estimatedCostUsd: number
  quotaUnits: number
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
}

export type PelagoModelBotUsageRow = {
  botId: string
  calls: number
  measuredCostUsd: number
  estimatedCostUsd: number
  quotaUnits: number
  failoverCalls: number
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

export type PelagoModelFinopsSummary = {
  windowDays: number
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
  failoverCalls: number
  byTier: PelagoModelTierUsageBucket[]
  byAgent: PelagoModelAgentUsageRow[]
  /** Real provider/model breakdown (absent on older remote hosts before v0.1.19). */
  byModel?: PelagoModelBreakdownRow[]
  byBot: PelagoModelBotUsageRow[]
  budgetAlerts: PelagoBotBudgetStatus[]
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
