// Model spec parsing and post-call usage/cost accounting for direct_http SOP pipeline steps.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import {
  parseModelSpecParts,
  type ParsedModelSpecParts
} from '../../../shared/model-fabric/model-fabric-spec-parser'
import type {
  PelagoRoutableTier,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoPipelineStepUsage } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { getHostModelFabricProviderStore } from '../../model-fabric/model-fabric-provider-store'
import {
  computeProviderModelCostUsd,
  effectiveAnthropicCacheCreateMultiplier,
  hasExplicitModelPricing,
  isLocalModelFabricProvider
} from '../../model-fabric/model-fabric-usage-costing'
import { computeUsageEventCost } from '../pelago-model-routing/pelago-model-budget'
import { readModelCatalogOverrides } from '../pelago-model-routing/pelago-model-registry-store'
import { recordSubrunModelUsageSafe } from '../pelago-model-routing/pelago-model-usage-recorder'

export async function parseDirectModelSpec(spec: string): Promise<ParsedModelSpecParts> {
  const trimmed = spec.trim()
  if (trimmed.includes('/') && !trimmed.includes('@') && !trimmed.includes('::')) {
    const snapshot = await getHostModelFabricProviderStore()
      .listProviders()
      .catch(() => null)
    const knownProviderIds = snapshot ? new Set(snapshot.providers.map((p) => p.id)) : undefined
    const knownSlashModelIds = snapshot
      ? new Set(
          snapshot.providers.flatMap((p) =>
            p.models.filter((m) => m.enabled !== false && m.id.includes('/')).map((m) => m.id)
          )
        )
      : undefined
    return parseModelSpecParts(trimmed, { knownProviderIds, knownSlashModelIds })
  }
  return parseModelSpecParts(trimmed)
}

export async function recordDirectPipelineStepCost(input: {
  bot: Bot
  executedSessionId: string
  activeAgent: BotAgent
  resolvedProviderId: string
  effectiveModelId: string
  activeTier: PelagoRoutableTier
  activeRoutingSource: string
  taskKind?: PelagoTaskKind
  safeStepTitle: string
  activeEscalatedFrom?: PelagoRoutableTier
  allowOwnerModelTier: boolean
  promptLength: number
  cleanTextLength: number
  measured?: {
    inputTokens: number
    outputTokens: number
    cacheReadTokens?: number
    cacheCreationTokens?: number
  }
}): Promise<{ costUsd: number; usage: PelagoPipelineStepUsage }> {
  const { measured } = input
  const hasMeasured = Boolean(
    measured &&
    (measured.inputTokens > 0 || measured.outputTokens > 0 || (measured.cacheReadTokens ?? 0) > 0)
  )
  const inputTokens = hasMeasured ? measured!.inputTokens : Math.ceil(input.promptLength / 4)
  const outputTokens = hasMeasured ? measured!.outputTokens : Math.ceil(input.cleanTextLength / 4)
  const cacheReadTokens = measured?.cacheReadTokens ?? 0
  const cacheCreationTokens = measured?.cacheCreationTokens ?? 0
  const [overrides, provider] = await Promise.all([
    readModelCatalogOverrides().catch(() => []),
    getHostModelFabricProviderStore()
      .getProvider(input.resolvedProviderId)
      .catch(() => null)
  ])
  const entry = provider?.models.find(
    (m) => m.id.toLowerCase() === input.effectiveModelId.toLowerCase()
  )
  const hasPaidPricing = hasExplicitModelPricing(entry)
  const isFreeLocal = isLocalModelFabricProvider(provider) && !hasPaidPricing
  const billingKindOverride = isFreeLocal ? 'local' : 'api'
  const usageForCost = { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens }
  const reportedCostUsd = isFreeLocal
    ? 0
    : hasMeasured
      ? computeProviderModelCostUsd(entry, provider?.protocol, usageForCost)
      : undefined
  await recordSubrunModelUsageSafe({
    bot: input.bot,
    sessionId: input.executedSessionId,
    agent: input.activeAgent,
    providerId: input.resolvedProviderId,
    model: input.effectiveModelId,
    tier: input.activeTier,
    billingKindOverride,
    ...(reportedCostUsd !== undefined ? { reportedCostUsd } : {}),
    inputChars: input.promptLength,
    outputChars: input.cleanTextLength,
    isOwner: input.allowOwnerModelTier,
    routingSource: input.activeRoutingSource,
    ...(input.taskKind ? { taskKind: input.taskKind } : {}),
    routingReason: `Pipeline step "${input.safeStepTitle}"`,
    ...(input.activeEscalatedFrom ? { escalatedFromTier: input.activeEscalatedFrom } : {})
  })
  const cost = computeUsageEventCost({
    agent: input.activeAgent,
    providerId: input.resolvedProviderId,
    model: input.effectiveModelId,
    tierOverride: input.activeTier,
    billingKindOverride,
    overrides,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheCreationTokens,
    cacheCreationMultiplier: effectiveAnthropicCacheCreateMultiplier(
      provider?.protocol,
      usageForCost
    ),
    reportedCostUsd,
    tokensEstimated: !hasMeasured,
    isModelFabric: true
  })
  return {
    costUsd: cost.costUsd,
    usage: {
      inputTokens,
      outputTokens,
      ...(cacheReadTokens > 0 ? { cachedTokens: cacheReadTokens } : {}),
      ...(!hasMeasured ? { estimated: true } : {})
    }
  }
}
