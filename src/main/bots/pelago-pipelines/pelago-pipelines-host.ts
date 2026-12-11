// Runtime host wrapper for Pelago SOP Pipelines: zero-idle DB worker guard, event wiring, and cross-step artifact auth.
import { randomUUID } from 'node:crypto'
import { access } from 'node:fs/promises'
import { resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineEvalReport,
  PelagoPipelineRun,
  PelagoPipelineStepExecution,
  PelagoPipelineTrajectoryEvent
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { PelagoPipelineEvalRunner } from './pelago-pipeline-eval-runner'
import { evaluatePipelineGate } from './pelago-pipeline-gates'
import {
  appendPipelineScopedMemory,
  extractStructuredTurnResult,
  resolvePipelineShellCwdRoots
} from './pelago-pipeline-host-wiring'
import { applyPipelineStepSinks } from './pelago-pipeline-sinks'
import { executePipelineAgentStep } from './pelago-pipeline-step-driver'
import { pelagoPipelinesStoreFile, type PelagoPipelinesRemote } from './pelago-pipelines-ops'
import type { PelagoPipelineRunsListFilter } from './pelago-pipelines-schema'

export class PelagoPipelinesHost {
  private readonly stores = new Map<string, PelagoPipelinesRemote>()
  private disposed = false
  private unsubscribeEvents: (() => void) | null = null
  readonly engine: PelagoPipelineEngine
  readonly evalRunner: PelagoPipelineEvalRunner

  constructor(
    private readonly deps: {
      db: Pick<BotsDbWorkerClient, 'pipelines'>
      runtime: () => OrcaRuntimeService
      notify: () => void
    }
  ) {
    this.engine = new PelagoPipelineEngine({
      store: () => this.store(),
      executeAgentStep: async (ctx, node, stepExecId, evalRoot) => {
        const runtime = deps.runtime()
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
            this.engine.registerStepSession(ctx.run.runId, sessionId)
            await this.store().updateStepExecutionStatus(stepExecId, ['submitted', 'working'], {
              sessionId,
              botId
            })
          },
          waitForSessionTurn: (botId, sessionId, timeoutMs, signal) =>
            this.engine.waitForSessionTurn(ctx.run.runId, botId, sessionId, timeoutMs, signal)
        })
      },
      evaluateGate: async (ctx, node, evalRoot) => {
        const runtime = deps.runtime()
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
            dryRunSkipShell: ctx.run.dryRunSinks && ctx.skipShellGates
          }
        )
      },
      applySinks: async (ctx, node, evalRoot, stepArtifactIds, stepVerification) => {
        const runtime = deps.runtime()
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
            }
          },
          {
            sinks: node.sinks ?? [],
            evalRoot,
            pipelineName: ctx.definition.name,
            stepArtifactIds,
            stepVerification,
            dryRunSinks: ctx.run.dryRunSinks
          }
        )
      },
      emitEvent: (ev) => deps.runtime().ztcEvents.engine.emit(ev),
      createApprovalProposal: async ({ run, title, prompt, stepExecId }) => {
        const runtime = deps.runtime()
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
        const runtime = deps.runtime()
        await runtime.pelagoOrg.decideProposal(proposalId, decision, note ?? null, { silent: true })
      },
      notifyChanged: deps.notify
    })

    this.evalRunner = new PelagoPipelineEvalRunner({
      store: () => this.store(),
      engine: this.engine,
      notifyChanged: deps.notify
    })
  }

  store(): PelagoPipelinesRemote {
    const path = pelagoPipelinesStoreFile(getProfileUserDataPath())
    let s = this.stores.get(path)
    if (!s) {
      s = this.deps.db.pipelines(path)
      this.stores.set(path, s)
    }
    return s
  }

  private async hasActiveStore(): Promise<boolean> {
    if (this.disposed) {
      return false
    }
    const path = pelagoPipelinesStoreFile(getProfileUserDataPath())
    if (this.stores.has(path)) {
      return true
    }
    try {
      await access(path)
      return true
    } catch {
      return false
    }
  }

  /** Subscribes to event bus for zero-polling step settlement and recovers interrupted runs lazily. */
  async start(): Promise<void> {
    if (this.disposed) {
      return
    }
    const runtime = this.deps.runtime()
    if (!this.unsubscribeEvents) {
      this.unsubscribeEvents = runtime.ztcEvents.engine.onEventEmitted((envelope) => {
        if (envelope.type === 'bot.turn.completed' || envelope.type === 'bot.turn.failed') {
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
          const ok =
            envelope.type === 'bot.turn.completed' && (outcome === '' || outcome === 'success')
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
          this.engine.onSessionTurnSettled({
            sessionId,
            ok,
            text,
            structuredResult: extractStructuredTurnResult(envelope.result),
            error: errMsg
          })
        }
      })
    }
    if (await this.hasActiveStore()) {
      await this.engine.recoverInterruptedRuns().catch(() => 0)
    }
  }

  hasActivePipelinesForSession(sessionId: string): boolean {
    return this.engine.hasActivePipelinesForSession(sessionId)
  }

  async findActiveStepBySession(sessionId: string): Promise<PelagoPipelineStepExecution | null> {
    if (!(await this.hasActiveStore())) {
      return null
    }
    return this.store().findActiveStepExecutionBySession(sessionId)
  }

  async isSessionActiveInPipelineRun(sessionId: string, runId: string): Promise<boolean> {
    if (!(await this.hasActiveStore())) {
      return false
    }
    const step = await this.store().findActiveStepExecutionBySessionAndRun(sessionId, runId)
    return step !== null
  }

  async listDefinitions(enabledOnly = false): Promise<PelagoPipelineDefinition[]> {
    return (await this.hasActiveStore()) ? this.store().listDefinitions(enabledOnly) : []
  }

  async getDefinition(pipelineId: string): Promise<PelagoPipelineDefinition | null> {
    return (await this.hasActiveStore()) ? this.store().getDefinition(pipelineId) : null
  }

  async listRuns(filter?: PelagoPipelineRunsListFilter): Promise<PelagoPipelineRun[]> {
    return (await this.hasActiveStore()) ? this.store().listRuns(filter) : []
  }

  async getRun(runId: string): Promise<PelagoPipelineRun | null> {
    return (await this.hasActiveStore()) ? this.store().getRun(runId) : null
  }

  async listStepExecutions(runId: string): Promise<PelagoPipelineStepExecution[]> {
    return (await this.hasActiveStore()) ? this.store().listStepExecutions(runId) : []
  }

  async listTrajectory(runId: string, limit?: number): Promise<PelagoPipelineTrajectoryEvent[]> {
    return (await this.hasActiveStore()) ? this.store().listTrajectory(runId, limit) : []
  }

  async listEvalReports(pipelineId?: string, limit?: number): Promise<PelagoPipelineEvalReport[]> {
    return (await this.hasActiveStore()) ? this.store().listEvalReports(pipelineId, limit) : []
  }

  async getEvalReport(evalId: string): Promise<PelagoPipelineEvalReport | null> {
    return (await this.hasActiveStore()) ? this.store().getEvalReport(evalId) : null
  }

  onBotUnavailable(botId: string, reason: string): void {
    this.engine.onBotUnavailable(botId, reason)
  }

  dispose(): void {
    this.disposed = true
    this.unsubscribeEvents?.()
    this.unsubscribeEvents = null
    this.engine.dispose()
    this.stores.clear()
  }
}

export function createRuntimePelagoPipelines(
  runtime: OrcaRuntimeService,
  db: Pick<BotsDbWorkerClient, 'pipelines'>,
  notify: () => void
): PelagoPipelinesHost {
  return new PelagoPipelinesHost({ db, runtime: () => runtime, notify })
}
