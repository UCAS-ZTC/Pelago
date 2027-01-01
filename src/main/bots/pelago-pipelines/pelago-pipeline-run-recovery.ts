// Cancel and crash-recovery operations for Pelago SOP Pipeline runs.
import { randomUUID } from 'node:crypto'
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  ensureRecoveredApprovalProposal,
  findPendingApprovalStepForRecovery
} from './pelago-pipeline-recovery-helpers'
import { revokeMatterRequestGrantsForPipelineRun } from '../pelago-org/pelago-matter-request-grants'
import { findUpdateInterruptedPipelineRun } from '../../runtime/recovery/update-quit-recovery-snapshot'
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
  revokeMatterRequestGrantsForPipelineRun(runId)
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
  await ctx.deps.stopWorkOfSteps?.(canceled, msg).catch((error: unknown) =>
    console.warn(`[pelago-pipelines] work of the stopped run ${runId} could not be ended:`, error)
  )
  ctx.deps.notifyChanged()
  await ctx.deps.onRunEnded?.(canceled)
  if (!canceled.dryRunSinks) {
    await ctx.deps.emitEvent({
      type: 'pipeline.run.canceled',
      source: `pipeline:${canceled.pipelineId}`,
      subject: runId,
      correlationId: canceled.correlationId,
      depth: canceled.pipelineDepth + 1,
      payload: {
        runId,
        pipelineId: canceled.pipelineId,
        pipelineName: canceled.pipelineName,
        reason: canceled.errorMessage
      },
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
    const updateInterrupted = !approval
      ? await findUpdateInterruptedPipelineRun(run.runId).catch(() => null)
      : null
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
      closeSteps: {
        status: 'failed',
        reason: updateInterrupted
          ? 'App restarted for update while step was in flight.'
          : 'Host restarted while step was in flight.',
        includeWaiting: !approval
      },
      event: {
        eventId: `ptraj_${randomUUID().slice(0, 12)}`,
        runId: run.runId,
        stepExecId: approval && step ? step.stepExecId : null,
        nodeId: approval && step ? step.nodeId : (run.cursor.activeNodeId ?? null),
        iteration: null,
        kind: 'run_paused',
        summary: approval
          ? 'Host restarted while awaiting approval.'
          : updateInterrupted
            ? 'App restarted for update while run was in flight — paused for owner resume.'
            : 'Host restarted while run was in flight — paused for owner resume.',
        data: {
          pausedReason,
          ...(updateInterrupted
            ? { interruptedByUpdate: true, interruptedAt: updateInterrupted.interruptedAt }
            : {})
        },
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

export {
  applyPersistedCostCapForResume,
  assertPipelineConcurrencyForResume,
  clearEscalatedLoopCursor,
  resumeTerminalPipelineRun
} from './pelago-pipeline-run-resume'
