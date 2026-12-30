// Core state-machine coordinator for Pelago SOP Pipelines: per-run mutex, session waiters & lifecycle dispatch.
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { expireTimedOutApprovalRuns } from './pelago-pipeline-approval-timeout'
import { registerActivePelagoPipelineRun } from './pelago-pipeline-active-registry'
import { admitPelagoPipelineRun } from './pelago-pipeline-run-admission'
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
import type { PelagoPipelineEngineDeps, StartPipelineRunInput } from './pelago-pipeline-signals'
import { executeSubpipelineChildRun } from './pelago-pipeline-subpipeline-runner'

export type { PelagoPipelineEngineDeps, StartPipelineRunInput }

export class PelagoPipelineEngine {
  private readonly opLocks = new Map<string, Promise<unknown>>()
  private readonly activeControllers = new Map<string, AbortController>()
  private readonly activeRunPromises = new Map<string, Promise<PelagoPipelineRun>>()
  private readonly activeRunLeases = new Map<string, () => void>()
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
      awaitInactiveRun: async (runId) => {
        const pending = this.activeRunPromises.get(runId)
        if (!pending) {
          return
        }
        const ctrl = this.activeControllers.get(runId)
        if (ctrl && !ctrl.signal.aborted) {
          ctrl.abort(new Error('Superseded by owner resume'))
        }
        await pending.catch(() => undefined)
      },
      withAdmitLock: (fn) => this.withKeyLock('pipe:admit', fn),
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
    this.activeRunLeases.get(run.runId)?.()
    const releaseRunLease = registerActivePelagoPipelineRun({
      runId: run.runId,
      pipelineId: run.pipelineId,
      pipelineName: def.name,
      worktreeId: run.worktreeId ?? null,
      startedAt: run.startedAt ?? this.now()
    })
    this.activeRunLeases.set(run.runId, releaseRunLease)
    const promise = executePipelineRunLifecycle({
      deps: this.deps,
      activeControllers: this.activeControllers,
      initialRun: run,
      def,
      skipShellGates,
      alreadyClaimed,
      executeSubpipeline: (
        ctx,
        node,
        _stepExecId,
        renderedInput,
        existingChildRunId,
        onChildStarted
      ) =>
        executeSubpipelineChildRun(
          {
            deps: this.deps,
            startRun: (i) => this.startRun(i),
            waitForRun: (id) => this.waitForRun(id),
            cancelRun: (id, r) => this.cancelRun(id, r)
          },
          ctx,
          node,
          renderedInput,
          existingChildRunId,
          onChildStarted
        )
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
        if (this.activeRunLeases.get(run.runId) === releaseRunLease) {
          this.activeRunLeases.delete(run.runId)
        }
        releaseRunLease()
      })
  }

  hasActiveRuns(): boolean {
    return this.activeRunPromises.size > 0
  }

  hasActiveRun(runId: string): boolean {
    return this.activeRunPromises.has(runId)
  }

  hasActivePipelinesForSession(sessionId: string): boolean {
    return this.sessions.hasActiveSession(sessionId)
  }

  getBoundBotIdForSession(sessionId: string): string | null {
    return this.sessions.getBoundBotId(sessionId)
  }

  isIsolatedWorktreeSession(sessionId: string): boolean {
    return this.sessions.isIsolatedWorktreeSession(sessionId)
  }

  registerStepSession(
    runId: string,
    sessionId: string,
    botId?: string,
    isIsolatedWorktree = false
  ): void {
    this.sessions.registerSession(runId, sessionId, botId, isIsolatedWorktree)
  }

  unregisterStepSession(sessionId: string): void {
    this.sessions.unregisterSession(sessionId)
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
    turnId?: string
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

  async startRun(input: StartPipelineRunInput): Promise<PelagoPipelineRun> {
    const run = await this.admitRun(input)
    if (!run) {
      throw new Error('Pipeline admission failed.')
    }
    return run
  }

  startScheduledRun(def: PelagoPipelineDefinition, slot: number): Promise<PelagoPipelineRun | null> {
    return this.admitRun(
      {
        pipelineId: def.pipelineId,
        input: def.schedule?.input ?? {},
        worktreeId: def.schedule?.worktreeId ?? def.defaultWorktreeId ?? null,
        triggerKind: 'schedule',
        provenance: 'owner',
        actsForOwner: true,
        initiatedByBotId: def.ownerBotId
      },
      slot
    )
  }

  private admitRun(input: StartPipelineRunInput, slot?: number): Promise<PelagoPipelineRun | null> {
    return this.withKeyLock('pipe:admit', () =>
      admitPelagoPipelineRun({
        deps: this.deps,
        lastRunByPipeline: this.lastRunByPipeline,
        now: this.now,
        input,
        slot,
        trackExecution: (run, def, skipShellGates) => this.trackExecution(run, def, skipShellGates)
      })
    )
  }

  waitForRun(runId: string): Promise<PelagoPipelineRun | null> {
    return this.activeRunPromises.get(runId) ?? this.deps.store().getRun(runId)
  }
  runWithRunLock<T>(runId: string, fn: () => Promise<T>): Promise<T> {
    return this.withKeyLock(`pipe:${runId}`, fn)
  }
  pauseRun(runId: string, interrupt = false): Promise<PelagoPipelineRun | null> {
    return this.withKeyLock(`pipe:${runId}`, () =>
      pausePipelineRun(this.controlContext(), runId, interrupt)
    )
  }
  resumeRun(
    runId: string,
    note?: string,
    options?: { mode?: 'retry' | 'accept' }
  ): Promise<PelagoPipelineRun | null> {
    return this.withKeyLock(`pipe:${runId}`, () =>
      resumePipelineRun(this.controlContext(), runId, note, options)
    )
  }
  expireTimedOutApprovals(): Promise<{ expiredCount: number; nextTimeoutAt: number | null }> {
    return expireTimedOutApprovalRuns(this.controlContext(), (runId, fn) =>
      this.withKeyLock(`pipe:${runId}`, fn)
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
    return recoverInterruptedPipelineRuns(this.controlContext(), (id) =>
      this.activeRunPromises.has(id)
    )
  }
  dispose(): void {
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort(new Error('Host shutting down'))
    }
    this.activeControllers.clear()
    for (const release of this.activeRunLeases.values()) {
      release()
    }
    this.activeRunLeases.clear()
    this.sessions.clear()
  }
}
