// Cancel and crash-recovery operations for Pelago SOP Pipeline runs.
import { randomUUID } from 'node:crypto'
import {
  PELAGO_MAX_STEPS_PER_RUN,
  PELAGO_PIPELINE_MAX_CONCURRENT_RUNS,
  type PelagoPipelineCursor,
  type PelagoPipelineDefinition,
  type PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  ensureRecoveredApprovalProposal,
  findPendingApprovalStepForRecovery
} from './pelago-pipeline-recovery-helpers'
import type { PipelineControlContext } from './pelago-pipeline-run-controls'
import { PipelinePauseSignal } from './pelago-pipeline-signals'

export async function pausePipelineRun(
  ctx: PipelineControlContext,
  runId: string,
  interrupt: boolean
): Promise<PelagoPipelineRun | null> {
  const store = ctx.deps.store()
  const ts = ctx.now()
  const updated = await store.requestRunPause(runId, ts)
  if (!updated) {
    return store.getRun(runId)
  }
  if (interrupt) {
    const activeCtrl = ctx.activeControllers.get(runId)
    activeCtrl?.abort(new PipelinePauseSignal('owner_paused'))
    if (activeCtrl) {
      await Promise.race([
        ctx.awaitInactiveRun(runId),
        new Promise<void>((resolve) => setTimeout(resolve, 250))
      ])
    }
    const paused = await store.updateRunState(runId, ['submitted', 'working'], {
      status: 'input-required',
      pausedReason: 'owner_paused',
      pauseRequested: false,
      updatedAt: ts
    })
    await store.settleActiveStepsForRun(runId, 'canceled', 'Paused by owner', ts)
    ctx.deps.notifyChanged()
    return (await store.getRun(runId)) ?? paused ?? updated
  }
  ctx.deps.notifyChanged()
  return updated
}

export async function cancelPipelineRun(
  ctx: PipelineControlContext,
  runId: string,
  reason?: string
): Promise<PelagoPipelineRun | null> {
  const store = ctx.deps.store()
  const ts = ctx.now()
  const msg = reason?.trim() || 'Canceled by owner.'
  const result = await store.commitRunTransition({
    from: ['submitted', 'working', 'input-required'],
    patch: {
      status: 'canceled',
      pausedReason: null,
      errorMessage: msg,
      settledAt: ts,
      updatedAt: ts
    },
    closeSteps: { status: 'canceled', reason: msg, includeWaiting: true },
    event: {
      eventId: `ptraj_${randomUUID().slice(0, 12)}`,
      runId,
      stepExecId: null,
      nodeId: null,
      iteration: null,
      kind: 'run_settled',
      summary: `Canceled: ${msg}`,
      data: { status: 'canceled' },
      createdAt: ts
    }
  })
  if (!result) {
    return store.getRun(runId)
  }
  const { run: canceled, previousCursor } = result
  ctx.activeControllers.get(runId)?.abort(new Error(msg))
  ctx.activeControllers.delete(runId)
  if (previousCursor.pendingApprovalProposalId) {
    await ctx.deps
      .settleApprovalProposal?.(previousCursor.pendingApprovalProposalId, 'rejected', msg)
      .catch(() => undefined)
  }
  const pendingChildren = previousCursor.pendingSubpipelineRunIds
  if (pendingChildren) {
    for (const childRunId of Object.values(pendingChildren)) {
      if (childRunId && childRunId !== runId) {
        await cancelPipelineRun(ctx, childRunId, `Parent pipeline canceled: ${msg}`).catch(
          () => undefined
        )
      }
    }
  }
  ctx.deps.notifyChanged()
  if (!canceled.dryRunSinks) {
    await ctx.deps.emitEvent({
      type: 'pipeline.run.canceled',
      source: `pipeline:${canceled.pipelineId}`,
      subject: runId,
      correlationId: canceled.correlationId,
      depth: canceled.pipelineDepth + 1,
      payload: { runId, pipelineId: canceled.pipelineId, reason: canceled.errorMessage },
      result: { ok: false, status: 'canceled' }
    })
  }
  return canceled
}

export async function recoverInterruptedPipelineRuns(
  ctx: PipelineControlContext,
  isLive: (id: string) => boolean = (id) => ctx.activeControllers.has(id)
): Promise<number> {
  const store = ctx.deps.store()
  const stale = await store.listRecoverableRuns()
  let count = 0
  for (const run of stale) {
    if (isLive(run.runId)) {
      continue
    }
    const step = await findPendingApprovalStepForRecovery(store, run)
    const approval = Boolean(step)
    const pausedReason = approval ? 'human_approval' : 'interrupted'
    const ts = ctx.now()
    if (isLive(run.runId)) {
      continue
    }
    const nextCursor =
      approval && step && !run.cursor.pendingGateStepExecId
        ? { ...run.cursor, pendingGateStepExecId: step.stepExecId, pendingGateNodeId: step.nodeId }
        : run.cursor
    const paused = await store.commitRunTransition({
      from: ['submitted', 'working'],
      patch: { status: 'input-required', pausedReason, pauseRequested: false, cursor: nextCursor, updatedAt: ts },
      closeSteps: { status: 'failed', reason: 'Host restarted while step was in flight.', includeWaiting: !approval },
      event: {
        eventId: `ptraj_${randomUUID().slice(0, 12)}`,
        runId: run.runId,
        stepExecId: approval && step ? step.stepExecId : null,
        nodeId: approval && step ? step.nodeId : (run.cursor.activeNodeId ?? null),
        iteration: null,
        kind: 'run_paused',
        summary: approval
          ? 'Host restarted while awaiting approval.'
          : 'Host restarted while run was in flight — paused for owner resume.',
        data: { pausedReason },
        createdAt: ts
      }
    })
    if (paused) {
      if (approval && step) {
        await ensureRecoveredApprovalProposal(ctx, store, paused.run, step)
      }
      count += 1
    }
  }
  if (count > 0) {
    ctx.deps.notifyChanged()
  }
  void (async () => {
    try {
      const { pelagoPipelineSnapshotsRootReal, sweepStaleFolderSnapshots } = await import(
        './pelago-pipeline-folder-snapshot'
      )
      const rootReal = await pelagoPipelineSnapshotsRootReal()
      await sweepStaleFolderSnapshots({
        snapshotsRootReal: rootReal,
        lookupRun: async (runId) => store.getRun(runId)
      })
    } catch {
      // Non-fatal startup snapshot GC.
    }
  })()
  return count
}

export async function assertPipelineConcurrencyForResume(
  store: ReturnType<PipelineControlContext['deps']['store']>,
  def: PelagoPipelineDefinition
): Promise<void> {
  const [activeForPipe, activeGlobal] = await Promise.all([
    store.countActiveRuns(def.pipelineId),
    store.countActiveRuns()
  ])
  if (activeForPipe >= def.maxConcurrentRuns) {
    throw new Error(`Pipeline "${def.name}" reached maxConcurrentRuns (${def.maxConcurrentRuns}).`)
  }
  if (activeGlobal >= PELAGO_PIPELINE_MAX_CONCURRENT_RUNS) {
    throw new Error(
      `Host reached global concurrent pipeline limit (${PELAGO_PIPELINE_MAX_CONCURRENT_RUNS}).`
    )
  }
}

export function applyPersistedCostCapForResume(
  def: PelagoPipelineDefinition,
  run: PelagoPipelineRun
): PelagoPipelineDefinition {
  const cap = run.cursor.effectiveMaxTotalCostUsd
  if (typeof cap !== 'number' || !Number.isFinite(cap)) {
    return def
  }
  const bounded = def.maxTotalCostUsd === null ? cap : Math.min(def.maxTotalCostUsd, cap)
  return bounded === def.maxTotalCostUsd ? def : { ...def, maxTotalCostUsd: bounded }
}

export function clearEscalatedLoopCursor(cursor: PelagoPipelineCursor): void {
  const escalatedId = cursor.escalatedLoopNodeId
  if (
    escalatedId &&
    cursor.completedLoopChildIds &&
    Object.hasOwn(cursor.completedLoopChildIds, escalatedId)
  ) {
    delete cursor.completedLoopChildIds[escalatedId]
  }
  cursor.escalatedLoopNodeId = null
}

/** Resumes a failed or canceled SOP run in-place from its last completed step checkpoint. */
export async function resumeTerminalPipelineRun(
  ctx: PipelineControlContext,
  run: PelagoPipelineRun,
  note?: string
): Promise<PelagoPipelineRun | null> {
  if (run.status !== 'failed' && run.status !== 'canceled') {
    return run
  }
  if (run.dryRunSinks) {
    throw new Error('Dry-run eval replays cannot be resumed from a failed step.')
  }
  if (run.cursor.totalStepExecutions >= PELAGO_MAX_STEPS_PER_RUN) {
    throw new Error(
      `Pipeline run already reached max step executions (${PELAGO_MAX_STEPS_PER_RUN}); start a new run instead.`
    )
  }
  const store = ctx.deps.store()
  const def = await store.getDefinition(run.pipelineId)
  if (!def) {
    throw new Error(`Pipeline definition ${run.pipelineId} no longer exists.`)
  }
  const effectiveDef = applyPersistedCostCapForResume(def, run)
  if (
    typeof effectiveDef.maxTotalCostUsd === 'number' &&
    Number.isFinite(effectiveDef.maxTotalCostUsd) &&
    run.totalCostUsd >= effectiveDef.maxTotalCostUsd
  ) {
    throw new Error(
      `Pipeline run already reached cost cap ($${run.totalCostUsd.toFixed(4)} / $${effectiveDef.maxTotalCostUsd.toFixed(4)}); start a new run or raise the cap.`
    )
  }
  await ctx.awaitInactiveRun(run.runId)
  const latestRun = (await store.getRun(run.runId)) ?? run
  const ts = ctx.now()
  const nextCursor = structuredClone(latestRun.cursor)
  nextCursor.pendingGateStepExecId = null
  nextCursor.pendingGateNodeId = null
  nextCursor.pendingApprovalProposalId = null
  nextCursor.pendingApprovalTimeoutAt = null
  clearEscalatedLoopCursor(nextCursor)
  nextCursor.pendingSubpipelineRunIds = undefined
  // Clear original event-rule circuit-breaker binding so manual resume never double-counts or un-trips the rule breaker.
  Reflect.deleteProperty(nextCursor, 'sourceEventRuleId')
  Reflect.deleteProperty(nextCursor, 'sourceEventDispatchId')
  nextCursor.resumeGeneration = (nextCursor.resumeGeneration ?? 0) + 1
  if (note?.trim()) {
    const trimmed = note.trim()
    nextCursor.lastFeedback = trimmed
    if (nextCursor.loopFeedbackById) {
      const updatedLoopFb = { ...nextCursor.loopFeedbackById }
      for (const loopId of Object.keys(nextCursor.loopIterations)) {
        updatedLoopFb[loopId] = { feedback: trimmed, ungroundedTexts: [] }
      }
      nextCursor.loopFeedbackById = updatedLoopFb
    }
  }
  const preservedCount = nextCursor.completedNodeIds.length
  const claimed = await ctx.withAdmitLock(async () => {
    await assertPipelineConcurrencyForResume(store, def)
    return (
      await store.commitRunTransition({
        from: ['failed', 'canceled'],
        patch: {
          status: 'working',
          pausedReason: null,
          pauseRequested: false,
          errorMessage: null,
          settledAt: null,
          cursor: nextCursor,
          startedAt: run.startedAt ?? ts,
          updatedAt: ts
        },
        event: {
          eventId: `ptraj_${randomUUID().slice(0, 12)}`,
          runId: run.runId,
          stepExecId: null,
          nodeId: nextCursor.activeNodeId ?? null,
          iteration: null,
          kind: 'run_resumed',
          summary: note?.trim()
            ? `Resumed from ${run.status} checkpoint (${preservedCount} done): ${note.trim().slice(0, 140)}`
            : `Resumed from ${run.status} checkpoint (${preservedCount} completed step(s) preserved)`,
          data: {
            resumedFrom: run.status,
            preservedCompletedNodes: preservedCount,
            ...(note?.trim() ? { note: note.trim() } : {})
          },
          createdAt: ts
        }
      })
    )?.run
  })
  if (!claimed) {
    return store.getRun(run.runId)
  }
  ctx.launchRun(claimed, effectiveDef, false, true)
  return claimed
}
