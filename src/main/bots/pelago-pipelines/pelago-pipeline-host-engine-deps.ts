// Engine dependency builder and event-bus turn adapter for PelagoPipelinesHost.
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import { resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import { isRuntimeEmergencyStopped } from '../../automations/emergency-stop/automation-emergency-stop-gate'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats } from '../bot-chat-session'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import type { PelagoPipelineEngine, PelagoPipelineEngineDeps } from './pelago-pipeline-engine'
import {
  applyHostPipelineSinks,
  evaluateHostPipelineGate
} from './pelago-pipeline-host-gate-sinks'
import { extractStructuredTurnResult } from './pelago-pipeline-host-wiring'
import { runPelagoRemoteAgentStep } from './pelago-pipeline-remote-driver'
import { callsOfStep, closeStepSession, openStepRecord, openStepSession } from './pelago-pipeline-tool-record'
import { rememberRunStop } from './pelago-pipeline-stop-results'
import { reportWorkflowRun } from './pelago-workflow-run-reporter'
import { executePipelineAgentStep } from './pelago-pipeline-step-driver'
import { resolvePipelineRunWorkspaceContext } from './pelago-pipeline-workspace-binding'
import { aggregateEvalCases } from './pelago-pipeline-eval-metrics'
import type { PelagoPipelinesRemote } from './pelago-pipelines-ops'

export function buildPelagoPipelineEngineDeps(args: {
  runtime: () => OrcaRuntimeService
  store: () => PelagoPipelinesRemote
  engine: () => PelagoPipelineEngine
  notifyChanged: () => void
  onApprovalTimeoutScheduled?: (timeoutAt: number) => void
}): PelagoPipelineEngineDeps {
  return {
    store: args.store,
    prepareRunWorkspace: (run, def, options) =>
      resolvePipelineRunWorkspaceContext(args.runtime(), run, def, options),
    executeAgentStep: async (ctx, node, stepExecId, evalRoot) => {
      const runtime = args.runtime()
      openStepRecord(stepExecId)
      return executePipelineAgentStep({
        runtime, run: ctx.run, node, stepExecId, evalRoot,
        departments: runtime.pelagoOrg.listDepartmentsCached(),
        workspace: ctx.workspace, signal: ctx.signal,
        onPromptRendered: async (renderedPrompt) => {
          await args.store().updateStepExecutionStatus(stepExecId, ['submitted', 'working'], { renderedPrompt }).catch(() => undefined)
        },
        preRegisterSession: (sessionId, botId, isIso) => {
          args.engine().registerStepSession(ctx.run.runId, sessionId, botId, isIso)
          openStepSession(sessionId, { stepExecId, runId: ctx.run.runId, nodeId: node.id, botId })
        },
        unregisterSession: (sessionId) => {
          args.engine().unregisterStepSession(sessionId)
          closeStepSession(sessionId)
        },
        onSessionBound: async (sessionId, botId, isIso) => {
          args.engine().registerStepSession(ctx.run.runId, sessionId, botId, isIso)
          openStepSession(sessionId, { stepExecId, runId: ctx.run.runId, nodeId: node.id, botId })
          await args.store().updateStepExecutionStatus(stepExecId, ['submitted', 'working'], { sessionId, botId })
        },
        waitForSessionTurn: (botId, sessionId, timeoutMs, signal) =>
          args.engine().waitForSessionTurn(ctx.run.runId, botId, sessionId, timeoutMs, signal)
      })
    },
    executeRemoteAgentStep: (ctx, node, stepExecId, prompt, renderedInput, sourcePath) =>
      runPelagoRemoteAgentStep({
        runtime: args.runtime(),
        run: ctx.run,
        node,
        stepExecId,
        prompt,
        renderedInput,
        sourcePath,
        workspace: ctx.workspace,
        signal: ctx.signal
      }),
    evaluateGate: (ctx, node, evalRoot) =>
      evaluateHostPipelineGate(args.runtime(), ctx, node, evalRoot),
    applySinks: (ctx, node, evalRoot, stepArtifactIds, stepVerification) =>
      applyHostPipelineSinks(args.runtime(), ctx, node, evalRoot, stepArtifactIds, stepVerification),
    emitEvent: (ev) => args.runtime().ztcEvents.engine.emit(ev),
    onRunSettled: (run) => {
      void args
        .runtime()
        .pelagoOrg?.supervisor?.closePipelineQuestions(
          run.runId,
          run.status === 'canceled' ? 'canceled' : 'closed',
          'pipeline_settled'
        )
        .catch(() => undefined)
      return args.runtime().ztcEvents.onPipelineRunSettled(run)
    },
    onRunEnded: (run) => reportWorkflowRun(args.runtime(), run),
    stopWorkOfSteps: async (run, reason) => {
      const steps = await args.store().listStepExecutions(run.runId)
      const chats = [...new Set(steps.flatMap((step) => step.sessionId ?? []))]
      const supervisor = args.runtime().pelagoOrg?.supervisor
      if (chats.length > 0 && supervisor?.stopWorkOfChats) {
        const keepsReminders = await isRuntimeEmergencyStopped(args.runtime())
        rememberRunStop(
          run.runId,
          await supervisor.stopWorkOfChats({ chats, title: run.pipelineName, reason, ...(keepsReminders ? { keepsReminders } : {}) })
        )
      }
    },
    callsOfStep,
    canBotInvokePrivilegedPipeline: async (botId, scope) => {
      const bot = args.runtime().bots.list().find((b) => b.id === botId)
      if (!bot || bot.paused) {
        return false
      }
      const policy = (await readZtcSharedDefaults().catch(() => null))?.governancePolicy ?? 'approval'
      if (policy === 'approval') {
        return false
      }
      const auth = effectiveBotAuthority(bot, policy)
      return (
        auth.manageEventRules &&
        !((scope?.hasShell || scope?.hasWriteFile || scope?.hasRemote) && auth.requiresOwnerApprovalForShellRules)
      )
    },
    createApprovalProposal: async ({ run, title, prompt, stepExecId }) => {
      const runtime = args.runtime()
      const proposal = await runtime.pelagoOrg.createProposal({
        actorBotId: run.initiatedByBotId ?? 'system',
        actorBotName: run.pipelineName,
        action: 'pipeline.gate_approval',
        targetId: run.runId,
        summary: `${title}: ${prompt.slice(0, 180)}`,
        payloadJson: JSON.stringify({
          runId: run.runId,
          pipelineId: run.pipelineId,
          expectedStepExecId: stepExecId ?? null,
          title,
          prompt
        })
      })
      return proposal.proposalId
    },
    settleApprovalProposal: async (proposalId, decision, note) => {
      const runtime = args.runtime()
      const saved = await runtime.pelagoOrg.decideProposal(proposalId, decision, note ?? null, {
        silent: true
      })
      if (saved) {
        runtime.pelagoOrg.notifyProposalDecided(saved)
      }
    },
    notifyEscalationBot: async ({ run, botTarget, loopTitle, feedback, maxIterations }) => {
      const runtime = args.runtime()
      const departments = runtime.pelagoOrg.listDepartmentsCached()
      const bot = resolveDynamicOrgBotTarget(
        runtime.bots.list(),
        botTarget,
        run.initiatedByBotId,
        departments
      )
      if (!bot || bot.paused) {
        return null
      }
      const prompt = [
        `[SOP Pipeline Escalation] "${run.pipelineName}" (run ${run.runId})`,
        `Loop "${loopTitle}" exhausted ${maxIterations} revision(s) and is paused awaiting review.`,
        `Latest gate/reviewer feedback: ${feedback.slice(0, 800)}`,
        'Please review the run trajectory and advise the owner on whether to accept or retry with guidance.'
      ].join('\n')
      const delivered = await runtimeBotChats(runtime).sendToChat(bot.id, prompt, 'connector')
      return `Escalated to ${bot.name} (${delivered.sessionId})`
    },
    onApprovalTimeoutScheduled: args.onApprovalTimeoutScheduled,
    isEmergencyStopped: () => isRuntimeEmergencyStopped(args.runtime()),
    notifyChanged: args.notifyChanged
  }
}

export function forwardBotTurnEventToPipelineEngine(
  engine: PelagoPipelineEngine,
  envelope: {
    type: string
    subject?: string
    payload: Record<string, unknown>
    result: Record<string, unknown>
  }
): void {
  if (envelope.type !== 'bot.turn.completed' && envelope.type !== 'bot.turn.failed') {
    return
  }
  const sessionId =
    typeof envelope.payload.sessionId === 'string'
      ? envelope.payload.sessionId
      : typeof envelope.subject === 'string'
        ? envelope.subject
        : null
  if (!sessionId) {
    return
  }
  const outcome = typeof envelope.result.outcome === 'string' ? envelope.result.outcome : ''
  const ok = envelope.type === 'bot.turn.completed' && (outcome === '' || outcome === 'success')
  const text =
    typeof envelope.payload.assistantText === 'string'
      ? envelope.payload.assistantText
      : typeof envelope.result.summary === 'string'
        ? envelope.result.summary
        : typeof envelope.result.outputPreview === 'string'
          ? envelope.result.outputPreview
          : ''
  const errMsg =
    typeof envelope.payload.error === 'string'
      ? envelope.payload.error
      : typeof envelope.result.error === 'string'
        ? envelope.result.error
        : !ok && outcome
          ? `Bot turn ended with outcome "${outcome}".`
          : undefined
  engine.onSessionTurnSettled({
    sessionId,
    ...(typeof envelope.payload.turnId === 'string' ? { turnId: envelope.payload.turnId } : {}),
    ok,
    text,
    structuredResult: extractStructuredTurnResult(envelope.result),
    error: errMsg
  })
}

/** Marks orphaned model-swap evaluation reports from a prior host run as failed. */
export async function recoverStalePipelineEvalReports(args: {
  store: PelagoPipelinesRemote
  hasActiveEval: (evalId: string) => boolean
  notify: () => void
  now: number
  reason: string
}): Promise<number> {
  const recent = await args.store.listEvalReports(undefined, 50)
  let recovered = 0
  for (const report of recent) {
    if (
      (report.status !== 'submitted' && report.status !== 'working') ||
      args.hasActiveEval(report.evalId)
    ) {
      continue
    }
    const updatedCases = report.cases.map((c) =>
      c.candidateStatus === 'submitted' || c.candidateStatus === 'working'
        ? { ...c, candidateStatus: 'failed' as const, errorMessage: c.errorMessage ?? args.reason }
        : c
    )
    await args.store.saveEvalReport({
      ...report,
      status: 'failed',
      cases: updatedCases,
      aggregate: aggregateEvalCases(updatedCases),
      updatedAt: args.now,
      settledAt: args.now
    })
    recovered += 1
  }
  if (recovered > 0) {
    args.notify()
  }
  return recovered
}
