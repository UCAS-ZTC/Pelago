// Terminal run resume helpers (concurrency check, persisted cost cap, loop cursor reset, checkpoint resume).
import { randomUUID } from 'node:crypto'
import {
  PELAGO_MAX_STEPS_PER_RUN,
  PELAGO_PIPELINE_MAX_CONCURRENT_RUNS,
  type PelagoPipelineCursor,
  type PelagoPipelineDefinition,
  type PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PipelineControlContext } from './pelago-pipeline-run-controls'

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
  const def = await store.getDefinitionForRun(run.runId)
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
