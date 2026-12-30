// Dual-track Agent Step Driver (`direct_http` / `delegation` / `headless` + native `extract_grounded`) for SOP Pipelines.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { clampTier } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoRoutableTier,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineResolvedExecutionMode,
  PelagoPipelineRun,
  PelagoPipelineStepUsage
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  pipelineStepTakesTools,
  pipelineStepTimeoutMs
} from '../../../shared/ztc-bots/pelago-pipeline-step-mode'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { evaluateLayeredBotBudgetStatus } from '../pelago-model-routing/pelago-layered-budget'
import { outsiderCapWasSet } from '../pelago-model-routing/pelago-model-policy-chain'
import { loadEffectiveModelPolicyForBot } from '../pelago-model-routing/pelago-model-router-runtime'
import { checkedWorkRecord } from './pelago-pipeline-checked-work'
import { executeDelegationPipelineStep } from './pelago-pipeline-delegation-step'
import { tryExecuteDirectHttpPipelineStep } from './pelago-pipeline-direct-step'
import { tryExecuteGroundedExtractStep } from './pelago-pipeline-extract-step'
import {
  isUntrustedEventPipelineRun,
  pipelineRunMayUseTools
} from './pelago-pipeline-signals'
import { resolvePipelineStepTier } from './pelago-pipeline-step-escalation'
import {
  parseJsonOrTextOutput,
  renderPipelineStepPrompt,
  resolveModelOverrideForStep
} from './pelago-pipeline-step-prompt'
import type { PelagoPipelineWorkspaceContext } from './pelago-pipeline-workspace-binding'

export { renderPipelineStepPrompt, resolveModelOverrideForStep } from './pelago-pipeline-step-prompt'

export type StepDriverOutcome = {
  executionMode: PelagoPipelineResolvedExecutionMode
  botId: string
  modelUsed: string | null
  sessionId: string | null
  delegationId: string | null
  routing?: {
    tier: PelagoRoutableTier
    taskKind?: PelagoTaskKind
    routingSource: string
    escalatedFromTier?: PelagoRoutableTier
  }
  /** `step`: the owner named a model or tier on the step; `employee`: the employee's main agent did it. */
  modelSource?: 'employee' | 'step'
  renderedPrompt?: string | null
  output: Record<string, unknown>
  artifactIds: string[]
  verification: PelagoVerificationSummary | null
  costUsd: number
  usage?: PelagoPipelineStepUsage | null
}

export type StepSessionWaiter = (
  botId: string,
  sessionId: string,
  timeoutMs: number,
  signal: AbortSignal
) => Promise<{
  ok: boolean
  text: string
  structuredResult: Record<string, unknown> | null
  error?: string
}>

export async function executePipelineAgentStep(args: {
  runtime: OrcaRuntimeService
  run: PelagoPipelineRun
  node: PelagoPipelineAgentStepNode
  stepExecId: string
  evalRoot: Record<string, unknown>
  departments: readonly PelagoDepartmentRecord[]
  workspace?: PelagoPipelineWorkspaceContext | null
  signal: AbortSignal
  onPromptRendered?: (renderedPrompt: string) => Promise<void>
  preRegisterSession?: (sessionId: string, botId: string, isIsolatedWorktree: boolean) => void
  unregisterSession?: (sessionId: string) => void
  onSessionBound: (
    sessionId: string,
    botId: string,
    isIsolatedWorktree?: boolean
  ) => Promise<void>
  waitForSessionTurn: StepSessionWaiter
}): Promise<StepDriverOutcome> {
  const { runtime, run, node, stepExecId, evalRoot, signal } = args
  if (signal.aborted) {
    throw new Error(
      signal.reason instanceof Error ? signal.reason.message : 'Pipeline step aborted.'
    )
  }
  const bot: Bot | null = resolveDynamicOrgBotTarget(
    runtime.bots.list(),
    node.botTarget,
    run.initiatedByBotId,
    args.departments
  )
  if (!bot) {
    throw new Error(`Step "${node.title}" target bot not found: ${node.botTarget}`)
  }
  if (bot.paused) {
    throw new Error(`Step "${node.title}" cannot run because bot "${bot.name}" is paused.`)
  }
  const policy = await loadEffectiveModelPolicyForBot(runtime, bot)
  const layeredBudget = await evaluateLayeredBotBudgetStatus({
    bot,
    companyPolicy: policy.company,
    departments: policy.departments,
    departmentsUnavailable: policy.departmentsUnavailable,
    allBots: runtime.bots.list(),
    effectiveBudget: policy.effective.budget
  })
  if (layeredBudget.hardLocked) {
    throw new Error(
      `Bot "${bot.name}" hit budget hard cap (${layeredBudget.reasons.join('; ') || 'hard cap'}).`
    )
  }
  const isUntrustedEventRun = isUntrustedEventPipelineRun(run)
  const hasInteractiveOwnerAuthority = run.actsForOwner && !isUntrustedEventRun
  const override = resolveModelOverrideForStep(run.modelOverrides, node.id, bot.id)
  const requestedTier = override ? override.tier : node.tier
  const effectiveModelSpec = override ? override.modelSpec : node.modelSpec
  const outsideCeiling = clampTier(policy.effective.externalMaxTier, policy.effective.maxTier)
  // The highest tier is about other models. The employee's own is the owner's choice and held only to a cap
  // someone set for messages from outside.
  const policyCeiling =
    requestedTier || effectiveModelSpec
      ? hasInteractiveOwnerAuthority
        ? policy.effective.maxTier
        : outsideCeiling
      : hasInteractiveOwnerAuthority || !outsiderCapWasSet(policy, bot)
        ? 'frontier'
        : outsideCeiling
  const { taskKind, explicitTier } = resolvePipelineStepTier({
    node,
    workspace: args.workspace,
    policyCeiling,
    requestedTier
  })
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const checked = node.checks
    ? checkedWorkRecord(node.checks, await runtime.pelagoPipelines.store().listStepExecutions(run.runId))
    : null
  const prompt = [
    renderPipelineStepPrompt(node.promptTemplate, evalRoot),
    ...(checked ? [checked] : [])
  ].join('\n\n')
  const scrubbedRenderedPrompt = scrubDirectToolText(prompt, vaultSecrets).slice(0, 16_000)
  await args.onPromptRendered?.(scrubbedRenderedPrompt).catch(() => undefined)
  const extracted = await tryExecuteGroundedExtractStep({
    runtime,
    run,
    node,
    bot,
    stepExecId,
    evalRoot,
    prompt,
    policy: policy.effective,
    companyPolicy: policy.company,
    departments: policy.departments,
    departmentsUnavailable: policy.departmentsUnavailable,
    effectiveTier: explicitTier,
    effectiveModelSpec,
    vaultSecrets,
    workspace: args.workspace,
    signal
  })
  if (extracted) {
    return { ...extracted, renderedPrompt: scrubbedRenderedPrompt }
  }

  const mayUseTools = pipelineRunMayUseTools(run)
  // One plain call can only stand for an employee whose main agent is such a call, or for a model the owner
  // named on the step. Everyone else does the step on their own program.
  const isPlainAgent = bot.agent === 'pelago-direct' || Boolean(effectiveModelSpec || explicitTier)
  if (!pipelineStepTakesTools(node, mayUseTools) && !isPlainAgent && !mayUseTools) {
    throw new Error(
      `Step "${node.title}" is done by "${bot.name}" on ${bot.agent}, and a run started from outside or a replay may not start that program. Give the step to an employee on Pelago Direct, or name a model on the step.`
    )
  }
  if (isPlainAgent && !pipelineStepTakesTools(node, mayUseTools)) {
    const direct = await tryExecuteDirectHttpPipelineStep({
      runtime,
      run,
      node,
      bot,
      departments: args.departments,
      stepExecId,
      prompt,
      policyCeiling,
      taskKind,
      explicitTier,
      effectiveModelSpec,
      timeoutMs: pipelineStepTimeoutMs(node, false),
      vaultSecrets,
      signal,
      parseOutput: (rawText) => parseJsonOrTextOutput(rawText, node.outputMode)
    })
    if (direct) {
      return { ...direct, renderedPrompt: scrubbedRenderedPrompt }
    }
  }

  return executeDelegationPipelineStep({
    runtime,
    run,
    node,
    bot,
    stepExecId,
    prompt,
    scrubbedRenderedPrompt,
    policyCeiling,
    taskKind,
    explicitTier,
    effectiveModelSpec,
    hasInteractiveOwnerAuthority,
    isUntrustedEventRun,
    timeoutMs: pipelineStepTimeoutMs(node, true),
    vaultSecrets,
    workspace: args.workspace,
    signal,
    preRegisterSession: args.preRegisterSession,
    unregisterSession: args.unregisterSession,
    onSessionBound: args.onSessionBound,
    waitForSessionTurn: args.waitForSessionTurn
  })
}
