// Engine dependency builder and event-bus turn adapter for PelagoPipelinesHost.
import { randomUUID } from 'node:crypto'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import { resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats } from '../bot-chat-session'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import type { PelagoPipelineEngine, PelagoPipelineEngineDeps } from './pelago-pipeline-engine'
import {
  getDryRunArtifact,
  getDryRunArtifactSummaries
} from './pelago-pipeline-dryrun-artifacts'
import { evaluatePipelineGate } from './pelago-pipeline-gates'
import {
  appendPipelineScopedMemory,
  extractStructuredTurnResult,
  resolvePipelineShellCwdRoots
} from './pelago-pipeline-host-wiring'
import { runPelagoRemoteAgentStep } from './pelago-pipeline-remote-driver'
import { writePipelineSinkFile } from './pelago-pipeline-file-sink'
import { isUntrustedEventPipelineRun } from './pelago-pipeline-signals'
import { applyPipelineStepSinks } from './pelago-pipeline-sinks'
import { executePipelineAgentStep } from './pelago-pipeline-step-driver'
import { resolvePipelineRunWorkspaceContext } from './pelago-pipeline-workspace-binding'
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
      return executePipelineAgentStep({
        runtime, run: ctx.run, node, stepExecId, evalRoot,
        departments: runtime.pelagoOrg.listDepartmentsCached(),
        workspace: ctx.workspace, signal: ctx.signal,
        onPromptRendered: async (renderedPrompt) => {
          await args.store().updateStepExecutionStatus(stepExecId, ['submitted', 'working'], { renderedPrompt }).catch(() => undefined)
        },
        preRegisterSession: (sessionId, botId, isIso) => args.engine().registerStepSession(ctx.run.runId, sessionId, botId, isIso),
        unregisterSession: (sessionId) => args.engine().unregisterStepSession(sessionId),
        onSessionBound: async (sessionId, botId, isIso) => {
          args.engine().registerStepSession(ctx.run.runId, sessionId, botId, isIso)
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
    evaluateGate: async (ctx, node, evalRoot) => {
      const runtime = args.runtime()
      const dryRunSkipShell = ctx.run.dryRunSinks && ctx.skipShellGates
      const isUntrustedEvent = isUntrustedEventPipelineRun(ctx.run)
      if (node.gate.kind === 'shell' && (!ctx.run.actsForOwner || isUntrustedEvent) && !dryRunSkipShell) {
        return {
          gateKind: 'shell',
          passed: false,
          reason: 'Shell gates require trusted owner provenance and cannot run during external or untrusted event triggers.',
          evaluatedAt: Date.now()
        }
      }
      const allowInputOverride =
        ctx.run.triggerKind === 'owner' &&
        ctx.run.provenance === 'owner' &&
        ctx.run.actsForOwner &&
        ctx.run.initiatedByBotId === null &&
        !isUntrustedEvent
      const effectiveWorktreeId = ctx.workspace?.effectiveWorktreeId ?? ctx.run.worktreeId
      const snapshotRootOverride = ctx.workspace?.isFolderSnapshot ? ctx.workspace.path : undefined
      const cwdRoots =
        node.gate.kind === 'shell'
          ? await resolvePipelineShellCwdRoots(
              runtime,
              effectiveWorktreeId,
              isUntrustedEvent ? 'event' : ctx.run.triggerKind,
              snapshotRootOverride
            )
          : undefined
      return evaluatePipelineGate(
        {
          getArtifact: async (id) =>
            (ctx.run.dryRunSinks ? getDryRunArtifact(ctx.run.runId, id) : null) ??
            runtime.pelagoArtifacts.get(id, true),
          getManyArtifactSummaries: async (ids) => {
            if (!ctx.run.dryRunSinks) {
              return runtime.pelagoArtifacts.getManySummaries(ids)
            }
            const inMem = getDryRunArtifactSummaries(ctx.run.runId, ids)
            const hitIds = new Set(inMem.map((a) => a.artifactId))
            const missing = ids.filter((id) => !hitIds.has(id))
            const fromDb =
              missing.length > 0 ? await runtime.pelagoArtifacts.getManySummaries(missing) : []
            return [...inMem, ...fromDb]
          },
          checkSourceFreshness: (art) => runtime.pelagoArtifacts.checkSourceFreshness(art)
        },
        {
          gate: node.gate,
          evalRoot,
          prevStepArtifactIds: ctx.lastArtifactIds,
          runArtifactIds: ctx.run.artifactIds,
          runId: ctx.run.runId,
          fallbackCwd: cwdRoots?.fallbackCwd,
          allowedRoots: cwdRoots?.allowedRoots,
          dryRunSkipShell,
          allowInputOverride,
          snapshotSourcePath: ctx.workspace?.isFolderSnapshot ? ctx.workspace.sourcePath : null
        }
      )
    },
    applySinks: async (ctx, node, evalRoot, stepArtifactIds, stepVerification) => {
      const runtime = args.runtime()
      const departments = runtime.pelagoOrg.listDepartmentsCached()
      return applyPipelineStepSinks(
        {
          botCards: runtime.botCards,
          resolveBotId: (selector) =>
            resolveDynamicOrgBotTarget(
              runtime.bots.list(),
              selector,
              ctx.run.initiatedByBotId,
              departments
            )?.id ?? null,
          appendSharedMemory: (mem) => appendPipelineScopedMemory(runtime, ctx.run, mem),
          notifyIm: async (im) => {
            if (!ctx.run.actsForOwner) {
              throw new Error('Only owner-authorized pipeline runs can push IM notifications.')
            }
            const now = Date.now()
            return runtime.imBridge.notifyOwnerIm({
              channels: im.channels,
              title: im.title,
              message: im.message,
              severity: im.severity,
              event: {
                eventId: `pipe_im_${ctx.run.runId}_${randomUUID().slice(0, 8)}`,
                type: 'pipeline.step.completed',
                source: `pipeline:${ctx.run.pipelineId}`,
                occurredAt: now,
                correlationId: ctx.run.correlationId,
                rootKey: ctx.run.runId,
                depth: ctx.run.pipelineDepth,
                subject: ctx.run.runId,
                payload: { runId: ctx.run.runId, pipelineId: ctx.run.pipelineId },
                result: { ok: true }
              }
            })
          },
          writeFile: (fileSink) =>
            writePipelineSinkFile({
              runtime,
              worktreeId: ctx.workspace?.effectiveWorktreeId ?? ctx.run.worktreeId,
              workspaceRootOverride: ctx.workspace?.isFolderSnapshot
                ? ctx.workspace.path
                : undefined,
              actsForOwner: ctx.run.actsForOwner,
              relativePath: fileSink.relativePath,
              content: fileSink.content,
              mode: fileSink.mode
            })
        },
        {
          sinks: node.sinks ?? [],
          evalRoot,
          pipelineName: ctx.definition.name,
          stepArtifactIds,
          stepVerification,
          dryRunSinks: ctx.run.dryRunSinks,
          actsForOwner: ctx.run.actsForOwner,
          initiatedByBotId: ctx.run.initiatedByBotId
        }
      )
    },
    emitEvent: (ev) => args.runtime().ztcEvents.engine.emit(ev),
    onRunSettled: (run) => args.runtime().ztcEvents.onPipelineRunSettled(run),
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
    ok,
    text,
    structuredResult: extractStructuredTurnResult(envelope.result),
    error: errMsg
  })
}
