// Which model a turn of an employee runs on. The employee is its main agent and stays on the program and
// model its owner chose; helpers it starts are picked by task and tier.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { ModelFabricSelection } from '../../../shared/model-fabric/model-fabric-schemas'
import { inferLocalTaskHint } from '../../../shared/ztc-bots/pelago-model-policy-hints'
import {
  clampTier,
  compareRoutableTiers,
  isFailClosedLocked,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoModelCatalogEntry,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { TurnRoutingHint } from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-runtime-service'
import { resolveDirectModelSupportsVision } from '../../pelago-direct/pelago-direct-vision-gate'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { evaluateLayeredBotBudgetStatus } from './pelago-layered-budget'
import { outsiderCapWasSet } from './pelago-model-policy-chain'
import type { ModelRouteResolution } from './pelago-model-router'
import { readModelTier } from './pelago-model-tier-lookup'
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
  /**
   * Whose model is asked for. `main` is the employee itself: the program and model its owner chose answer,
   * take the task and report, whatever the work is. `sub-agent` is a helper it starts; only a helper's model
   * is picked by task kind and tier.
   */
  role: 'main' | 'sub-agent'
  taskKind: PelagoTaskKind
  actsForOwner: boolean
  /** True ONLY for direct human owner-authored messages where `/tier <tier>` is trusted. */
  allowSlashTier?: boolean
  requiresTools?: boolean
  /** Message text, read for `/tier` alone. */
  textHint?: string
  /** A picture came with the message: one turn may go to a model that sees when the main model does not. */
  hasImages?: boolean
  /** Active session agent override when session switched providers away from `bot.agent`. */
  activeAgent?: BotAgent
  /** Active session Model Fabric provider scope (`null` = native CLI) to avoid cross-provider model mismatches. */
  activeProviderId?: string | null
  /** The model the session is on, when it is known to differ from the employee's own. */
  activeModel?: string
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

type MainModel = { agent: BotAgent; providerId?: string; model?: string }

function mainModelOf(bot: Bot, req: PelagoTaskRouteRequest): MainModel {
  const agent = req.activeAgent ?? bot.agent
  const own = agent === bot.agent
  const providerId =
    req.activeProviderId === undefined
      ? own
        ? bot.modelFabric?.providerId
        : undefined
      : (req.activeProviderId ?? undefined)
  const ownModel =
    own && providerId === bot.modelFabric?.providerId
      ? (bot.modelFabric?.modelId ?? bot.launch?.model)
      : undefined
  const model = req.activeModel ?? ownModel
  return { agent, ...(providerId ? { providerId } : {}), ...(model ? { model } : {}) }
}

/** Whether pictures would be taken out before the main model reads the message. */
async function mainModelMissesPictures(main: MainModel): Promise<boolean> {
  if (main.agent !== 'pelago-direct' || !main.providerId || !main.model) {
    return false
  }
  return !(await resolveDirectModelSupportsVision(
    { providerId: main.providerId, modelId: main.model },
    getHostModelFabricService().store
  ).catch(() => true))
}

/**
 * Says whether a turn runs on another model than the employee's own. `null` is the usual answer for `main`:
 * the employee stays who it is. It moves only for the owner's `/tier`, a picture its model cannot see, or a
 * limit the owner set (hard budget cap, a cap for outside people), and never to another program.
 */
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

  const isMain = req.role === 'main'
  const slash =
    req.actsForOwner && req.allowSlashTier === true && req.textHint
      ? inferLocalTaskHint({ text: req.textHint })
      : null
  const slashTier = slash?.tierSource === 'slash' ? slash.tier : undefined
  const ceiling = req.actsForOwner
    ? effective.maxTier
    : clampTier(effective.externalMaxTier, effective.maxTier)
  // The cap for outside people that nobody set guards what helpers cost; it does not replace the employee.
  const outsiderCapHolds =
    !isMain || outsiderCapWasSet({ company, departments, departmentsUnavailable }, bot)
  const needsExternalClamp = !req.actsForOwner && ceiling !== 'frontier' && outsiderCapHolds
  const mustEnforceClamp = budgetHardLocked || needsExternalClamp
  const main = mainModelOf(bot, req)
  const targetAgent = main.agent

  let needsEyes = false
  if (isMain && !slashTier) {
    needsEyes =
      !mustEnforceClamp &&
      req.actsForOwner &&
      req.hasImages === true &&
      effective.routingMode !== 'fixed' &&
      (await mainModelMissesPictures(main))
    if (!mustEnforceClamp && !needsEyes) {
      return null
    }
    if (mustEnforceClamp) {
      const limit = budgetHardLocked ? 'economy' : ceiling
      const tier = await readModelTier(runtime, main).catch(() => undefined)
      if (tier && tier !== 'excluded' && compareRoutableTiers(tier, limit) <= 0) {
        return null
      }
    }
  } else if (effective.routingMode === 'fixed' && !mustEnforceClamp && !slashTier) {
    return null
  }

  const specialty = needsEyes ? ('vision' as const) : undefined
  let route: Awaited<ReturnType<typeof resolveBotModelRouteRuntime>> | null = null
  let routeError: unknown = null
  try {
    route = await resolveBotModelRouteRuntime(runtime, bot, {
      ...(isMain ? {} : { taskKind: req.taskKind }),
      ...(slashTier ? { tier: slashTier } : {}),
      ...(specialty ? { specialty } : {}),
      agent: targetAgent,
      requiresTools: req.requiresTools !== false,
      allowHttpDirect: targetAgent === 'pelago-direct' || Boolean(bot.modelFabric),
      actsForOwner: req.actsForOwner,
      budgetHardLocked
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
  if (decision.agent !== targetAgent) {
    if (mustEnforceClamp) {
      throw new PelagoPolicyRouteBlockedError(
        `No compliant ${budgetHardLocked ? 'economy' : ceiling}-tier model is available on harness "${targetAgent}".`
      )
    }
    return null
  }
  if (needsEyes && !route.catalog.entries.some((entry) => seesPictures(entry, decision))) {
    return null
  }
  if (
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
  const routingSource = slashTier
    ? 'user'
    : budgetHardLocked || decision.cappedByBudget || needsExternalClamp
      ? 'policy'
      : 'auto-route'
  const tierFallbackNote =
    slashTier && decision.tier !== slashTier && !budgetHardLocked && !decision.cappedByExternal
      ? `fallback=${slashTier}->${decision.tier} (no healthy ${slashTier} model)`
      : undefined
  const reasonParts = [
    `task=${req.taskKind}`,
    `tier=${decision.tier}`,
    ...(tierFallbackNote ? [tierFallbackNote] : []),
    ...(specialty ? ['picture the main model cannot see'] : []),
    ...(slashTier && slash?.reason ? [slash.reason] : []),
    ...(budgetHardLocked ? ['budget-hard-cap'] : []),
    ...(needsExternalClamp ? ['external-ceiling'] : [])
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
      routingReason: reasonParts.join(' \u00b7 ')
    }
  }
}

function seesPictures(entry: PelagoModelCatalogEntry, chosen: ModelRouteResolution): boolean {
  return (
    entry.modelId === chosen.model &&
    (entry.providerId ?? undefined) === (chosen.providerId ?? undefined) &&
    entry.specialties.includes('vision')
  )
}
