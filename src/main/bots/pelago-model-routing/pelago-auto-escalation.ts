// Fail-closed failure auto-escalation resolver shared by delegations, SOP pipelines, and subruns.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import {
  clampTier,
  compareRoutableTiers,
  isFailClosedLocked,
  stepUpTier
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { formatModelRegistryKey } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoModelSpecialty,
  PelagoRoutableTier,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { buildRoutedBotClone, type ResolvedTaskRoute } from './pelago-auto-routing'
import { evaluateLayeredBotBudgetStatus } from './pelago-layered-budget'
import {
  loadEffectiveModelPolicyForBot,
  resolveBotModelRouteRuntime
} from './pelago-model-router-runtime'
import { isRateLimitFailureText } from './pelago-turn-usage-stats'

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

/** Whether an employee may try a failed task once more; it does so on its own model. */
export async function mayRetryOnMainAgent(
  runtime: OrcaRuntimeService,
  bot: Bot,
  input: { tried: number; errorText: string }
): Promise<boolean> {
  if (input.tried >= 1 || bot.paused || isNonEscalatableErrorText(input.errorText)) {
    return false
  }
  const loaded = await loadEffectiveModelPolicyForBot(runtime, bot).catch(() => null)
  if (!loaded || !loaded.effective.escalateOnFailure || isFailClosedLocked(loaded.effective)) {
    return false
  }
  const { effective, company, departments, departmentsUnavailable } = loaded
  const budget = await evaluateLayeredBotBudgetStatus({
    bot,
    companyPolicy: company,
    departments,
    departmentsUnavailable,
    allBots: runtime.bots.list(),
    effectiveBudget: effective.budget
  })
  return !budget.hardLocked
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
    trigger?: 'failure' | 'rework_rejected'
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
  if (isRateLimitFailureText(req.errorText)) {
    return null
  }
  const budgetHardLocked = (
    await evaluateLayeredBotBudgetStatus({
      bot,
      companyPolicy: company,
      departments,
      departmentsUnavailable,
      allBots: runtime.bots.list(),
      effectiveBudget: effective.budget
    })
  ).hardLocked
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
  if (compareRoutableTiers(decision.tier, req.currentTier) <= 0) {
    return null
  }
  const { routedBot, modelFabric, turnModelId } = buildRoutedBotClone(bot, decision, false)
  const triggerReason =
    req.trigger === 'rework_rejected' ? 'after rework rejection' : 'after failure'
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
      routingReason: `Auto-escalated ${req.currentTier} -> ${decision.tier} ${triggerReason}`
    }
  }
}
