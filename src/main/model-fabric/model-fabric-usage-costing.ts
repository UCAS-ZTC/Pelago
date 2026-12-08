// Pure eligibility, billing-kind classification, and USD costing helpers for Model Fabric sessions.
import type { Bot } from '../../shared/bot-types'
import type {
  ModelFabricModelEntry,
  ModelFabricProvider,
  ModelFabricSelection
} from '../../shared/model-fabric/model-fabric-schemas'
import { isExplicitLoopbackHost } from '../../shared/model-fabric/model-fabric-url-normalization'
import {
  isTrackedModelSubrunSession,
  recordBotModelUsageSafe
} from '../bots/pelago-model-routing/pelago-model-usage-recorder'
import type { ModelFabricUsageRecord } from './model-fabric-loopback-gateway'
import type { ModelFabricProviderStore } from './model-fabric-provider-store'

export function isLocalModelFabricProvider(provider: ModelFabricProvider | null): boolean {
  if (!provider) {
    return false
  }
  if (provider.presetId === 'ollama' || provider.presetId === 'magpie-local') {
    return true
  }
  try {
    return isExplicitLoopbackHost(new URL(provider.baseUrl).hostname)
  } catch {
    return false
  }
}

export function computeProviderModelCostUsd(
  entry: ModelFabricModelEntry | undefined,
  protocol: ModelFabricProvider['protocol'] | undefined,
  usage: ModelFabricUsageRecord['usage']
): number | undefined {
  const pricing = entry?.pricing
  if (!pricing) {
    return undefined
  }
  const cacheRate = pricing.cacheReadPer1MUsd ?? pricing.inputPer1MUsd * 0.2
  const cacheCreateMult = protocol === 'anthropic-messages' ? 1.25 : 1
  const usd =
    (usage.inputTokens / 1_000_000) * pricing.inputPer1MUsd +
    (usage.outputTokens / 1_000_000) * pricing.outputPer1MUsd +
    (usage.cacheReadTokens / 1_000_000) * cacheRate +
    (usage.cacheCreationTokens / 1_000_000) * pricing.inputPer1MUsd * cacheCreateMult
  return Number.isFinite(usd) && usd >= 0 ? Math.round(usd * 100_000) / 100_000 : undefined
}

/** True when `record` should inherit `bot.modelFabric` (skips subruns, failover & model overrides). */
export function isBotRecordEligibleForModelFabric(
  bot: Bot | null,
  record: { sessionId: string; provider: string; options?: { model?: string } }
): bot is Bot & { modelFabric: ModelFabricSelection } {
  if (!bot?.modelFabric || isTrackedModelSubrunSession(record.sessionId)) {
    return false
  }
  if (record.provider !== bot.agent) {
    return false
  }
  const sessionModel = record.options?.model?.trim()
  if (
    sessionModel &&
    sessionModel !== bot.modelFabric.modelId &&
    sessionModel !== bot.launch?.model
  ) {
    return false
  }
  return true
}

export async function persistModelFabricUsageRecord(
  store: ModelFabricProviderStore,
  botResolver: ((botId: string) => Bot | undefined) | null,
  record: ModelFabricUsageRecord
): Promise<boolean> {
  if (!record.botId || !botResolver) {
    return false
  }
  const bot = botResolver(record.botId)
  if (!bot) {
    return false
  }
  const provider = await store.getProvider(record.providerId).catch(() => null)
  const entry = provider?.models.find((m) => m.id.toLowerCase() === record.modelId.toLowerCase())
  const reportedCostUsd = computeProviderModelCostUsd(entry, provider?.protocol, record.usage)
  return recordBotModelUsageSafe({
    id: record.requestId,
    bot,
    sessionId: record.sessionId,
    agent: record.agent,
    model: `${record.providerId}/${record.modelId}`,
    overrideLookupModel: record.modelId,
    tier: record.tier,
    billingKindOverride: isLocalModelFabricProvider(provider) ? 'local' : 'api',
    isModelFabric: true,
    inputTokens: record.usage.inputTokens,
    outputTokens: record.usage.outputTokens,
    cacheReadTokens: record.usage.cacheReadTokens,
    cacheCreationTokens: record.usage.cacheCreationTokens,
    cacheCreationMultiplier: provider?.protocol === 'anthropic-messages' ? 1.25 : 1,
    reportedCostUsd,
    tokensEstimated: false,
    routingSource: record.routingSource
  })
}
