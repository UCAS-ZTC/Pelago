// Tool-capable background bot session step execution for SOP Pipelines.
import {
  buildEmptyAnswerErrorText,
  hasVisibleAnswerText,
  humanizeEmptyAnswerError
} from '../../../shared/agent-session/lifecycle/empty-answer-guard'
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type {
  PelagoRoutableTier,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { pipelineStepTimedOutText } from '../../../shared/ztc-bots/pelago-pipeline-step-mode'
import { pipelineStepSource } from '../../../shared/ztc-bots/pelago-work-notice'
import { CLAIMS_MARK_KEY } from '../../../shared/ztc-bots/pelago-claims-mark'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { stopChat } from '../../external-conversations/external-conversation-chat'
import { clearPipelineQuestionsForSession } from '../pelago-org/pelago-delegation-question-session-state'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { startBotSession } from '../bot-chat-session'
import { requireStructuredHost } from '../bot-structured-host'
import { settleStepClaims } from '../pelago-claims/claims-step'
import { getHostModelLedgerRemote } from '../pelago-model-routing/pelago-model-ledger-store'
import { nextModelOfSession } from '../pelago-model-routing/pelago-quota-failover-state'
import { outputOfChatAnswer } from './pelago-pipeline-chat-answer'
import { aggregateVerificationSummaries } from './pelago-pipeline-gates'
import { recordToolCallsFromChat } from './pelago-pipeline-journal-tool-uses'
import {
  preRegisterSessionTurnRouting,
  resolveDelegationSessionRoute,
  syncLiveSessionTurnRouting
} from './pelago-pipeline-session-routing'
import { PIPELINE_SESSION_TIMED_OUT_RE } from './pelago-pipeline-session-waiters'
import { buildFailedPipelineStepError } from './pelago-pipeline-step-failure'
import type { StepDriverOutcome, StepSessionWaiter } from './pelago-pipeline-step-driver'
import { askInsteadOfGuessingNote, scrubStructuredValue } from './pelago-pipeline-step-prompt'
import {
  collectPipelineStepCodeDelivery,
  type PelagoPipelineWorkspaceContext
} from './pelago-pipeline-workspace-binding'

export async function executeDelegationPipelineStep(args: {
  runtime: OrcaRuntimeService
  run: PelagoPipelineRun
  node: PelagoPipelineAgentStepNode
  bot: Bot
  stepExecId: string
  prompt: string
  scrubbedRenderedPrompt: string
  policyCeiling: PelagoRoutableTier
  taskKind?: PelagoTaskKind
  explicitTier?: PelagoRoutableTier
  effectiveModelSpec?: string
  hasInteractiveOwnerAuthority: boolean
  isUntrustedEventRun: boolean
  timeoutMs: number
  vaultSecrets: readonly string[]
  workspace?: PelagoPipelineWorkspaceContext | null
  signal: AbortSignal
  preRegisterSession?: (sessionId: string, botId: string, isIsolatedWorktree: boolean) => void
  unregisterSession?: (sessionId: string) => void
  onSessionBound: (
    sessionId: string,
    botId: string,
    isIsolatedWorktree?: boolean
  ) => Promise<void>
  waitForSessionTurn: StepSessionWaiter
}): Promise<StepDriverOutcome> {
  const {
    runtime,
    run,
    node,
    bot,
    stepExecId,
    prompt,
    scrubbedRenderedPrompt,
    hasInteractiveOwnerAuthority,
    isUntrustedEventRun,
    timeoutMs,
    vaultSecrets,
    signal
  } = args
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

  const stepStartedAtMs = Date.now()
  const sessionRoute = await resolveDelegationSessionRoute({
    runtime,
    bot,
    node,
    policyCeiling: args.policyCeiling,
    taskKind: args.taskKind,
    explicitTier: args.explicitTier,
    effectiveModelSpec: args.effectiveModelSpec,
    hasInteractiveOwnerAuthority
  })
  preRegisterSessionTurnRouting(sessionRoute)
  const actsFor = hasInteractiveOwnerAuthority
    ? { actsFor: [...OWNER_ACTS_FOR] }
    : { actsFor: [{ kind: 'unknown' as const }] }
  const workspaceOverride =
    hasInteractiveOwnerAuthority && args.workspace
      ? {
          worktreeSelector: args.workspace.workspaceSelector,
          personaBotId: bot.id,
          ...(args.workspace.isFolderSnapshot ? { hostLaunchDirectory: args.workspace.path } : {})
        }
      : undefined
  const isIsolatedWorktree = Boolean(
    workspaceOverride &&
      args.workspace?.isIsolatedBranch &&
      (args.workspace.isGitWorktree || args.workspace.isFolderSnapshot)
  )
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
        text: `${prompt}\n\n${askInsteadOfGuessingNote(sessionRoute.bot.agent)}`,
        clientMessageId: `pelago-pipe-${stepExecId}-${randomUUID().slice(0, 8)}`,
        run: { memorySource: pipelineStepSource(run.pipelineName) }
      }
    })
    if (sessionId !== boundSessionId) {
      await args.onSessionBound(sessionId, bot.id, isIsolatedWorktree)
    }
    await syncLiveSessionTurnRouting(runtime, sessionId, sessionRoute)

    onAbort = () => {
      clearPipelineQuestionsForSession(sessionId)
      void runtime.pelagoOrg?.supervisor
        ?.closePipelineStepQuestions(run.runId, stepExecId, 'canceled', 'pipeline_step_aborted')
        .catch(() => undefined)
      runtime.pelagoPrCi?.untrackForSession(sessionId)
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
    let settled = await args.waitForSessionTurn(bot.id, sessionId, timeoutMs, signal)
    if (!settled.ok) {
      if (settled.error && PIPELINE_SESSION_TIMED_OUT_RE.test(settled.error)) {
        onAbort()
        throw new Error(pipelineStepTimedOutText(node.title, timeoutMs))
      }
      throw await buildFailedPipelineStepError({
        runtime,
        workspace: args.workspace,
        hasWorkspaceOverride: Boolean(workspaceOverride),
        sessionId,
        vaultSecrets,
        rawError: settled.error || `Bot "${bot.name}" step failed.`
      })
    }
    const claims = await settleStepClaims({
      runtime, bot: sessionRoute.bot, sessionId, order: node.promptTemplate, source: pipelineStepSource(run.pipelineName),
      since: stepStartedAtMs, timeoutMs, folder: workspaceOverride && args.workspace?.path, settled, signal, clean: (text) => scrubDirectToolText(text, vaultSecrets),
      expectTurn: () => args.preRegisterSession?.(sessionId, bot.id, isIsolatedWorktree),
      nextTurn: (leftMs) => args.waitForSessionTurn(bot.id, sessionId, leftMs, signal),
      stop: onAbort
    })
    settled = claims.settled
    const cleanText = scrubDirectToolText(settled.text, vaultSecrets)
    const baseOutput = outputOfChatAnswer(
      cleanText,
      settled.structuredResult && !hasForbiddenJsonKey(settled.structuredResult)
        ? scrubStructuredValue(settled.structuredResult, vaultSecrets)
        : null,
      node.outputMode
    )
    const rawCodeDelivery = workspaceOverride
      ? await collectPipelineStepCodeDelivery({
          workspace: args.workspace,
          sessionId,
          vaultSecrets
        }).catch(() => null)
      : null
    let codeDelivery = rawCodeDelivery
    if (runtime.pelagoPrCi && (rawCodeDelivery || cleanText)) {
      const tracked = await runtime.pelagoPrCi
        .trackDeliveryPullRequests({
          text: cleanText,
          deliveries: rawCodeDelivery ? [rawCodeDelivery] : [],
          fallbackRepoPath: args.workspace?.isGitWorktree ? args.workspace.path : undefined,
          botId: bot.id,
          sessionId
        })
        .catch(() => null)
      if (rawCodeDelivery && tracked?.deliveries[0]?.pullRequest) {
        codeDelivery = { ...rawCodeDelivery, pullRequest: tracked.deliveries[0].pullRequest }
      }
    }
    const output = {
      ...baseOutput,
      ...(codeDelivery ? { codeDelivery } : {}),
      ...(claims.mark ? { [CLAIMS_MARK_KEY]: claims.mark } : {})
    }
    const sessionArtifacts = await runtime.pelagoArtifacts
      .list({ sessionId, limit: 20 })
      .catch(() => [])
    if (
      !hasVisibleAnswerText(cleanText) &&
      !settled.structuredResult &&
      !codeDelivery &&
      sessionArtifacts.length === 0
    ) {
      throw new Error(humanizeEmptyAnswerError(buildEmptyAnswerErrorText(false)))
    }
    let sessionCostUsd = 0
    try {
      sessionCostUsd = await getHostModelLedgerRemote().readSessionSpendUsd(
        sessionId,
        Math.max(0, stepStartedAtMs - 1_000)
      )
    } catch {
      sessionCostUsd = 0
    }
    // The program's own default has no name before it ran; the usage record knows what it was.
    const modelUsed =
      nextModelOfSession(sessionId) ?? sessionRoute.modelUsed ??
      (await getHostModelLedgerRemote()
        .readSessionUsage(sessionId, stepStartedAtMs - 1_000, Date.now())
        .then((usage) => (usage?.model ? `${sessionRoute.bot.agent} (${usage.model})` : null))
        .catch(() => null)) ??
      sessionRoute.bot.agent
    return {
      executionMode: node.executionMode === 'headless' ? 'headless' : 'delegation',
      botId: bot.id,
      modelUsed,
      modelSource: sessionRoute.modelSource,
      sessionId,
      delegationId: null,
      ...(sessionRoute.routingMeta
        ? {
            routing: {
              tier: sessionRoute.routingMeta.tier,
              ...(sessionRoute.routingMeta.taskKind
                ? { taskKind: sessionRoute.routingMeta.taskKind }
                : {}),
              routingSource: sessionRoute.routingMeta.routingSource
            }
          }
        : {}),
      renderedPrompt: scrubbedRenderedPrompt,
      output,
      artifactIds: sessionArtifacts.map((a) => a.artifactId),
      verification: aggregateVerificationSummaries(sessionArtifacts.map((a) => a.verification)),
      costUsd: sessionCostUsd
    }
  } finally {
    if (onAbort) {
      signal.removeEventListener('abort', onAbort)
    }
    await recordToolCallsFromChat({
      runtime,
      agent: sessionRoute.bot.agent,
      sessionId,
      stepExecId,
      vaultSecrets
    })
    clearPipelineQuestionsForSession(boundSessionId)
    if (sessionId !== boundSessionId) {
      clearPipelineQuestionsForSession(sessionId)
    }
    args.unregisterSession?.(boundSessionId)
    if (sessionId !== boundSessionId) {
      args.unregisterSession?.(sessionId)
    }
  }
}
