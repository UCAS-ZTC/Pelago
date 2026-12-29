// Pure eligibility, billing-kind classification, and USD costing helpers for Model Fabric sessions.
import type { Bot, BotAgent } from '../../shared/bot-types'
import { isManagedModelFabricAgent } from '../../shared/model-fabric/model-fabric-harness-capabilities'
import {
  isRouteGroupSelection,
  type ModelFabricModelEntry,
  type ModelFabricProvider,
  type ModelFabricRouteGroup,
  type ModelFabricSelection
} from '../../shared/model-fabric/model-fabric-schemas'
import { isExplicitLoopbackHost } from '../../shared/model-fabric/model-fabric-url-normalization'
import {
  isTrackedModelSubrunSession,
  recordBotModelUsageSafe
} from '../bots/pelago-model-routing/pelago-model-usage-recorder'
import type { ModelFabricCacheSignal } from './model-fabric-cache-signal'
import type { ModelFabricUsageRecord } from './model-fabric-gateway-http'
import type { ModelFabricProviderStore } from './model-fabric-provider-store'

export function isLocalModelFabricProvider(provider: ModelFabricProvider | null): boolean {
  if (!provider) {
    return false
  }
  if (provider.presetId === 'ollama' || provider.presetId === 'magpie-local') {
    return true
  }
  try {
    const parsed = new URL(provider.baseUrl)
    if (parsed.port === '11434' || /\/ollama(?:\/|$)/i.test(parsed.pathname)) {
      return true
    }
    return isExplicitLoopbackHost(parsed.hostname)
  } catch {
    return false
  }
}

export function hasExplicitModelPricing(entry: ModelFabricModelEntry | undefined): boolean {
  const pricing = entry?.pricing
  if (!pricing) {
    return false
  }
  return (
    (Number.isFinite(pricing.inputPer1MUsd) && pricing.inputPer1MUsd > 0) ||
    (Number.isFinite(pricing.outputPer1MUsd) && pricing.outputPer1MUsd > 0) ||
    (pricing.cacheReadPer1MUsd !== undefined &&
      Number.isFinite(pricing.cacheReadPer1MUsd) &&
      pricing.cacheReadPer1MUsd > 0)
  )
}

function safePosTokenCount(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : 0
}

export function computeProviderModelCostUsd(
  entry: ModelFabricModelEntry | undefined,
  protocol: ModelFabricProvider['protocol'] | undefined,
  usage: ModelFabricUsageRecord['usage'],
  cacheSignal?: ModelFabricCacheSignal | null
): number | undefined {
  const pricing = entry?.pricing
  if (!pricing) {
    return undefined
  }
  const cacheRate = pricing.cacheReadPer1MUsd ?? pricing.inputPer1MUsd * 0.2
  const totalCreate = safePosTokenCount(usage.cacheCreationTokens)
  let cacheCreateUsd = 0
  if (protocol === 'anthropic-messages') {
    const e1h = Math.min(safePosTokenCount(cacheSignal?.ephemeral1hTokens), totalCreate)
    const e5m = Math.max(0, totalCreate - e1h)
    // Anthropic bills 5m ephemeral writes at 1.25x and 1h ephemeral writes at 2.0x input rate.
    cacheCreateUsd =
      (e5m / 1_000_000) * pricing.inputPer1MUsd * 1.25 +
      (e1h / 1_000_000) * pricing.inputPer1MUsd * 2
  } else {
    cacheCreateUsd = (totalCreate / 1_000_000) * pricing.inputPer1MUsd
  }
  const usd =
    (usage.inputTokens / 1_000_000) * pricing.inputPer1MUsd +
    (usage.outputTokens / 1_000_000) * pricing.outputPer1MUsd +
    (usage.cacheReadTokens / 1_000_000) * cacheRate +
    cacheCreateUsd
  return Number.isFinite(usd) && usd >= 0 ? Math.round(usd * 100_000) / 100_000 : undefined
}

export function effectiveAnthropicCacheCreateMultiplier(
  protocol: ModelFabricProvider['protocol'] | undefined,
  usage: ModelFabricUsageRecord['usage'],
  cacheSignal?: ModelFabricCacheSignal | null
): number {
  if (protocol !== 'anthropic-messages') {
    return 1
  }
  const totalCreate = safePosTokenCount(usage.cacheCreationTokens)
  const raw1h = safePosTokenCount(cacheSignal?.ephemeral1hTokens)
  if (totalCreate <= 0 || raw1h <= 0) {
    return 1.25
  }
  const e1h = Math.min(raw1h, totalCreate)
  const e5m = Math.max(0, totalCreate - e1h)
  return (e5m * 1.25 + e1h * 2) / totalCreate
}

export function countBotsUsingModelFabric(
  configuredBots: readonly Bot[],
  routeGroups: readonly ModelFabricRouteGroup[] = []
): {
  inUseBotCount: number
  inUseByProvider: Record<string, number>
} {
  const counts = new Map<string, number>()
  const groupById = new Map(routeGroups.map((g) => [g.id, g]))
  let inUseBotCount = 0
  for (const bot of configuredBots) {
    const sel = bot.modelFabric
    if (!sel) {
      continue
    }
    inUseBotCount += 1
    if (isRouteGroupSelection(sel)) {
      const group = groupById.get(sel.modelId)
      const members = new Set(group?.targets.map((t) => t.providerId) ?? [])
      for (const pid of members) {
        counts.set(pid, (counts.get(pid) ?? 0) + 1)
      }
      counts.set(sel.providerId, (counts.get(sel.providerId) ?? 0) + 1)
    } else {
      counts.set(sel.providerId, (counts.get(sel.providerId) ?? 0) + 1)
    }
  }
  return { inUseBotCount, inUseByProvider: Object.fromEntries(counts) }
}

export type ModelFabricSessionRecordRef = {
  sessionId: string
  provider: string
  options?: { model?: string }
  modelFabric?: ModelFabricSelection | null
  lease?: { runtimeFence?: number }
}

/** True when `record` should inherit `bot.modelFabric` (skips subruns, opt-out, failover & model overrides). */
export function isBotRecordEligibleForModelFabric(
  bot: Bot | null,
  record: ModelFabricSessionRecordRef
): bot is Bot & { modelFabric: ModelFabricSelection } {
  if (
    !bot?.modelFabric ||
    record.modelFabric === null ||
    isTrackedModelSubrunSession(record.sessionId)
  ) {
    return false
  }
  if (record.provider !== bot.agent) {
    return false
  }
  const sessionModel = record.options?.model?.trim()
  const qualifiedBotModel = `${bot.modelFabric.providerId}/${bot.modelFabric.modelId}`
  if (
    sessionModel &&
    sessionModel !== bot.modelFabric.modelId &&
    sessionModel !== qualifiedBotModel &&
    sessionModel !== bot.launch?.model
  ) {
    return false
  }
  return true
}

export type EffectiveRecordModelFabric = {
  selection: ModelFabricSelection
  agent: BotAgent
  botId?: string
  explicit?: true
}

/** Resolves session-scoped `record.modelFabric` (workspace or bot) before falling back to `bot.modelFabric`. */
export function resolveEffectiveRecordModelFabric(
  bot: Bot | null,
  record: ModelFabricSessionRecordRef
): EffectiveRecordModelFabric | null {
  if (record.modelFabric === null) {
    return null
  }
  if (record.modelFabric) {
    if (!isManagedModelFabricAgent(record.provider)) {
      return null
    }
    return {
      selection: record.modelFabric,
      agent: record.provider,
      explicit: true,
      ...(bot ? { botId: bot.id } : {})
    }
  }
  if (isTrackedModelSubrunSession(record.sessionId)) {
    return null
  }
  if (!isBotRecordEligibleForModelFabric(bot, record)) {
    return null
  }
  return { selection: bot.modelFabric, agent: bot.agent, botId: bot.id }
}

export async function persistModelFabricUsageRecord(
  store: ModelFabricProviderStore,
  botResolver: ((botId: string) => Bot | undefined) | null,
  record: ModelFabricUsageRecord,
  persistNonBotUsage = false
): Promise<boolean> {
  // Taken before any read: the call belongs to the turn it ended in, however late its row lands.
  const createdAt = Date.now()
  const bot = record.botId && botResolver ? (botResolver(record.botId) ?? null) : null
  if (!bot && !persistNonBotUsage) {
    return false
  }
  const provider = await store.getProvider(record.providerId).catch(() => null)
  const protocol = provider?.protocol ?? record.protocol
  const entry = provider?.models.find((m) => m.id.toLowerCase() === record.modelId.toLowerCase())
  const resolvedTier = entry?.tier && entry.tier !== 'excluded' ? entry.tier : record.tier
  const hasPaidPricing = hasExplicitModelPricing(entry)
  const reportedCostUsd = computeProviderModelCostUsd(
    entry,
    protocol,
    record.usage,
    record.cacheSignal
  )
  const isSystemSource =
    record.routingSource === 'avatar-generation' || record.routingSource === 'pelago-vision-probe'
  return recordBotModelUsageSafe({
    id: record.requestId,
    bot,
    fallbackBotId: record.botId ?? (isSystemSource ? '__direct__' : '__engineering__'),
    sessionId: record.sessionId,
    agent: record.agent,
    providerId: record.providerId,
    model: `${record.providerId}/${record.modelId}`,
    overrideLookupModel: record.modelId,
    tier: resolvedTier,
    billingKindOverride: isLocalModelFabricProvider(provider) && !hasPaidPricing ? 'local' : 'api',
    isModelFabric: true,
    inputTokens: record.usage.inputTokens,
    outputTokens: record.usage.outputTokens,
    cacheReadTokens: record.usage.cacheReadTokens,
    cacheCreationTokens: record.usage.cacheCreationTokens,
    cacheCreationMultiplier: effectiveAnthropicCacheCreateMultiplier(
      protocol,
      record.usage,
      record.cacheSignal
    ),
    reportedCostUsd,
    tokensEstimated: record.tokensEstimated === true,
    routingSource: record.routingSource,
    taskKind: record.taskKind,
    routingReason: record.routingReason,
    escalatedFromTier: record.escalatedFromTier,
    usageScope: isSystemSource ? 'system' : bot ? 'company' : 'engineering',
    tokenSource: record.tokenSource ?? (record.tokensEstimated ? 'char_estimate' : 'gateway'),
    createdAt
  })
}
