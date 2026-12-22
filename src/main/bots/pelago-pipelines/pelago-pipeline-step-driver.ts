// Dual-track Agent Step Driver (`direct_http` / `delegation` / `headless` + native `extract_grounded`) for SOP Pipelines.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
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
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { stopChat } from '../../external-conversations/external-conversation-chat'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { startBotSession } from '../bot-chat-session'
import { requireStructuredHost } from '../bot-structured-host'
import { evaluateLayeredBotBudgetStatus } from '../pelago-model-routing/pelago-layered-budget'
import { getHostModelLedgerStore } from '../pelago-model-routing/pelago-model-ledger-store'
import { loadEffectiveModelPolicyForBot } from '../pelago-model-routing/pelago-model-router-runtime'
import { tryExecuteDirectHttpPipelineStep } from './pelago-pipeline-direct-step'
import { tryExecuteGroundedExtractStep } from './pelago-pipeline-extract-step'
import { aggregateVerificationSummaries } from './pelago-pipeline-gates'
import {
  preRegisterSessionTurnRouting,
  resolveDelegationSessionRoute,
  syncLiveSessionTurnRouting
} from './pelago-pipeline-session-routing'
import { isUntrustedEventPipelineRun } from './pelago-pipeline-signals'
import {
  collectPipelineStepCodeDelivery,
  type PelagoPipelineWorkspaceContext
} from './pelago-pipeline-workspace-binding'
import { resolvePipelineStepTierAndTaskKind } from './pelago-pipeline-step-escalation'
import {
  parseJsonOrTextOutput,
  renderPipelineStepPrompt,
  resolveModelOverrideForStep,
  scrubStructuredValue
} from './pelago-pipeline-step-prompt'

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
  const layeredBudget = evaluateLayeredBotBudgetStatus({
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
  const { taskKind, effectiveTier, escalatedFromTier: loopEscalatedFrom } =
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
      effectiveModelSpec,
      timeoutMs,
      vaultSecrets,
      signal,
      parseOutput: parseJsonOrTextOutput
    })
    if (direct) {
      return { ...direct, renderedPrompt: scrubbedRenderedPrompt }
    }
  }

  if (run.dryRunSinks) {
    throw new Error(
      `Dry-run eval sandbox cannot launch tool-capable session for step "${node.title}". Use direct_http or verified_artifact mode for replayable steps.`
    )
  }
  if (!run.actsForOwner) {
    throw new Error(
      `External pipeline run cannot launch tool-capable bot session for step "${node.title}". Configure direct_http mode for external/A2A pipelines.`
    )
  }
  if (isUntrustedEventRun) {
    throw new Error(
      `Event-triggered pipeline run from an untrusted source cannot launch a tool-capable owner bot session for step "${node.title}". Configure direct_http or verified_artifact mode instead.`
    )
  }

  // Tool-capable background bot session: strictly requires interactive owner provenance.
  const stepStartedAtMs = Date.now()
  const sessionRoute = await resolveDelegationSessionRoute({
    runtime,
    bot,
    node,
    policyCeiling,
    taskKind,
    routingMode: policy.effective.routingMode,
    escalatedFromTier: loopEscalatedFrom,
    effectiveTier,
    effectiveModelSpec,
    hasInteractiveOwnerAuthority
  })
  preRegisterSessionTurnRouting(sessionRoute)
  const actsFor = hasInteractiveOwnerAuthority
    ? { actsFor: [...OWNER_ACTS_FOR] }
    : { actsFor: [{ kind: 'unknown' as const }] }
  const workspaceOverride =
    hasInteractiveOwnerAuthority && args.workspace
      ? { worktreeSelector: args.workspace.workspaceSelector, personaBotId: bot.id }
      : undefined
  const isIsolatedWorktree = Boolean(
    workspaceOverride && args.workspace?.isGitWorktree && args.workspace.isIsolatedBranch
  )
  // Pre-mint, pre-register & persist boundSessionId BEFORE startBotSession so Turn 1 sees active step & worker policy!
  const boundSessionId = sessionRoute.sessionId ?? randomUUID()
  args.preRegisterSession?.(boundSessionId, bot.id, isIsolatedWorktree)
  let sessionId = boundSessionId
  let onAbort: (() => void) | null = null
  try {
    await args.onSessionBound(boundSessionId, bot.id, isIsolatedWorktree)
    sessionId = await startBotSession(runtime, sessionRoute.bot, {
      sessionId: boundSessionId,
      background: true,
      actsFor,
      ...(workspaceOverride ? { workspaceOverride } : {}),
      ...(sessionRoute.modelFabric !== undefined ? { modelFabric: sessionRoute.modelFabric } : {}),
      message: {
        text: prompt,
        clientMessageId: `pelago-pipe-${stepExecId}-${randomUUID().slice(0, 8)}`,
        run: { memorySource: `SOP Pipeline "${run.pipelineName}"` }
      }
    })
    if (sessionId !== boundSessionId) {
      await args.onSessionBound(sessionId, bot.id, isIsolatedWorktree)
    }
    await syncLiveSessionTurnRouting(runtime, sessionId, sessionRoute)

    onAbort = () => {
      void requireStructuredHost(runtime)
        .then((host) => stopChat(host, { sessionId }))
        .catch(() => undefined)
    }
    if (signal.aborted) {
      onAbort()
      throw new Error(
        signal.reason instanceof Error ? signal.reason.message : 'Pipeline step aborted.'
      )
    }
    signal.addEventListener('abort', onAbort, { once: true })
    const settled = await args.waitForSessionTurn(bot.id, sessionId, timeoutMs, signal)
    if (!settled.ok) {
      if (settled.error && /timed out/i.test(settled.error)) {
        onAbort()
      }
      throw new Error(settled.error || `Bot "${bot.name}" step failed.`)
    }
    const cleanText = scrubDirectToolText(settled.text, vaultSecrets)
    const scrubbedStructured =
      settled.structuredResult && !hasForbiddenJsonKey(settled.structuredResult)
        ? scrubStructuredValue(settled.structuredResult, vaultSecrets)
        : null
    const baseOutput =
      scrubbedStructured &&
      typeof scrubbedStructured === 'object' &&
      !Array.isArray(scrubbedStructured)
        ? { ...scrubbedStructured, summary: cleanText.slice(0, 2_000) }
        : parseJsonOrTextOutput(cleanText)
    const codeDelivery = workspaceOverride
      ? await collectPipelineStepCodeDelivery({ workspace: args.workspace, sessionId, vaultSecrets }).catch(() => null)
      : null
    const output = codeDelivery ? { ...baseOutput, codeDelivery } : baseOutput
    const sessionArtifacts = await runtime.pelagoArtifacts.list({ sessionId, limit: 20 }).catch(() => [])
    let sessionCostUsd = 0
    try {
      sessionCostUsd = getHostModelLedgerStore().readSessionSpendUsd(sessionId, Math.max(0, stepStartedAtMs - 1_000))
    } catch {
      sessionCostUsd = 0
    }
    return {
      executionMode: node.executionMode === 'headless' ? 'headless' : 'delegation',
      botId: bot.id, modelUsed: sessionRoute.modelUsed, sessionId, delegationId: null,
      ...(sessionRoute.routingMeta
        ? {
            routing: {
              tier: sessionRoute.routingMeta.tier,
              ...(sessionRoute.routingMeta.taskKind ? { taskKind: sessionRoute.routingMeta.taskKind } : {}),
              routingSource: sessionRoute.routingMeta.routingSource,
              ...(sessionRoute.routingMeta.escalatedFromTier
                ? { escalatedFromTier: sessionRoute.routingMeta.escalatedFromTier }
                : {})
            }
          }
        : {}),
      renderedPrompt: scrubbedRenderedPrompt, output,
      artifactIds: sessionArtifacts.map((a) => a.artifactId),
      verification: aggregateVerificationSummaries(sessionArtifacts.map((a) => a.verification)),
      costUsd: sessionCostUsd
    }
  } finally {
    if (onAbort) {
      signal.removeEventListener('abort', onAbort)
    }
    args.unregisterSession?.(boundSessionId)
    if (sessionId !== boundSessionId) {
      args.unregisterSession?.(sessionId)
    }
  }
}
