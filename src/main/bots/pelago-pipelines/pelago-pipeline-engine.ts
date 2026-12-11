// Core state-machine coordinator for Pelago SOP Pipelines: per-run mutex, session waiters & lifecycle dispatch.
import { randomUUID } from 'node:crypto'
import {
  PELAGO_MAX_PIPELINE_DEPTH,
  PELAGO_PIPELINE_MAX_CONCURRENT_RUNS,
  type PelagoPipelineDefinition,
  type PelagoPipelineModelOverride,
  type PelagoPipelineRun,
  type PelagoPipelineTriggerKind
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import type { PipelineNodeExecutorDeps } from './pelago-pipeline-node-executor'
import {
  cancelPipelineRun,
  decidePipelineGate,
  pausePipelineRun,
  recoverInterruptedPipelineRuns,
  resumePipelineRun,
  type PipelineControlContext
} from './pelago-pipeline-run-controls'
import { executePipelineRunLifecycle } from './pelago-pipeline-run-lifecycle'
import {
  PipelineSessionWaiterRegistry,
  type PipelineSessionSettlement
} from './pelago-pipeline-session-waiters'
import type { PelagoPipelinesRemote } from './pelago-pipelines-ops'

export type StartPipelineRunInput = {
  pipelineId: string
  input?: Record<string, unknown>
  worktreeId?: string | null
  triggerKind: PelagoPipelineTriggerKind
  provenance: 'owner' | 'external'
  actsForOwner: boolean
  initiatedByBotId?: string | null
  correlationId?: string
  parentRunId?: string | null
  pipelineDepth?: number
  ancestorPipelineIds?: readonly string[]
  dryRunSinks?: boolean
  skipShellGates?: boolean
  modelOverrides?: PelagoPipelineModelOverride[]
}

export type PelagoPipelineEngineDeps = {
  store: () => PelagoPipelinesRemote
  executeAgentStep: PipelineNodeExecutorDeps['executeAgentStep']
  evaluateGate: PipelineNodeExecutorDeps['evaluateGate']
  applySinks: PipelineNodeExecutorDeps['applySinks']
  emitEvent: (input: {
    type: string
    source: string
    subject: string
    correlationId: string
    depth?: number
    payload: Record<string, unknown>
    result: Record<string, unknown>
  }) => Promise<unknown>
  createApprovalProposal?: (input: {
    run: PelagoPipelineRun
    title: string
    prompt: string
    stepExecId?: string
  }) => Promise<string | null>
  settleApprovalProposal?: (
    proposalId: string,
    decision: 'approved' | 'rejected',
    note?: string
  ) => Promise<void>
  notifyChanged: () => void
  now?: () => number
}

export class PelagoPipelineEngine {
  private readonly opLocks = new Map<string, Promise<unknown>>()
  private readonly activeControllers = new Map<string, AbortController>()
  private readonly activeRunPromises = new Map<string, Promise<PelagoPipelineRun>>()
  private readonly sessions = new PipelineSessionWaiterRegistry()
  private readonly lastRunByPipeline = new Map<string, number>()

  constructor(private readonly deps: PelagoPipelineEngineDeps) {}

  private now = () => (this.deps.now ? this.deps.now() : Date.now())

  private async withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const next = (this.opLocks.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn)
    this.opLocks.set(key, next)
    try {
      return await next
    } finally {
      if (this.opLocks.get(key) === next) {
        this.opLocks.delete(key)
      }
    }
  }

  private controlContext(): PipelineControlContext {
    return {
      deps: this.deps,
      activeControllers: this.activeControllers,
      launchRun: (run, def, skipShellGates, alreadyClaimed) =>
        this.trackExecution(run, def, skipShellGates, alreadyClaimed),
      now: this.now
    }
  }

  private trackExecution(
    run: PelagoPipelineRun,
    def: PelagoPipelineDefinition,
    skipShellGates: boolean,
    alreadyClaimed = false
  ): void {
    const promise = executePipelineRunLifecycle({
      deps: this.deps,
      activeControllers: this.activeControllers,
      initialRun: run,
      def,
      skipShellGates,
      alreadyClaimed
    })
    this.activeRunPromises.set(run.runId, promise)
    void promise
      .catch((err: unknown) => {
        console.warn('[pelago-pipelines] run lifecycle rejected', err)
      })
      .finally(() => {
        if (this.activeRunPromises.get(run.runId) === promise) {
          this.activeRunPromises.delete(run.runId)
        }
      })
  }

  hasActivePipelinesForSession(sessionId: string): boolean {
    return this.sessions.hasActiveSession(sessionId)
  }

  registerStepSession(runId: string, sessionId: string): void {
    this.sessions.registerSession(runId, sessionId)
  }

  waitForSessionTurn(
    runId: string,
    botId: string,
    sessionId: string,
    timeoutMs: number,
    signal: AbortSignal
  ): Promise<PipelineSessionSettlement> {
    return this.sessions.waitForTurn(runId, botId, sessionId, timeoutMs, signal)
  }

  onSessionTurnSettled(input: {
    sessionId: string
    ok: boolean
    text: string
    structuredResult?: Record<string, unknown> | null
    error?: string
  }): void {
    this.sessions.settle(input)
  }

  onBotUnavailable(botId: string, reason: string): void {
    this.sessions.failForBot(botId, reason)
  }

  startRun(input: StartPipelineRunInput): Promise<PelagoPipelineRun> {
    return this.withKeyLock('pipe:admit', async () => {
      const store = this.deps.store()
      const def = await store.getDefinition(input.pipelineId)
      if (!def) {
        throw new Error(`Pipeline not found: ${input.pipelineId}`)
      }
      if (!def.enabled && input.triggerKind !== 'eval_replay' && input.triggerKind !== 'owner') {
        throw new Error(`Pipeline "${def.name}" is disabled.`)
      }
      const depth = input.pipelineDepth ?? 0
      if (depth > PELAGO_MAX_PIPELINE_DEPTH) {
        throw new Error(
          `Pipeline nesting depth ${depth} exceeds limit (${PELAGO_MAX_PIPELINE_DEPTH}).`
        )
      }
      if (input.ancestorPipelineIds?.includes(def.pipelineId)) {
        throw new Error(`Circular pipeline invocation detected for "${def.pipelineId}".`)
      }
      const now = this.now()
      if (def.cooldownMs > 0 && input.triggerKind !== 'eval_replay') {
        const prev = this.lastRunByPipeline.get(def.pipelineId) ?? 0
        if (now - prev < def.cooldownMs) {
          throw new Error(`Pipeline "${def.name}" is in cooldown (${def.cooldownMs}ms).`)
        }
      }
      const [activeForPipe, activeGlobal] = await Promise.all([
        store.countActiveRuns(def.pipelineId),
        store.countActiveRuns()
      ])
      if (activeForPipe >= def.maxConcurrentRuns) {
        throw new Error(
          `Pipeline "${def.name}" reached maxConcurrentRuns (${def.maxConcurrentRuns}).`
        )
      }
      if (activeGlobal >= PELAGO_PIPELINE_MAX_CONCURRENT_RUNS) {
        throw new Error(
          `Host reached global concurrent pipeline limit (${PELAGO_PIPELINE_MAX_CONCURRENT_RUNS}).`
        )
      }
      const runInput = input.input ?? {}
      if (hasForbiddenJsonKey(runInput)) {
        throw new Error('Pipeline input contains forbidden keys.')
      }

      const run: PelagoPipelineRun = {
        runId: `prun_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
        pipelineId: def.pipelineId,
        pipelineVersion: def.version,
        pipelineName: def.name,
        status: 'submitted',
        pausedReason: null,
        pauseRequested: false,
        triggerKind: input.triggerKind,
        provenance: input.provenance,
        actsForOwner: input.provenance === 'owner' && input.actsForOwner,
        initiatedByBotId: input.initiatedByBotId ?? null,
        correlationId: input.correlationId ?? `corr_${randomUUID().slice(0, 12)}`,
        parentRunId: input.parentRunId ?? null,
        pipelineDepth: depth,
        dryRunSinks: input.dryRunSinks === true,
        modelOverrides: input.modelOverrides ?? [],
        worktreeId: input.worktreeId ?? null,
        input: runInput,
        state: structuredClone(def.defaultState),
        cursor: {
          completedNodeIds: [],
          loopIterations: {},
          ancestorPipelineIds: [...(input.ancestorPipelineIds ?? [])],
          totalStepExecutions: 0
        },
        artifactIds: [],
        output: null,
        errorMessage: null,
        totalCostUsd: 0,
        startedAt: null,
        updatedAt: now,
        settledAt: null,
        createdAt: now
      }
      await store.createRun(run)
      this.lastRunByPipeline.set(def.pipelineId, now)
      await store.appendTrajectory({
        eventId: `ptraj_${randomUUID().slice(0, 12)}`,
        runId: run.runId,
        stepExecId: null,
        nodeId: null,
        iteration: null,
        kind: 'run_started',
        summary: `Started "${def.name}" v${def.version}${run.dryRunSinks ? ' [dry-run eval]' : ''}`,
        data: { triggerKind: run.triggerKind, provenance: run.provenance },
        createdAt: now
      })
      this.deps.notifyChanged()
      this.trackExecution(run, def, input.skipShellGates === true)
      return run
    })
  }

  waitForRun(runId: string): Promise<PelagoPipelineRun | null> {
    return this.activeRunPromises.get(runId) ?? this.deps.store().getRun(runId)
  }

  pauseRun(runId: string, interrupt = false): Promise<PelagoPipelineRun | null> {
    return this.withKeyLock(`pipe:${runId}`, () =>
      pausePipelineRun(this.controlContext(), runId, interrupt)
    )
  }

  resumeRun(runId: string, note?: string): Promise<PelagoPipelineRun | null> {
    return this.withKeyLock(`pipe:${runId}`, () =>
      resumePipelineRun(this.controlContext(), runId, note)
    )
  }

  decideGate(
    runId: string,
    decision: 'approved' | 'rejected',
    note?: string
  ): Promise<PelagoPipelineRun | null> {
    return this.withKeyLock(`pipe:${runId}`, () =>
      decidePipelineGate(this.controlContext(), runId, decision, note)
    )
  }

  cancelRun(runId: string, reason?: string): Promise<PelagoPipelineRun | null> {
    return this.withKeyLock(`pipe:${runId}`, () =>
      cancelPipelineRun(this.controlContext(), runId, reason)
    )
  }

  recoverInterruptedRuns(): Promise<number> {
    return recoverInterruptedPipelineRuns(this.controlContext())
  }

  dispose(): void {
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort(new Error('Host shutting down'))
    }
    this.activeControllers.clear()
    this.sessions.clear()
  }
}
