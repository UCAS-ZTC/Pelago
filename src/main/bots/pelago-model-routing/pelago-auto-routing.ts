// Unified runtime auto-routing & failure auto-escalation resolver shared by delegations,
// group triage, direct chat, upward reports, worktree coding workers, and SOP pipelines.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { ModelFabricSelection } from '../../../shared/model-fabric/model-fabric-schemas'
import { inferLocalTaskHint } from '../../../shared/ztc-bots/pelago-model-policy-hints'
import {
  clampTier,
  isFailClosedLocked,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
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

export { isNonEscalatableErrorText, resolveAutoEscalationRoute } from './pelago-auto-escalation'

export class PelagoPolicyRouteBlockedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PelagoPolicyRouteBlockedError'
  }
}

export type PelagoTaskRouteRequest = {
  taskKind: PelagoTaskKind
  tier?: PelagoRoutableTier
  /** Optional heuristic complexity tier (respects `routingMode === 'fixed'` and explicit rules). */
  inferredTier?: PelagoRoutableTier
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
  const budgetStatus = await evaluateLayeredBotBudgetStatus({
    bot,
    companyPolicy: company,
    departments,
    departmentsUnavailable,
    allBots: runtime.bots.list(),
    effectiveBudget: effective.budget
  })
  const budgetHardLocked = budgetStatus.hardLocked || failClosed

  const localHint =
    req.actsForOwner && (req.textHint || req.hasImages || req.hasPdf)
      ? inferLocalTaskHint({
          text: req.textHint ?? '',
          hasImages: req.hasImages,
          hasPdf: req.hasPdf
        })
      : null
  const trustedSlashTier =
    req.actsForOwner && req.allowSlashTier === true && localHint?.tierSource === 'slash'
      ? localHint.tier
      : undefined
  const heuristicTier = req.actsForOwner
    ? (req.inferredTier ?? (localHint?.tierSource === 'heuristic' ? localHint.inferredTier : undefined))
    : undefined
  const taskRule = effective.taskRules[req.taskKind]
  const explicitTier = req.tier ?? trustedSlashTier
  const routedTier =
    explicitTier ?? (!taskRule || req.taskKind === 'delegation_general' ? heuristicTier : undefined)
  const explicitSpecialty = req.specialty ?? localHint?.specialty
  const ceiling = req.actsForOwner
    ? effective.maxTier
    : clampTier(effective.externalMaxTier, effective.maxTier)
  const needsExternalClamp = !req.actsForOwner && ceiling !== 'frontier'
  const mustEnforceClamp = budgetHardLocked || needsExternalClamp
  const targetAgent = req.activeAgent ?? bot.agent

  // Fixed routing mode only moves when budget hard-lock, external ceiling, or explicit tier demands it.
  if (effective.routingMode === 'fixed' && !mustEnforceClamp && !explicitTier) {
    return null
  }
  // Sticky default chats (e.g. normal direct_chat) stay on current session model unless a rule/hint/clamp fires.
  if (
    req.stickyDefault &&
    !mustEnforceClamp &&
    !routedTier &&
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
      ...(routedTier ? { tier: routedTier } : {}),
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
  const tierFallbackNote =
    routedTier &&
    decision.tier !== routedTier &&
    !budgetHardLocked &&
    !decision.cappedByExternal
      ? `fallback=${routedTier}->${decision.tier} (no healthy ${routedTier} model)`
      : undefined
  const reasonParts = [
    `task=${req.taskKind}`,
    `tier=${decision.tier}`,
    ...(tierFallbackNote ? [tierFallbackNote] : []),
    ...(explicitSpecialty ? [`specialty=${explicitSpecialty}`] : []),
    ...((trustedSlashTier || heuristicTier) && localHint?.reason ? [localHint.reason] : []),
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
