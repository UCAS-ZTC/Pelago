// Engine dependency builder and event-bus turn adapter for PelagoPipelinesHost.
import { randomUUID } from 'node:crypto'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import { resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import type { PelagoPipelineEngine, PelagoPipelineEngineDeps } from './pelago-pipeline-engine'
import { evaluatePipelineGate } from './pelago-pipeline-gates'
import {
  appendPipelineScopedMemory,
  extractStructuredTurnResult,
  resolvePipelineShellCwdRoots
} from './pelago-pipeline-host-wiring'
import { runPelagoRemoteAgentStep } from './pelago-pipeline-remote-driver'
import { writePipelineSinkFile } from './pelago-pipeline-file-sink'
import { applyPipelineStepSinks } from './pelago-pipeline-sinks'
import { executePipelineAgentStep } from './pelago-pipeline-step-driver'
import type { PelagoPipelinesRemote } from './pelago-pipelines-ops'

export function buildPelagoPipelineEngineDeps(args: {
  runtime: () => OrcaRuntimeService
  store: () => PelagoPipelinesRemote
  engine: () => PelagoPipelineEngine
  notifyChanged: () => void
}): PelagoPipelineEngineDeps {
  return {
    store: args.store,
    executeAgentStep: async (ctx, node, stepExecId, evalRoot) => {
      const runtime = args.runtime()
      const departments = runtime.pelagoOrg.listDepartmentsCached()
      return executePipelineAgentStep({
        runtime,
        run: ctx.run,
        node,
        stepExecId,
        evalRoot,
        departments,
        signal: ctx.signal,
        onSessionBound: async (sessionId, botId) => {
          args.engine().registerStepSession(ctx.run.runId, sessionId)
          await args.store().updateStepExecutionStatus(stepExecId, ['submitted', 'working'], {
            sessionId,
            botId
          })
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
        signal: ctx.signal
      }),
    evaluateGate: async (ctx, node, evalRoot) => {
      const runtime = args.runtime()
      const dryRunSkipShell = ctx.run.dryRunSinks && ctx.skipShellGates
      if (node.gate.kind === 'shell' && !ctx.run.actsForOwner && !dryRunSkipShell) {
        return {
          gateKind: 'shell',
          passed: false,
          reason: 'Shell gates require owner provenance and cannot run during external triggers.',
          evaluatedAt: Date.now()
        }
      }
      const cwdRoots =
        node.gate.kind === 'shell'
          ? await resolvePipelineShellCwdRoots(runtime, ctx.run.worktreeId)
          : undefined
      return evaluatePipelineGate(
        {
          getArtifact: (id) => runtime.pelagoArtifacts.get(id, true),
          getManyArtifactSummaries: (ids) => runtime.pelagoArtifacts.getManySummaries(ids),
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
          dryRunSkipShell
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
              worktreeId: ctx.run.worktreeId,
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
    canBotInvokePrivilegedPipeline: async (botId) => {
      const runtime = args.runtime()
      const bot = runtime.bots.list().find((b) => b.id === botId)
      if (!bot) {
        return false
      }
      const defaults = await readZtcSharedDefaults().catch(() => null)
      return effectiveBotAuthority(bot, defaults?.governancePolicy ?? 'balanced').manageEventRules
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
      await runtime.pelagoOrg.decideProposal(proposalId, decision, note ?? null, { silent: true })
    },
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
