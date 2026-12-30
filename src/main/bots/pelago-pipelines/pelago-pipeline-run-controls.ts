// Pause, resume, human-approval gate decision, cancel, and startup crash-recovery controls for PelagoPipelineEngine.
import { randomUUID } from 'node:crypto'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  buildResumedPipelineCursor,
  expireApprovalRunIfTimedOut,
  findEnclosingLoopId
} from './pelago-pipeline-approval-timeout'
import { revokeMatterRequestGrantsForPipelineRun } from '../pelago-org/pelago-matter-request-grants'
import type { PelagoPipelineEngineDeps } from './pelago-pipeline-engine'
import {
  applyPersistedCostCapForResume,
  assertPipelineConcurrencyForResume,
  clearEscalatedLoopCursor,
  resumeTerminalPipelineRun
} from './pelago-pipeline-run-recovery'

export type PipelineControlContext = {
  deps: PelagoPipelineEngineDeps
  activeControllers: Map<string, AbortController>
  awaitInactiveRun: (runId: string) => Promise<void>
  withAdmitLock: <T>(fn: () => Promise<T>) => Promise<T>
  launchRun: (
    run: PelagoPipelineRun,
    def: PelagoPipelineDefinition,
    skipShellGates: boolean,
    alreadyClaimed?: boolean
  ) => void
  now: () => number
}

export async function resumePipelineRun(
  ctx: PipelineControlContext,
  runId: string,
  note?: string,
  options?: { mode?: 'retry' | 'accept' }
): Promise<PelagoPipelineRun | null> {
  const store = ctx.deps.store()
  const run = await store.getRun(runId)
  if (!run) {
    return null
  }
  if (run.status === 'failed' || run.status === 'canceled') {
    return resumeTerminalPipelineRun(ctx, run, note)
  }
  if (run.status !== 'input-required') {
    return run
  }
  const ts = ctx.now()
  if (run.pausedReason === 'human_approval') {
    if (await expireApprovalRunIfTimedOut(ctx, run, ts)) {
      throw new Error('Human approval gate timed out and the run has failed.')
    }
    throw new Error(
      'This run is awaiting explicit human gate approval; use decideGate instead of resume.'
    )
  }
  if (run.cursor.pendingGateStepExecId) {
    const gateStep = await store.getStepExecution(run.cursor.pendingGateStepExecId)
    if (gateStep?.gateResult?.gateKind === 'human_approval') {
      throw new Error(
        'This run is awaiting explicit human gate approval; use decideGate instead of resume.'
      )
    }
    return decidePipelineGate(ctx, runId, 'approved', note)
  }
  const def = await store.getDefinitionForRun(run.runId)
  if (!def) {
    throw new Error(`Pipeline definition ${run.pipelineId} no longer exists.`)
  }
  await ctx.awaitInactiveRun(run.runId)
  const freshRun = (await store.getRun(run.runId)) ?? run
  const prevProposalId = freshRun.cursor.pendingApprovalProposalId
  const { nextCursor, trimmedNote, escalatedLoopId, shouldRetryLoop } = buildResumedPipelineCursor(
    freshRun.cursor,
    note,
    options
  )
  const claimed = await ctx.withAdmitLock(async () => {
    await assertPipelineConcurrencyForResume(store, def)
    return (
      await store.commitRunTransition({
        from: ['input-required'],
        patch: {
          status: 'working',
          pausedReason: null,
          pauseRequested: false,
          cursor: nextCursor,
          startedAt: run.startedAt ?? ts,
          updatedAt: ts
        },
        event: {
          eventId: `ptraj_${randomUUID().slice(0, 12)}`,
          runId,
          stepExecId: null,
          nodeId: escalatedLoopId ?? nextCursor.activeNodeId ?? null,
          iteration:
            shouldRetryLoop && escalatedLoopId ? nextCursor.loopIterations[escalatedLoopId] : null,
          kind: 'run_resumed',
          summary: shouldRetryLoop
            ? `Feedback & Retry loop pass: ${nextCursor.lastFeedback?.slice(0, 140) ?? ''}`
            : trimmedNote
              ? `Resumed with note: ${trimmedNote.slice(0, 160)}`
              : 'Resumed run',
          data: {
            ...(trimmedNote ? { note: trimmedNote } : {}),
            ...(shouldRetryLoop ? { mode: 'retry', loopNodeId: escalatedLoopId } : {})
          },
          createdAt: ts
        }
      })
    )?.run
  })
  if (!claimed) {
    return store.getRun(run.runId)
  }
  if (prevProposalId) {
    await ctx.deps.settleApprovalProposal?.(prevProposalId, 'approved', note).catch(() => undefined)
  }
  ctx.launchRun(claimed, applyPersistedCostCapForResume(def, claimed), false, true)
  return claimed
}

export async function decidePipelineGate(
  ctx: PipelineControlContext,
  runId: string,
  decision: 'approved' | 'rejected',
  note?: string
): Promise<PelagoPipelineRun | null> {
  const store = ctx.deps.store()
  const run = await store.getRun(runId)
  if (!run) {
    return null
  }
  if (run.status !== 'input-required') {
    return run
  }
  const ts = ctx.now()
  const expired = await expireApprovalRunIfTimedOut(ctx, run, ts)
  if (expired) {
    throw new Error('Human approval gate timed out and the run has failed.')
  }
  await ctx.awaitInactiveRun(runId)
  const freshRun = (await store.getRun(runId)) ?? run
  if (freshRun.status !== 'input-required') {
    return freshRun
  }
  const stepExecId = freshRun.cursor.pendingGateStepExecId
  const prevProposalId = freshRun.cursor.pendingApprovalProposalId
  const def = await store.getDefinitionForRun(freshRun.runId)
  const nextCursor = structuredClone(freshRun.cursor)

  if (stepExecId) {
    const step = await store.getStepExecution(stepExecId)
    if (!step || step.runId !== runId) {
      throw new Error('Pending gate step is missing or belongs to a different run.')
    }
    if (decision === 'approved') {
      const enclosingLoop = def ? findEnclosingLoopId(def.rootNode, step.nodeId) : null
      if (enclosingLoop) {
        const done = nextCursor.completedLoopChildIds?.[enclosingLoop] ?? []
        if (!done.includes(step.nodeId)) {
          nextCursor.completedLoopChildIds = {
            ...nextCursor.completedLoopChildIds,
            [enclosingLoop]: [...done, step.nodeId]
          }
        }
      } else if (!nextCursor.completedNodeIds.includes(step.nodeId)) {
        nextCursor.completedNodeIds.push(step.nodeId)
      }
    }
  }

  const gate = stepExecId
    ? {
        decision,
        note: note?.trim(),
        reason: `${decision === 'approved' ? 'Approved' : 'Rejected'}${note?.trim() ? `: ${note.trim()}` : ''}`
      }
    : undefined
  nextCursor.pendingGateStepExecId = null
  nextCursor.pendingGateNodeId = null
  nextCursor.pendingApprovalProposalId = null
  nextCursor.pendingApprovalTimeoutAt = null
  const finalCursor =
    decision === 'approved' && nextCursor.escalatedLoopNodeId
      ? buildResumedPipelineCursor(nextCursor, note, { mode: 'accept' }).nextCursor
      : nextCursor
  if (decision === 'approved' && note?.trim()) {
    finalCursor.lastFeedback = note.trim()
  }

  if (decision === 'approved') {
    if (!def) {
      throw new Error(`Pipeline definition ${freshRun.pipelineId} not found.`)
    }
    const claimed = await ctx.withAdmitLock(async () => {
      await assertPipelineConcurrencyForResume(store, def)
      return (
        await store.commitRunTransition({
          from: ['input-required'],
          patch: {
            status: 'working',
            pausedReason: null,
            pauseRequested: false,
            cursor: finalCursor,
            startedAt: freshRun.startedAt ?? ts,
            updatedAt: ts
          },
          event: {
            eventId: `ptraj_${randomUUID().slice(0, 12)}`,
            runId,
            stepExecId: stepExecId ?? null,
            nodeId: freshRun.cursor.pendingGateNodeId ?? freshRun.cursor.activeNodeId ?? null,
            iteration: null,
            kind: 'run_resumed',
            summary: note?.trim()
              ? `Gate approved: ${note.trim().slice(0, 160)}`
              : 'Gate approved by owner',
            data: { decision: 'approved', ...(note?.trim() ? { note: note.trim() } : {}) },
            createdAt: ts
          },
          gate
        })
      )?.run
    })
    if (!claimed) {
      return store.getRun(runId)
    }
    if (prevProposalId) {
      await ctx.deps
        .settleApprovalProposal?.(prevProposalId, 'approved', note)
        .catch(() => undefined)
    }
    ctx.launchRun(claimed, applyPersistedCostCapForResume(def, claimed), false, true)
    return claimed
  }

  clearEscalatedLoopCursor(nextCursor)
  const errMsg = note?.trim() ? `Gate rejected: ${note.trim()}` : 'Gate rejected by owner.'
  const rejected = (
    await store.commitRunTransition({
      from: ['input-required'],
      patch: {
        status: 'failed',
        pausedReason: null,
        cursor: nextCursor,
        errorMessage: errMsg,
        settledAt: ts,
        updatedAt: ts
      },
      event: {
        eventId: `ptraj_${randomUUID().slice(0, 12)}`,
        runId,
        stepExecId: stepExecId ?? null,
        nodeId: run.cursor.pendingGateNodeId ?? run.cursor.activeNodeId ?? null,
        iteration: null,
        kind: 'run_settled',
        summary: errMsg,
        data: { status: 'failed', decision: 'rejected' },
        createdAt: ts
      },
      gate
    })
  )?.run
  if (rejected) {
    revokeMatterRequestGrantsForPipelineRun(runId)
    if (prevProposalId) {
      await ctx.deps
        .settleApprovalProposal?.(prevProposalId, 'rejected', note)
        .catch(() => undefined)
    }
    ctx.deps.notifyChanged()
    await ctx.deps.onRunSettled?.(rejected)
    await ctx.deps.onRunEnded?.(rejected)
    if (!rejected.dryRunSinks) {
      await ctx.deps.emitEvent({
        type: 'pipeline.run.failed',
        source: `pipeline:${rejected.pipelineId}`,
        subject: runId,
        correlationId: rejected.correlationId,
        depth: rejected.pipelineDepth + 1,
        payload: {
          runId,
          pipelineId: rejected.pipelineId,
          pipelineName: rejected.pipelineName,
          error: errMsg
        },
        result: { ok: false, status: 'failed', error: errMsg }
      })
    }
  }
  return rejected ?? store.getRun(runId)
}

export {
  cancelPipelineRun,
  pausePipelineRun,
  recoverInterruptedPipelineRuns
} from './pelago-pipeline-run-recovery'
