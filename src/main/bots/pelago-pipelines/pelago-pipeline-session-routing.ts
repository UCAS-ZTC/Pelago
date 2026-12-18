// Tier- and modelSpec-aware session routing helper for delegation/headless SOP pipeline steps.
import { randomUUID } from 'node:crypto'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { botOnSetup } from '../../../shared/bots/bot-agent-setup'
import { parseModelSpecParts } from '../../../shared/model-fabric/model-fabric-spec-parser'
import { compareRoutableTiers } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoPipelineAgentStepNode } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { getHostModelFabricProviderStore } from '../../model-fabric/model-fabric-provider-store'
import { rememberSessionTurnRouting } from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import { readModelCatalogOverrides } from '../pelago-model-routing/pelago-model-registry-store'
import { resolveBotModelRouteRuntime } from '../pelago-model-routing/pelago-model-router-runtime'

export type DelegationSessionRoute = {
  sessionId?: string
  bot: Bot
  modelFabric?: Bot['modelFabric'] | null
  modelUsed: string
  routingMeta?: {
    agent: BotAgent
    tier: PelagoRoutableTier
    routingSource: 'user' | 'bot-self'
    routingReason: string
  }
}

async function parseDelegationModelSpec(
  spec: string,
  botAgent: BotAgent
): Promise<{ providerId?: string; modelId: string }> {
  const trimmed = spec.trim()
  const needsStore =
    (trimmed.includes('/') && !trimmed.includes('@') && !trimmed.includes('::')) ||
    (trimmed.includes('::') && !trimmed.includes('@'))
  const snapshot = needsStore
    ? await getHostModelFabricProviderStore()
        .listProviders()
        .catch(() => null)
    : null
  const knownProviderIds = snapshot ? new Set(snapshot.providers.map((p) => p.id)) : undefined
  const knownSlashModelIds = snapshot
    ? new Set(
        snapshot.providers.flatMap((p) =>
          p.models.filter((m) => m.enabled !== false && m.id.includes('/')).map((m) => m.id)
        )
      )
    : undefined
  const parsed = parseModelSpecParts(trimmed, { knownProviderIds, knownSlashModelIds })
  const providerId =
    parsed.providerId &&
    parsed.providerId === botAgent &&
    knownProviderIds &&
    !knownProviderIds.has(parsed.providerId)
      ? undefined
      : parsed.providerId
  return { ...(providerId ? { providerId } : {}), modelId: parsed.modelId ?? trimmed }
}

function buildBotWithRouting(
  bot: Bot,
  agent: BotAgent,
  launch: Bot['launch'],
  explicitFabric: Bot['modelFabric'] | null | undefined,
  stepDownPermission: boolean
): Bot {
  const configured = botOnSetup(bot, launch ? { agent, launch } : { agent })
  const withPermission: Bot =
    stepDownPermission && configured.permissionMode === 'full-access'
      ? { ...configured, permissionMode: 'ask' }
      : configured
  if (explicitFabric === null) {
    const { modelFabric: _dropped, ...withoutFabric } = withPermission
    return withoutFabric
  }
  if (explicitFabric) {
    return { ...withPermission, modelFabric: explicitFabric }
  }
  return withPermission
}

export async function resolveDelegationSessionRoute(args: {
  runtime: OrcaRuntimeService
  bot: Bot
  node: PelagoPipelineAgentStepNode
  policyCeiling: PelagoRoutableTier
  effectiveTier?: PelagoRoutableTier
  effectiveModelSpec?: string
  hasInteractiveOwnerAuthority: boolean
}): Promise<DelegationSessionRoute> {
  const {
    runtime,
    bot,
    node,
    policyCeiling,
    effectiveTier,
    effectiveModelSpec,
    hasInteractiveOwnerAuthority
  } = args
  const routingSource: 'user' | 'bot-self' = hasInteractiveOwnerAuthority ? 'user' : 'bot-self'

  if (effectiveModelSpec?.trim()) {
    const { providerId, modelId } = await parseDelegationModelSpec(effectiveModelSpec, bot.agent)
    const overrides = await readModelCatalogOverrides().catch(() => [])
    let resolvedProviderId = providerId
    if (!resolvedProviderId && bot.modelFabric?.providerId) {
      const provider = await getHostModelFabricProviderStore()
        .getProvider(bot.modelFabric.providerId)
        .catch(() => null)
      if (provider?.models.some((m) => m.enabled !== false && m.id === modelId)) {
        resolvedProviderId = provider.id
      }
    }
    const cls = resolveModelClassification(bot.agent, modelId, overrides, resolvedProviderId)
    if (cls.tier === 'excluded') {
      throw new Error(`Model "${effectiveModelSpec}" is excluded by company model policy.`)
    }
    if (compareRoutableTiers(cls.tier, policyCeiling) > 0) {
      throw new Error(
        `Model "${effectiveModelSpec}" (tier ${cls.tier}) exceeds policy ceiling (${policyCeiling}).`
      )
    }
    const explicitFabric: Bot['modelFabric'] | null | undefined = resolvedProviderId
      ? { providerId: resolvedProviderId, modelId }
      : bot.modelFabric
        ? null
        : undefined
    const nextLaunch = explicitFabric
      ? bot.launch
      : { ...bot.launch, model: modelId }
    const routedBot = buildBotWithRouting(bot, bot.agent, nextLaunch, explicitFabric, false)
    const tier = effectiveTier ?? cls.tier
    return {
      sessionId: randomUUID(),
      bot: routedBot,
      ...(explicitFabric !== undefined ? { modelFabric: explicitFabric } : {}),
      modelUsed: explicitFabric ? `${explicitFabric.providerId}@${explicitFabric.modelId}` : modelId,
      routingMeta: {
        agent: routedBot.agent,
        tier,
        routingSource,
        routingReason: `pipeline step "${node.title}" (${effectiveModelSpec})`
      }
    }
  }

  if (effectiveTier) {
    const { decision } = await resolveBotModelRouteRuntime(runtime, bot, {
      tier: effectiveTier,
      specialty: node.specialty,
      requiresTools: true,
      allowHttpDirect: false,
      actsForOwner: hasInteractiveOwnerAuthority
    })
    const baseLaunch = decision.agent === bot.agent ? bot.launch : bot.launchByAgent?.[decision.agent]
    const mergedOptions =
      decision.effort || baseLaunch?.options
        ? { ...baseLaunch?.options, ...(decision.effort ? { effort: decision.effort } : {}) }
        : undefined
    const nextModel = decision.model ?? baseLaunch?.model
    const nextLaunch =
      nextModel || mergedOptions
        ? {
            ...(nextModel ? { model: nextModel } : {}),
            ...(mergedOptions ? { options: mergedOptions } : {})
          }
        : undefined
    const explicitFabric: Bot['modelFabric'] | null | undefined =
      decision.providerId && nextModel
        ? { providerId: decision.providerId, modelId: nextModel }
        : bot.modelFabric
          ? null
          : undefined
    const routedBot = buildBotWithRouting(
      bot,
      decision.agent,
      nextLaunch,
      explicitFabric,
      decision.permissionStepDownRequired
    )
    return {
      sessionId: randomUUID(),
      bot: routedBot,
      ...(explicitFabric !== undefined ? { modelFabric: explicitFabric } : {}),
      modelUsed: explicitFabric
        ? `${explicitFabric.providerId}@${explicitFabric.modelId}`
        : (routedBot.launch?.model ?? routedBot.agent),
      routingMeta: {
        agent: routedBot.agent,
        tier: decision.tier,
        routingSource,
        routingReason: `pipeline step "${node.title}" (tier ${effectiveTier})`
      }
    }
  }

  return {
    bot,
    modelUsed: bot.modelFabric
      ? `${bot.modelFabric.providerId}@${bot.modelFabric.modelId}`
      : (bot.launch?.model ?? bot.agent)
  }
}

export function preRegisterSessionTurnRouting(route: DelegationSessionRoute): void {
  if (!route.sessionId || !route.routingMeta) {
    return
  }
  const { agent, ...meta } = route.routingMeta
  for (const fence of [1, 2]) {
    rememberSessionTurnRouting(route.sessionId, agent, meta, fence, {
      stickyForTurn: true,
      keepOtherFences: true
    })
  }
}

export async function syncLiveSessionTurnRouting(
  runtime: OrcaRuntimeService,
  sessionId: string,
  route: DelegationSessionRoute
): Promise<void> {
  if (!route.routingMeta) {
    return
  }
  const liveFence = (await requireStructuredHost(runtime).catch(() => null))?.deps.store.getRecord(
    sessionId
  )?.lease.runtimeFence
  if (liveFence !== undefined && liveFence !== 1 && liveFence !== 2) {
    const { agent, ...meta } = route.routingMeta
    rememberSessionTurnRouting(sessionId, agent, meta, liveFence, {
      stickyForTurn: true,
      keepOtherFences: true
    })
  }
}
