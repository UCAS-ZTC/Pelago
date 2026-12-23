// Pure & runtime tier/taskKind/escalation helpers shared by SOP pipeline direct_http and delegation step drivers.
import type { Bot } from '../../../shared/bot-types'
import { inferLocalTaskHint } from '../../../shared/ztc-bots/pelago-model-policy-hints'
import {
  clampTier,
  compareRoutableTiers,
  isFailClosedLocked,
  stepUpTier,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoRoutableTier,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoPipelineAgentStepNode } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  isNonEscalatableErrorText,
  resolveAutoEscalationRoute
} from '../pelago-model-routing/pelago-auto-routing'
import type { PelagoPipelineWorkspaceContext } from './pelago-pipeline-workspace-binding'

export function resolvePipelineStepTierAndTaskKind(args: {
  node: PelagoPipelineAgentStepNode
  workspace?: PelagoPipelineWorkspaceContext | null
  evalRoot: Record<string, unknown>
  policy: EffectivePelagoModelPolicy
  policyCeiling: PelagoRoutableTier
  requestedTier?: PelagoRoutableTier
  effectiveModelSpec?: string
  budgetHardLocked: boolean
}): {
  taskKind: PelagoTaskKind
  effectiveTier?: PelagoRoutableTier
  tierSource?: 'explicit' | 'heuristic' | 'escalated'
  escalatedFromTier?: PelagoRoutableTier
} {
  const promptHint =
    !args.requestedTier && args.policy.routingMode !== 'fixed' && args.node.promptTemplate
      ? inferLocalTaskHint({ text: args.node.promptTemplate })
      : null
  const isCodingStep =
    args.node.specialty === 'coding' ||
    args.node.specialty === 'debugging' ||
    promptHint?.specialty === 'coding' ||
    promptHint?.specialty === 'debugging' ||
    Boolean(args.workspace?.isGitWorktree)
  const taskKind: PelagoTaskKind = isCodingStep ? 'delegation_code' : 'delegation_general'
  const heuristicTier =
    !args.requestedTier && promptHint?.tierSource === 'heuristic'
      ? promptHint.inferredTier
      : undefined
  const rawTier = args.requestedTier ?? heuristicTier
  let effectiveTier = rawTier ? clampTier(rawTier, args.policyCeiling) : undefined
  let tierSource: 'explicit' | 'heuristic' | 'escalated' | undefined = args.requestedTier
    ? 'explicit'
    : heuristicTier
      ? 'heuristic'
      : undefined
  let escalatedFromTier: PelagoRoutableTier | undefined

  const loopIter =
    args.evalRoot.loop &&
    typeof args.evalRoot.loop === 'object' &&
    !Array.isArray(args.evalRoot.loop)
      ? Number((args.evalRoot.loop as { iteration?: unknown }).iteration ?? 1)
      : 1
  const stepRetry =
    args.evalRoot._stepRetry &&
    typeof args.evalRoot._stepRetry === 'object' &&
    !Array.isArray(args.evalRoot._stepRetry)
      ? (args.evalRoot._stepRetry as { attempt?: number; previousError?: string })
      : null
  // Cap auto-escalation strictly to attempt 2 or Maker-Checker loop iteration 2, never on 429/auth/budget errors.
  const retryEligible =
    stepRetry?.attempt === 2 && !isNonEscalatableErrorText(stepRetry.previousError)
  const loopEligible = loopIter === 2 && !stepRetry
  const shouldStepUp = retryEligible || loopEligible

  if (
    shouldStepUp &&
    args.policy.escalateOnFailure &&
    args.policy.routingMode !== 'fixed' &&
    !isFailClosedLocked(args.policy) &&
    !args.effectiveModelSpec &&
    !args.budgetHardLocked
  ) {
    const baseTier: PelagoRoutableTier =
      effectiveTier ?? args.policy.taskRules[taskKind]?.tier ?? 'balanced'
    const bumped = stepUpTier(baseTier)
    if (bumped && compareRoutableTiers(bumped, args.policyCeiling) <= 0) {
      escalatedFromTier = baseTier
      effectiveTier = bumped
      tierSource = 'escalated'
    }
  }
  return { taskKind, effectiveTier, tierSource, escalatedFromTier }
}

export async function tryEscalateDirectPipelineStep(args: {
  runtime: OrcaRuntimeService
  bot: Bot
  node: PelagoPipelineAgentStepNode
  taskKind?: PelagoTaskKind
  currentTier: PelagoRoutableTier
  allowOwnerModelTier: boolean
  errorText: string
  failedAgent: Bot['agent']
  failedProviderId: string
  failedModel: string
}) {
  return resolveAutoEscalationRoute(args.runtime, args.bot, {
    taskKind: args.taskKind ?? 'delegation_general',
    currentTier: args.currentTier,
    escalationCount: 0,
    actsForOwner: args.allowOwnerModelTier,
    errorText: args.errorText,
    specialty: args.node.specialty,
    requiresTools: false,
    allowHttpDirect: true,
    failedAgent: args.failedAgent,
    failedProviderId: args.failedProviderId,
    failedModel: args.failedModel
  }).catch(() => null)
}
