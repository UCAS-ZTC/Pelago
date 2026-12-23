// Tier- and modelSpec-aware session routing helper for delegation/headless SOP pipeline steps.
import { randomUUID } from 'node:crypto'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { botOnSetup } from '../../../shared/bots/bot-agent-setup'
import { parseModelSpecParts } from '../../../shared/model-fabric/model-fabric-spec-parser'
import { compareRoutableTiers } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoRoutableTier,
  PelagoRoutingMode,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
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
    routingSource: 'user' | 'bot-self' | 'auto-route' | 'escalation'
    taskKind?: PelagoTaskKind
    escalatedFromTier?: PelagoRoutableTier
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
  taskKind?: PelagoTaskKind
  routingMode?: PelagoRoutingMode
  escalatedFromTier?: PelagoRoutableTier
  excludeKeys?: ReadonlySet<string>
  effectiveTier?: PelagoRoutableTier
  tierSource?: 'explicit' | 'heuristic' | 'escalated'
  effectiveModelSpec?: string
  hasInteractiveOwnerAuthority: boolean
}): Promise<DelegationSessionRoute> {
  const {
    runtime,
    bot,
    node,
    policyCeiling,
    taskKind,
    routingMode,
    escalatedFromTier,
    excludeKeys,
    effectiveTier,
    tierSource,
    effectiveModelSpec,
    hasInteractiveOwnerAuthority
  } = args
  const routingSource: 'user' | 'bot-self' | 'auto-route' | 'escalation' = escalatedFromTier
    ? 'escalation'
    : tierSource === 'heuristic'
      ? 'auto-route'
      : effectiveTier
        ? hasInteractiveOwnerAuthority
          ? 'user'
          : 'bot-self'
        : 'auto-route'

  if (effectiveModelSpec?.trim()) {
    const { providerId, modelId } = await parseDelegationModelSpec(effectiveModelSpec, bot.agent)
    const overrides = await readModelCatalogOverrides().catch(() => [])
    let resolvedProviderId = providerId
    let specProvider = resolvedProviderId
      ? await getHostModelFabricProviderStore()
          .getProvider(resolvedProviderId)
          .catch(() => null)
      : null
    if (!resolvedProviderId && bot.modelFabric?.providerId) {
      const candidate = await getHostModelFabricProviderStore()
        .getProvider(bot.modelFabric.providerId)
        .catch(() => null)
      if (candidate?.models.some((m) => m.enabled !== false && m.id === modelId)) {
        resolvedProviderId = candidate.id
        specProvider = candidate
      }
    }
    const listed = specProvider?.models.find((m) => m.id.toLowerCase() === modelId.toLowerCase())
    const cls = resolveModelClassification(
      bot.agent,
      modelId,
      overrides,
      resolvedProviderId,
      listed?.tier ? { tier: listed.tier } : {}
    )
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
    return {
      sessionId: randomUUID(),
      bot: routedBot,
      ...(explicitFabric !== undefined ? { modelFabric: explicitFabric } : {}),
      modelUsed: explicitFabric ? `${explicitFabric.providerId}@${explicitFabric.modelId}` : modelId,
      routingMeta: {
        agent: routedBot.agent,
        tier: cls.tier,
        routingSource,
        routingReason: `pipeline step "${node.title}" (${effectiveModelSpec})`
      }
    }
  }

  if ((effectiveTier && tierSource !== 'heuristic') || (routingMode !== 'fixed' && (effectiveTier || taskKind))) {
    const { decision } = await resolveBotModelRouteRuntime(runtime, bot, {
      ...(taskKind ? { taskKind } : {}),
      ...(effectiveTier ? { tier: effectiveTier } : {}),
      specialty: node.specialty,
      requiresTools: true,
      allowHttpDirect: bot.agent === 'pelago-direct',
      actsForOwner: hasInteractiveOwnerAuthority,
      ...(excludeKeys ? { excludeKeys } : {})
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
        ...(taskKind ? { taskKind } : {}),
        ...(escalatedFromTier ? { escalatedFromTier } : {}),
        routingReason: `pipeline step "${node.title}" (${taskKind ?? 'tier'} -> ${decision.tier})`
      }
    }
  }

  // Fixed-mode fallback still validates the bot's configured model against policyCeiling.
  if (policyCeiling !== 'frontier') {
    const defaultModel = bot.modelFabric?.modelId ?? bot.launch?.model
    if (defaultModel) {
      const [overrides, defaultProvider] = await Promise.all([
        readModelCatalogOverrides().catch(() => []),
        bot.modelFabric?.providerId
          ? getHostModelFabricProviderStore()
              .getProvider(bot.modelFabric.providerId)
              .catch(() => null)
          : null
      ])
      const listed = defaultProvider?.models.find(
        (m) => m.id.toLowerCase() === defaultModel.toLowerCase()
      )
      const cls = resolveModelClassification(
        bot.agent,
        defaultModel,
        overrides,
        bot.modelFabric?.providerId,
        listed?.tier ? { tier: listed.tier } : {}
      )
      if (cls.tier === 'excluded' || compareRoutableTiers(cls.tier, policyCeiling) > 0) {
        throw new Error(
          `Bot "${bot.name}" default model "${defaultModel}" (tier ${cls.tier}) exceeds policy ceiling (${policyCeiling}).`
        )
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
