// Automatic cross-provider quota failover when a bot turn hits 429 / usage limits (max 2 per 15m window).
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { isBotGroupMemberSession } from '../../../shared/bots/bot-group'
import { formatModelRegistryKey } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import { switchBotSessionProviderInPlace } from '../pelago-bot-provider-switch'
import { checkBotLayeredBudgetLockReason } from './pelago-layered-budget'
import { modelRouteProviderScope, type ModelRouteResolution } from './pelago-model-router'
import { loadEffectiveModelPolicyForBot, resolveBotModelRouteRuntime } from './pelago-model-router-runtime'
import { isTrackedModelSubrunSession } from './pelago-model-usage-recorder'
import type { BotRunSend } from '../bot-run-turn-watch'
import type { QuotaCarryOn } from './pelago-quota-carry-on'
import { carryOnWithNextModel, quotaAccountName } from './pelago-quota-failover-retry'
import {
  canTriggerQuotaFailover,
  inFlightFailovers,
  isModelOfSessionFixed,
  MAX_FAILOVER_PER_TURN,
  recentFailoverEntries,
  recordQuotaFailoverAttempt,
  rememberNextModel,
  resetQuotaFailoverForTest,
  resolveFailedModelFabricTarget
} from './pelago-quota-failover-state'

export { isRateLimitFailureText } from './pelago-quota-failover-retry'
export {
  canTriggerQuotaFailover,
  MAX_FAILOVER_PER_TURN,
  recordQuotaFailoverAttempt,
  resetQuotaFailoverForTest,
  resolveFailedModelFabricTarget
}

export type QuotaFailoverResult =
  | {
      switched: true
      decision: ModelRouteResolution
      applied: string
      attempt: number
      autoRetried: boolean
      /** The message the work goes on with in the same chat. */
      carriedAs?: BotRunSend
    }
  | { switched: false; reason: string }

export type QuotaFailoverOptions = {
  failedModel?: string
  failedProviderId?: string
  expectedFence?: number
  tier?: PelagoRoutableTier
  actsForOwner: boolean
  excludeAgents?: readonly BotAgent[]
  reason?: string
  /** What the turn was about, when it can be sent again. */
  carry?: QuotaCarryOn | null
}

/**
 * Selects the next healthy cross-provider model in the current tier chain when `failedAgent` hits
 * rate/usage limits, switches `sessionId` in place (`routingSource: 'failover'`), says so in the chat and lets the
 * work go on there. Called once for each turn (see `pelago-quota-after-turn.ts`).
 */
export async function attemptBotQuotaFailover(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  failedAgent: BotAgent,
  options: QuotaFailoverOptions
): Promise<QuotaFailoverResult> {
  if (
    isBotGroupMemberSession(sessionId) ||
    isTrackedModelSubrunSession(sessionId) ||
    runtime.lookAround?.botOfLook(sessionId) ||
    runtime.lookAround?.botOfTidyUp(sessionId)
  ) {
    return { switched: false, reason: 'background_or_group_session' }
  }
  if (isModelOfSessionFixed(sessionId)) {
    return { switched: false, reason: 'model_of_step_fixed' }
  }
  if (inFlightFailovers.has(sessionId)) {
    return { switched: false, reason: 'failover_in_progress' }
  }
  const guard = canTriggerQuotaFailover(sessionId)
  if (!guard.allowed) {
    return { switched: false, reason: 'failover_limit_reached' }
  }
  inFlightFailovers.add(sessionId)
  try {
    return await executeQuotaFailover(
      runtime,
      bot,
      sessionId,
      failedAgent,
      options,
      guard.attempt
    )
  } finally {
    inFlightFailovers.delete(sessionId)
  }
}

async function executeQuotaFailover(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  failedAgent: BotAgent,
  options: QuotaFailoverOptions,
  attempt: number
): Promise<QuotaFailoverResult> {
  const isHardLocked = () =>
    checkBotLayeredBudgetLockReason({
      bot,
      allBots: runtime.bots.list(),
      listDepartments: () => runtime.pelagoOrg.listDepartments()
    })
  if (await isHardLocked()) {
    return { switched: false, reason: 'budget_hard_locked' }
  }
  const { effective } = await loadEffectiveModelPolicyForBot(runtime, bot)
  if (effective.routingMode === 'fixed' || effective.quotaFailover === false) {
    return { switched: false, reason: 'failover_disabled' }
  }
  const host = await requireStructuredHost(runtime).catch(() => null)
  const liveRecord = host?.deps.store.getRecord(sessionId)
  const liveResolved = resolveFailedModelFabricTarget({
    bot,
    failedAgent,
    record: liveRecord
  })
  const liveEffectiveProviderId = liveResolved.providerId
  if (
    liveRecord &&
    (liveRecord.provider !== failedAgent ||
      Boolean(liveRecord.pendingProviderSwitch) ||
      (options.expectedFence !== undefined &&
        liveRecord.lease.runtimeFence !== options.expectedFence) ||
      ('failedProviderId' in options &&
        options.failedProviderId !== undefined &&
        liveEffectiveProviderId !== options.failedProviderId))
  ) {
    return { switched: false, reason: 'stale_provider_state' }
  }

  // Chain all prior in-window failed provider scopes & model keys so attempt 2 never ping-pongs A -> B -> A,
  // while still allowing same-harness failover across distinct Model Fabric providers (e.g. native -> BYOK).
  const failedTarget = resolveFailedModelFabricTarget({
    bot,
    failedAgent,
    record: liveRecord,
    failedModel: options.failedModel,
    explicitProviderId: options.failedProviderId
  })
  const failedProviderId = failedTarget.providerId
  const failedBareModel = failedTarget.bareModel
  const failedScope = modelRouteProviderScope(failedAgent, failedProviderId)
  const prior = recentFailoverEntries(sessionId, Date.now())
  const excludeAgents = new Set<BotAgent>(options.excludeAgents ?? [])
  const excludeProviders = new Set<string>([failedScope])
  const excludeKeys = new Set<string>()
  if (failedBareModel) {
    excludeKeys.add(
      formatModelRegistryKey(failedAgent, failedBareModel, failedProviderId).toLowerCase()
    )
  }
  if (options.failedModel && options.failedModel !== failedBareModel) {
    excludeKeys.add(
      formatModelRegistryKey(failedAgent, options.failedModel, failedProviderId).toLowerCase()
    )
  }
  for (const item of prior) {
    if (item.providerScope) {
      excludeProviders.add(item.providerScope)
    } else if (item.agent) {
      excludeAgents.add(item.agent)
    }
    if (item.modelKey) {
      excludeKeys.add(item.modelKey)
    }
  }

  const allowHttpDirect =
    bot.agent === 'pelago-direct' ||
    failedAgent === 'pelago-direct' ||
    Boolean(bot.modelFabric) ||
    Boolean(liveRecord?.modelFabric)
  let route: Awaited<ReturnType<typeof resolveBotModelRouteRuntime>>
  try {
    route = await resolveBotModelRouteRuntime(runtime, bot, {
      tier: options.tier ?? 'balanced',
      actsForOwner: options.actsForOwner,
      requiresTools: true,
      allowHttpDirect,
      ...(excludeAgents.size > 0 ? { excludeAgents } : {}),
      excludeProviders,
      ...(excludeKeys.size > 0 ? { excludeKeys } : {})
    })
  } catch (error) {
    console.warn(`[bots] no model takes over from ${failedAgent}:`, error)
    return { switched: false, reason: 'no_alternate_provider' }
  }
  const chosenScope = modelRouteProviderScope(route.decision.agent, route.decision.providerId)
  if (excludeAgents.has(route.decision.agent) || excludeProviders.has(chosenScope)) {
    return { switched: false, reason: 'no_alternate_provider' }
  }

  const launch =
    route.decision.model || route.decision.effort
      ? {
          ...(route.decision.model ? { model: route.decision.model } : {}),
          ...(route.decision.effort ? { options: { effort: route.decision.effort } } : {})
        }
      : undefined
  const nextModelFabric =
    route.decision.providerId && route.decision.model
      ? { providerId: route.decision.providerId, modelId: route.decision.model }
      : null

  const switched = await switchBotSessionProviderInPlace(runtime, bot, sessionId, {
    targetAgent: route.decision.agent,
    launch,
    routingSource: 'failover',
    routingReason: options.reason ?? `Auto-failover from ${failedAgent} after rate/usage limit`,
    tier: route.decision.tier,
    preservePermissionMode: !route.decision.permissionStepDownRequired,
    resumePooledHandle: true,
    replaceOptions: true,
    modelFabric: nextModelFabric
  })
  if (!switched.ok) {
    return { switched: false, reason: switched.error }
  }
  rememberNextModel(sessionId, {
    agent: route.decision.agent,
    ...(route.decision.providerId ? { providerId: route.decision.providerId } : {}),
    ...(route.decision.model ? { model: route.decision.model } : {})
  })
  recordQuotaFailoverAttempt(
    sessionId,
    Date.now(),
    failedAgent,
    failedBareModel ?? options.failedModel,
    failedProviderId
  )

  const carriedAs = await carryOnWithNextModel({
    runtime,
    host,
    bot,
    sessionId,
    from: quotaAccountName(failedAgent, failedProviderId),
    nextAgent: route.decision.agent,
    nextProviderId: route.decision.providerId,
    nextModel: route.decision.model,
    carry: (await isHardLocked()) ? null : (options.carry ?? null)
  })

  return {
    switched: true,
    decision: route.decision,
    applied: switched.result.applied,
    attempt,
    autoRetried: carriedAs !== null,
    ...(carriedAs ? { carriedAs } : {})
  }
}
