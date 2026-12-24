// Core state-machine coordinator for Pelago SOP Pipelines: per-run mutex, session waiters & lifecycle dispatch.
import { randomUUID } from 'node:crypto'
import {
  PELAGO_MAX_PIPELINE_DEPTH,
  PELAGO_PIPELINE_MAX_CONCURRENT_RUNS,
  type PelagoPipelineDefinition,
  type PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoPipelineEngineDeps, StartPipelineRunInput } from './pelago-pipeline-signals'
import { expireTimedOutApprovalRuns } from './pelago-pipeline-approval-timeout'
import { markPureOwnerEvalReplayRun } from './pelago-pipeline-dryrun-artifacts'
import { a2aReceiptId, buildInitialPipelineRun, checkA2aReplay } from './pelago-pipeline-run-builder'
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
import { executeSubpipelineChildRun } from './pelago-pipeline-subpipeline-runner'

export type { PelagoPipelineEngineDeps, StartPipelineRunInput }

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
      })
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
    return this.admitRun({
      pipelineId: def.pipelineId,
      input: def.schedule?.input ?? {},
      worktreeId: def.schedule?.worktreeId ?? def.defaultWorktreeId ?? null,
      triggerKind: 'schedule',
      provenance: 'owner',
      actsForOwner: true,
      initiatedByBotId: def.ownerBotId
    }, slot)
  }

  private admitRun(input: StartPipelineRunInput, slot?: number): Promise<PelagoPipelineRun | null> {
    return this.withKeyLock('pipe:admit', async () => {
      const store = this.deps.store()
      const def = await store.getDefinition(input.pipelineId)
      if (!def) {
        throw new Error(`Pipeline not found: ${input.pipelineId}`)
      }
      const receipt = a2aReceiptId(input)
      if (receipt) {
        const prior = await store.getRun(receipt)
        if (prior) {
          return checkA2aReplay(prior, input, def)
        }
      }
      if (!def.enabled && input.triggerKind !== 'eval_replay' && input.triggerKind !== 'owner') {
        throw new Error(`Pipeline "${def.name}" is disabled.`)
      }
      const canInheritDefaultWs =
        input.provenance === 'owner' && input.actsForOwner && input.triggerKind !== 'a2a'
      const effectiveWorktreeId =
        input.worktreeId?.trim() || (canInheritDefaultWs ? def.defaultWorktreeId?.trim() : '') || ''
      if (def.requiresWorkspace && !effectiveWorktreeId && input.triggerKind !== 'eval_replay') {
        throw new Error(
          `Pipeline "${def.name}" requires an active project workspace (Git repository or local folder). Select a workspace before running.`
        )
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
      if (input.triggerKind === 'schedule' && def.schedule?.skipIfRunning !== false && activeForPipe > 0) {
        if (slot !== undefined) {
          await store.claimCronSlot(def.pipelineId, slot).catch(() => false)
        }
        return null
      }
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
      const { run, effectiveDef } = buildInitialPipelineRun({ def, input, depth, now })
      if (
        input.triggerKind === 'eval_replay' &&
        input.pureOwnerBaselineReplay === true &&
        run.provenance === 'owner' &&
        run.actsForOwner &&
        run.initiatedByBotId === null &&
        run.parentRunId === null
      ) {
        markPureOwnerEvalReplayRun(run.runId)
      }
      const event = {
        eventId: `ptraj_${randomUUID().slice(0, 12)}`,
        runId: run.runId,
        stepExecId: null,
        nodeId: null,
        iteration: null,
        kind: 'run_started' as const,
        summary: `Started "${def.name}" v${def.version}${run.dryRunSinks ? ' [dry-run eval]' : ''}`,
        data: { triggerKind: run.triggerKind, provenance: run.provenance, ...(slot ? { dueMinute: slot } : {}) },
        createdAt: now
      }
      if (slot === undefined) {
        await store.createRun(run, event)
      } else if (!(await store.createScheduledRun(run, event, slot))) {
        // The worker may have committed before the previous process exited.
        return null
      }
      this.lastRunByPipeline.set(def.pipelineId, now)
      this.deps.notifyChanged()
      this.trackExecution(run, effectiveDef, input.skipShellGates === true)
      return run
    })
  }

  waitForRun(runId: string): Promise<PelagoPipelineRun | null> {
    return this.activeRunPromises.get(runId) ?? this.deps.store().getRun(runId)
  }
  runWithRunLock<T>(runId: string, fn: () => Promise<T>): Promise<T> {
    return this.withKeyLock(`pipe:${runId}`, fn)
  }
  pauseRun(runId: string, interrupt = false): Promise<PelagoPipelineRun | null> {
    return this.withKeyLock(`pipe:${runId}`, () => pausePipelineRun(this.controlContext(), runId, interrupt))
  }
  resumeRun(runId: string, note?: string, options?: { mode?: 'retry' | 'accept' }): Promise<PelagoPipelineRun | null> {
    return this.withKeyLock(`pipe:${runId}`, () => resumePipelineRun(this.controlContext(), runId, note, options))
  }
  expireTimedOutApprovals(): Promise<{ expiredCount: number; nextTimeoutAt: number | null }> {
    return expireTimedOutApprovalRuns(this.controlContext(), (runId, fn) => this.withKeyLock(`pipe:${runId}`, fn))
  }
  decideGate(runId: string, decision: 'approved' | 'rejected', note?: string): Promise<PelagoPipelineRun | null> {
    return this.withKeyLock(`pipe:${runId}`, () => decidePipelineGate(this.controlContext(), runId, decision, note))
  }
  cancelRun(runId: string, reason?: string): Promise<PelagoPipelineRun | null> {
    return this.withKeyLock(`pipe:${runId}`, () => cancelPipelineRun(this.controlContext(), runId, reason))
  }
  recoverInterruptedRuns(): Promise<number> {
    return recoverInterruptedPipelineRuns(this.controlContext(), (id) => this.activeRunPromises.has(id))
  }
  dispose(): void {
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort(new Error('Host shutting down'))
    }
    this.activeControllers.clear()
    this.sessions.clear()
  }
}
