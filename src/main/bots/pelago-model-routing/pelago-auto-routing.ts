// Unified runtime auto-routing & failure auto-escalation resolver shared by delegations,
// group triage, direct chat, upward reports, worktree coding workers, and SOP pipelines.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { ModelFabricSelection } from '../../../shared/model-fabric/model-fabric-schemas'
import { inferLocalTaskHint } from '../../../shared/ztc-bots/pelago-model-policy-hints'
import {
  clampTier,
  compareRoutableTiers,
  isFailClosedLocked,
  stepUpTier,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { formatModelRegistryKey } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoModelSpecialty,
  PelagoRoutableTier,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { TurnRoutingHint } from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { evaluateLayeredBotBudgetStatus } from './pelago-layered-budget'
import type { ModelRouteResolution } from './pelago-model-router'
import {
  loadEffectiveModelPolicyForBot,
  resolveBotModelRouteRuntime
} from './pelago-model-router-runtime'
import { isRateLimitFailureText } from './pelago-turn-usage-stats'

export class PelagoPolicyRouteBlockedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PelagoPolicyRouteBlockedError'
  }
}

export type PelagoTaskRouteRequest = {
  taskKind: PelagoTaskKind
  tier?: PelagoRoutableTier
  specialty?: PelagoModelSpecialty
  actsForOwner: boolean
  /** True ONLY for direct human owner-authored messages where `/tier <tier>` is trusted. */
  allowSlashTier?: boolean
  requiresTools?: boolean
  allowHttpDirect?: boolean
  /** Optional message/body text for zero-latency L2 hint detection (`/tier`, coding/debugging). */
  textHint?: string
  hasImages?: boolean
  hasPdf?: boolean
  /** When true, only switch if explicit tier/specialty, L2 hint, taskRule, or ceiling/budget demands it. */
  stickyDefault?: boolean
  /** When true, constrain resolved model to the session's active agent harness (in-place per-turn override). */
  sameAgentOnly?: boolean
  /** Active session agent override when session switched providers away from `bot.agent`. */
  activeAgent?: BotAgent
  /** Active session Model Fabric provider scope (`null` = native CLI) to avoid cross-provider model mismatches. */
  activeProviderId?: string | null
  excludeKeys?: ReadonlySet<string>
}

export type ResolvedTaskRoute = {
  applied: boolean
  taskKind: PelagoTaskKind
  effective: EffectivePelagoModelPolicy
  budgetHardLocked: boolean
  decision: ModelRouteResolution
  /** Bot clone patched with routed agent/model/modelFabric/permissionMode step-down for fresh sessions. */
  routedBot: Bot
  /** Model Fabric selection to bind on the session/turn when routed to a managed provider model. */
  modelFabric?: ModelFabricSelection
  /** Per-turn model string (`providerId/modelId` for pelago-direct or `modelId` for native CLI). */
  turnModelId?: string
  /** Attribution hint ready for `rememberSessionTurnRouting(...)`. */
  routingHint: TurnRoutingHint
}

export function buildRoutedBotClone(
  bot: Bot,
  decision: ModelRouteResolution,
  budgetHardLocked: boolean
): { routedBot: Bot; modelFabric?: ModelFabricSelection; turnModelId?: string } {
  const sameAgent = decision.agent === bot.agent
  const baseLaunch = sameAgent ? bot.launch : bot.launchByAgent?.[decision.agent]
  const mergedOptions =
    decision.effort || baseLaunch?.options
      ? { ...baseLaunch?.options, ...(decision.effort ? { effort: decision.effort } : {}) }
      : undefined
  const nextModel = budgetHardLocked ? decision.model : (decision.model ?? baseLaunch?.model)
  const modelFabric: ModelFabricSelection | undefined =
    decision.providerId && decision.model
      ? { providerId: decision.providerId, modelId: decision.model }
      : undefined
  const turnModelId =
    decision.agent === 'pelago-direct' && modelFabric
      ? `${modelFabric.providerId}/${modelFabric.modelId}`
      : nextModel
  const nextLaunch =
    nextModel || mergedOptions
      ? {
          ...(nextModel ? { model: nextModel } : {}),
          ...(mergedOptions ? { options: mergedOptions } : {})
        }
      : undefined
  const routedBot: Bot = {
    ...bot,
    agent: decision.agent,
    ...(decision.permissionStepDownRequired && bot.permissionMode === 'full-access'
      ? { permissionMode: 'ask' }
      : {}),
    ...(nextLaunch ? { launch: nextLaunch } : { launch: undefined }),
    ...(modelFabric ? { modelFabric } : { modelFabric: undefined })
  }
  return { routedBot, modelFabric, turnModelId }
}

/** Resolves a policy-gated three-tier route for any Pelago daily task scenario (fail-closed on hard caps & external ceilings). */
export async function resolveTaskRouteForBot(
  runtime: OrcaRuntimeService,
  bot: Bot,
  req: PelagoTaskRouteRequest
): Promise<ResolvedTaskRoute | null> {
  const loaded = await loadEffectiveModelPolicyForBot(runtime, bot).catch(() => null)
  if (!loaded) {
    throw new PelagoPolicyRouteBlockedError(
      `Model policy could not be loaded for "${bot.name}"; refusing to bypass budget and routing policy.`
    )
  }
  const { effective, company, departments, departmentsUnavailable } = loaded
  const failClosed = isFailClosedLocked(company)
  const budgetStatus = evaluateLayeredBotBudgetStatus({
    bot,
    companyPolicy: company,
    departments,
    departmentsUnavailable,
    allBots: runtime.bots.list(),
    effectiveBudget: effective.budget
  })
  const budgetHardLocked = budgetStatus.hardLocked || failClosed

  const localHint =
    req.textHint || req.hasImages || req.hasPdf
      ? inferLocalTaskHint({
          text: req.textHint ?? '',
          hasImages: req.hasImages,
          hasPdf: req.hasPdf
        })
      : null
  const trustedSlashTier =
    req.actsForOwner && req.allowSlashTier === true ? localHint?.tier : undefined
  const taskRule = effective.taskRules[req.taskKind]
  const explicitTier = req.tier ?? trustedSlashTier
  const explicitSpecialty = req.specialty ?? localHint?.specialty
  const ceiling = req.actsForOwner
    ? effective.maxTier
    : clampTier(effective.externalMaxTier, effective.maxTier)
  const needsExternalClamp = !req.actsForOwner && ceiling !== 'frontier'
  const mustEnforceClamp = budgetHardLocked || needsExternalClamp
  const targetAgent = req.activeAgent ?? bot.agent

  // Fixed routing mode only moves when budget hard-lock or external ceiling requires clamping.
  if (effective.routingMode === 'fixed' && !mustEnforceClamp && !req.tier) {
    return null
  }
  // Sticky default chats (e.g. normal direct_chat) stay on current session model unless a rule/hint/clamp fires.
  if (
    req.stickyDefault &&
    !mustEnforceClamp &&
    !explicitTier &&
    !explicitSpecialty &&
    !taskRule
  ) {
    return null
  }

  let route: Awaited<ReturnType<typeof resolveBotModelRouteRuntime>> | null = null
  let routeError: unknown = null
  try {
    route = await resolveBotModelRouteRuntime(runtime, bot, {
      taskKind: req.taskKind,
      ...(explicitTier ? { tier: explicitTier } : {}),
      ...(explicitSpecialty ? { specialty: explicitSpecialty } : {}),
      ...(req.sameAgentOnly ? { agent: targetAgent } : {}),
      requiresTools: req.requiresTools !== false,
      allowHttpDirect:
        req.allowHttpDirect ?? (targetAgent === 'pelago-direct' || Boolean(bot.modelFabric)),
      actsForOwner: req.actsForOwner,
      budgetHardLocked,
      ...(req.excludeKeys ? { excludeKeys: req.excludeKeys } : {})
    })
  } catch (err) {
    routeError = err
  }

  if (!route) {
    if (mustEnforceClamp) {
      throw new PelagoPolicyRouteBlockedError(
        routeError instanceof Error
          ? routeError.message
          : budgetHardLocked
            ? `Pelago budget hard cap reached for "${bot.name}" and no compliant Economy model is available.`
            : `No compliant ${ceiling}-tier model is available for non-owner turn on "${bot.name}".`
      )
    }
    return null
  }
  const { decision } = route
  if (req.sameAgentOnly && decision.agent !== targetAgent) {
    if (mustEnforceClamp) {
      throw new PelagoPolicyRouteBlockedError(
        `No compliant ${budgetHardLocked ? 'economy' : ceiling}-tier model is available on harness "${targetAgent}".`
      )
    }
    return null
  }
  if (
    req.sameAgentOnly &&
    targetAgent !== 'pelago-direct' &&
    req.activeProviderId !== undefined &&
    (decision.providerId ?? null) !== req.activeProviderId
  ) {
    if (mustEnforceClamp) {
      throw new PelagoPolicyRouteBlockedError(
        `Active session provider scope cannot satisfy ${budgetHardLocked ? 'economy' : ceiling}-tier cap on "${targetAgent}".`
      )
    }
    return null
  }
  const { routedBot, modelFabric, turnModelId } = buildRoutedBotClone(
    bot,
    decision,
    budgetHardLocked
  )
  const routingSource = trustedSlashTier
    ? 'user'
    : budgetHardLocked || decision.cappedByBudget || decision.cappedByExternal
      ? 'policy'
      : 'auto-route'
  const reasonParts = [
    `task=${req.taskKind}`,
    `tier=${decision.tier}`,
    ...(explicitSpecialty ? [`specialty=${explicitSpecialty}`] : []),
    ...(trustedSlashTier && localHint?.reason ? [localHint.reason] : []),
    ...(budgetHardLocked ? ['budget-hard-cap'] : []),
    ...(decision.cappedByExternal ? ['external-ceiling'] : [])
  ]
  return {
    applied: Boolean(decision.model || decision.providerId || decision.agent !== bot.agent),
    taskKind: req.taskKind,
    effective,
    budgetHardLocked,
    decision,
    routedBot,
    modelFabric,
    turnModelId,
    routingHint: {
      tier: decision.tier,
      routingSource,
      taskKind: req.taskKind,
      routingReason: reasonParts.join(' · ')
    }
  }
}

export function isNonEscalatableErrorText(errorText: string | null | undefined): boolean {
  if (!errorText) {
    return false
  }
  if (isRateLimitFailureText(errorText)) {
    return true
  }
  return /\b(?:abort(?:ed)?|cancel(?:ed|led)?|interrupted|supersed(?:ed)?|budget(?:\s+hard\s+cap)?|cost\s+cap|spend\s+cap|maxTotalCostUsd|policy\s+ceiling|paused|permission\s+denied|unauthorized|forbidden|invalid\s+api\s+key|authentication\s+failed|payment\s+required)\b|\b(?:http|status|code|error)\s*[:=]?\s*(?:401|402|403|429)\b/i.test(
    errorText
  )
}

/**
 * Shared fail-closed auto-escalation resolver for delegations and SOP pipelines.
 * Enforces: routingMode != fixed, escalateOnFailure == true, !failClosed, !budgetHardLocked,
 * max 1 escalation, 429 left to quotaFailover, stepUpTier <= ceiling, and excludeKeys on failed model.
 */
export async function resolveAutoEscalationRoute(
  runtime: OrcaRuntimeService,
  bot: Bot,
  req: {
    taskKind: PelagoTaskKind
    currentTier: PelagoRoutableTier
    escalationCount: number
    actsForOwner: boolean
    errorText?: string | null
    specialty?: PelagoModelSpecialty
    requiresTools?: boolean
    allowHttpDirect?: boolean
    failedAgent?: BotAgent
    failedProviderId?: string
    failedModel?: string
    remainingBudgetOk?: boolean
  }
): Promise<ResolvedTaskRoute | null> {
  if (req.escalationCount >= 1 || req.remainingBudgetOk === false || bot.paused) {
    return null
  }
  if (isNonEscalatableErrorText(req.errorText)) {
    return null
  }
  const loaded = await loadEffectiveModelPolicyForBot(runtime, bot).catch(() => null)
  if (!loaded) {
    return null
  }
  const { effective, company, departments, departmentsUnavailable } = loaded
  if (
    effective.routingMode === 'fixed' ||
    !effective.escalateOnFailure ||
    isFailClosedLocked(effective)
  ) {
    return null
  }
  // Leave rate-limit / quota failures to sideways same-tier quotaFailover when enabled.
  if (isRateLimitFailureText(req.errorText)) {
    return null
  }
  const budgetHardLocked = evaluateLayeredBotBudgetStatus({
    bot,
    companyPolicy: company,
    departments,
    departmentsUnavailable,
    allBots: runtime.bots.list(),
    effectiveBudget: effective.budget
  }).hardLocked
  if (budgetHardLocked) {
    return null
  }
  const ceiling = req.actsForOwner
    ? effective.maxTier
    : clampTier(effective.externalMaxTier, effective.maxTier)
  const nextTier = stepUpTier(req.currentTier)
  if (!nextTier || compareRoutableTiers(nextTier, ceiling) > 0) {
    return null
  }

  const excludeKeys = new Set<string>()
  if (req.failedAgent && req.failedModel) {
    excludeKeys.add(
      formatModelRegistryKey(req.failedAgent, req.failedModel, req.failedProviderId)
    )
  }
  const route = await resolveBotModelRouteRuntime(runtime, bot, {
    taskKind: req.taskKind,
    tier: nextTier,
    ...(req.specialty ? { specialty: req.specialty } : {}),
    requiresTools: req.requiresTools !== false,
    allowHttpDirect:
      req.allowHttpDirect ?? (bot.agent === 'pelago-direct' || Boolean(bot.modelFabric)),
    actsForOwner: req.actsForOwner,
    budgetHardLocked: false,
    excludeKeys
  }).catch(() => null)
  if (!route) {
    return null
  }
  const { decision } = route
  // Require strict upward tier step — never label same-tier or lower-tier fallbacks as escalations.
  if (compareRoutableTiers(decision.tier, req.currentTier) <= 0) {
    return null
  }
  const { routedBot, modelFabric, turnModelId } = buildRoutedBotClone(bot, decision, false)
  return {
    applied: true,
    taskKind: req.taskKind,
    effective,
    budgetHardLocked: false,
    decision,
    routedBot,
    modelFabric,
    turnModelId,
    routingHint: {
      tier: decision.tier,
      routingSource: 'escalation',
      taskKind: req.taskKind,
      escalatedFromTier: req.currentTier,
      routingReason: `Auto-escalated ${req.currentTier} -> ${decision.tier} after failure`
    }
  }
}
