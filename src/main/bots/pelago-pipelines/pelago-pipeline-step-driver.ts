// Dual-track Agent Step Driver (`direct_http` / `delegation` / `headless` + native `extract_grounded`) for SOP Pipelines.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { clampTier } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoRoutableTier,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import {
  PELAGO_PIPELINE_DEFAULT_STEP_TIMEOUT_MS,
  type PelagoPipelineAgentStepNode,
  type PelagoPipelineResolvedExecutionMode,
  type PelagoPipelineRun,
  type PelagoPipelineStepUsage
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { evaluateLayeredBotBudgetStatus } from '../pelago-model-routing/pelago-layered-budget'
import { loadEffectiveModelPolicyForBot } from '../pelago-model-routing/pelago-model-router-runtime'
import { executeDelegationPipelineStep } from './pelago-pipeline-delegation-step'
import { tryExecuteDirectHttpPipelineStep } from './pelago-pipeline-direct-step'
import { tryExecuteGroundedExtractStep } from './pelago-pipeline-extract-step'
import { isUntrustedEventPipelineRun } from './pelago-pipeline-signals'
import { resolvePipelineStepTierAndTaskKind } from './pelago-pipeline-step-escalation'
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

function shouldPreferDelegation(node: PelagoPipelineAgentStepNode): boolean {
  if (node.executionMode === 'delegation' || node.executionMode === 'headless') {
    return true
  }
  if (node.executionMode === 'direct_http') {
    return false
  }
  return node.specialty === 'coding' || node.specialty === 'debugging'
}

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
  const policyCeiling = hasInteractiveOwnerAuthority
    ? policy.effective.maxTier
    : clampTier(policy.effective.externalMaxTier, policy.effective.maxTier)
  const override = resolveModelOverrideForStep(run.modelOverrides, node.id, bot.id)
  const requestedTier = override ? override.tier : node.tier
  const effectiveModelSpec = override ? override.modelSpec : node.modelSpec
  const { taskKind, effectiveTier, tierSource, escalatedFromTier: loopEscalatedFrom } =
    resolvePipelineStepTierAndTaskKind({
      node,
      workspace: args.workspace,
      evalRoot,
      policy: policy.effective,
      policyCeiling,
      requestedTier,
      effectiveModelSpec,
      budgetHardLocked: layeredBudget.hardLocked
    })
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const timeoutMs = node.timeoutMs ?? PELAGO_PIPELINE_DEFAULT_STEP_TIMEOUT_MS
  const prompt = renderPipelineStepPrompt(node.promptTemplate, evalRoot)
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
    effectiveTier,
    effectiveModelSpec,
    vaultSecrets,
    workspace: args.workspace,
    signal
  })
  if (extracted) {
    return { ...extracted, renderedPrompt: scrubbedRenderedPrompt }
  }

  if (!shouldPreferDelegation(node)) {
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
      routingMode: policy.effective.routingMode,
      escalateOnFailure: policy.effective.escalateOnFailure,
      escalatedFromTier: loopEscalatedFrom,
      effectiveTier,
      tierSource,
      effectiveModelSpec,
      timeoutMs,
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
    routingMode: policy.effective.routingMode,
    escalatedFromTier: loopEscalatedFrom,
    effectiveTier,
    tierSource,
    effectiveModelSpec,
    hasInteractiveOwnerAuthority,
    isUntrustedEventRun,
    timeoutMs,
    vaultSecrets,
    workspace: args.workspace,
    signal,
    preRegisterSession: args.preRegisterSession,
    unregisterSession: args.unregisterSession,
    onSessionBound: args.onSessionBound,
    waitForSessionTurn: args.waitForSessionTurn
  })
}
