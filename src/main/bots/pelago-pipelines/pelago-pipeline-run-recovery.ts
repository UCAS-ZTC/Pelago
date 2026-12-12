// Cancel and crash-recovery operations for Pelago SOP Pipeline runs.
import { randomUUID } from 'node:crypto'
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PipelineControlContext } from './pelago-pipeline-run-controls'

export async function cancelPipelineRun(
  ctx: PipelineControlContext,
  runId: string,
  reason?: string
): Promise<PelagoPipelineRun | null> {
  const store = ctx.deps.store()
  const ts = ctx.now()
  const current = await store.getRun(runId)
  const msg = reason?.trim() || 'Canceled by owner.'
  const canceled = await store.updateRunState(runId, ['submitted', 'working', 'input-required'], {
    status: 'canceled',
    pausedReason: null,
    errorMessage: msg,
    settledAt: ts,
    updatedAt: ts
  })
  ctx.activeControllers.get(runId)?.abort(new Error(msg))
  await store.settleActiveStepsForRun(runId, 'canceled', msg, ts)
  if (canceled) {
    if (current?.cursor.pendingApprovalProposalId) {
      await ctx.deps
        .settleApprovalProposal?.(current.cursor.pendingApprovalProposalId, 'rejected', msg)
        .catch(() => undefined)
    }
    const pendingChildren = current?.cursor.pendingSubpipelineRunIds
    if (pendingChildren) {
      for (const childRunId of Object.values(pendingChildren)) {
        if (childRunId && childRunId !== runId) {
          await cancelPipelineRun(ctx, childRunId, `Parent pipeline canceled: ${msg}`).catch(
            () => undefined
          )
        }
      }
    }
    await store.appendTrajectory({
      eventId: `ptraj_${randomUUID().slice(0, 12)}`,
      runId,
      stepExecId: null,
      nodeId: null,
      iteration: null,
      kind: 'run_settled',
      summary: `Canceled: ${msg}`,
      data: { status: 'canceled' },
      createdAt: ts
    })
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
  }
  return canceled ?? store.getRun(runId)
}

export async function recoverInterruptedPipelineRuns(ctx: PipelineControlContext): Promise<number> {
  const store = ctx.deps.store()
  const stale = await store.listRecoverableRuns()
  const ts = ctx.now()
  let count = 0
  for (const run of stale) {
    const paused = await store.updateRunState(run.runId, ['submitted', 'working'], {
      status: 'input-required',
      pausedReason: 'interrupted',
      updatedAt: ts
    })
    if (paused) {
      await store.settleActiveStepsForRun(
        run.runId,
        'failed',
        'Host restarted while step was in flight.',
        ts
      )
      count += 1
      await store.appendTrajectory({
        eventId: `ptraj_${randomUUID().slice(0, 12)}`,
        runId: run.runId,
        stepExecId: null,
        nodeId: run.cursor.activeNodeId ?? null,
        iteration: null,
        kind: 'run_paused',
        summary: 'Host restarted while run was in flight — paused for owner resume.',
        data: { pausedReason: 'interrupted' },
        createdAt: ts
      })
    }
  }
  if (count > 0) {
    ctx.deps.notifyChanged()
  }
  return count
}
