// Pause, resume, human-approval gate decision, cancel, and startup crash-recovery controls for PelagoPipelineEngine.
import { randomUUID } from 'node:crypto'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoPipelineEngineDeps } from './pelago-pipeline-engine'
import {
  applyPersistedCostCapForResume,
  assertPipelineConcurrencyForResume,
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

function findEnclosingLoopId(
  node: PelagoPipelineNode,
  targetId: string,
  enclosingLoopId: string | null = null
): string | null {
  if (node.id === targetId) {
    return enclosingLoopId
  }
  if (node.kind === 'sequence') {
    for (const child of node.steps) {
      const hit = findEnclosingLoopId(child, targetId, enclosingLoopId)
      if (hit) {
        return hit
      }
    }
  } else if (node.kind === 'parallel') {
    for (const branch of node.branches) {
      const hit = findEnclosingLoopId(branch, targetId, enclosingLoopId)
      if (hit) {
        return hit
      }
    }
  } else if (node.kind === 'loop') {
    for (const child of node.body) {
      const hit = findEnclosingLoopId(child, targetId, node.id)
      if (hit) {
        return hit
      }
    }
  } else if (node.kind === 'branch') {
    for (const child of [...node.thenSteps, ...(node.elseSteps ?? [])]) {
      const hit = findEnclosingLoopId(child, targetId, enclosingLoopId)
      if (hit) {
        return hit
      }
    }
  }
  return null
}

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
    ctx.activeControllers.get(runId)?.abort(new Error('Paused by owner'))
    const paused = await store.updateRunState(runId, ['submitted', 'working'], {
      status: 'input-required',
      pausedReason: 'owner_paused',
      pauseRequested: false,
      updatedAt: ts
    })
    await store.settleActiveStepsForRun(runId, 'canceled', 'Paused by owner', ts)
    ctx.deps.notifyChanged()
    return paused ?? updated
  }
  ctx.deps.notifyChanged()
  return updated
}

export async function resumePipelineRun(
  ctx: PipelineControlContext,
  runId: string,
  note?: string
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
  if (run.pausedReason === 'human_approval') {
    throw new Error(
      'This run is awaiting explicit human gate approval; use decideGate instead of resume.'
    )
  }
  const def = await store.getDefinition(run.pipelineId)
  if (!def) {
    throw new Error(`Pipeline definition ${run.pipelineId} no longer exists.`)
  }
  await ctx.awaitInactiveRun(run.runId)
  const ts = ctx.now()
  const prevProposalId = run.cursor.pendingApprovalProposalId
  const nextCursor = {
    ...run.cursor,
    ...(note?.trim() ? { lastFeedback: note.trim() } : {}),
    pendingGateStepExecId: null,
    pendingGateNodeId: null,
    pendingApprovalProposalId: null
  }
  const claimed = await ctx.withAdmitLock(async () => {
    await assertPipelineConcurrencyForResume(store, def)
    return store.updateRunState(run.runId, ['input-required'], {
      status: 'working',
      pausedReason: null,
      pauseRequested: false,
      cursor: nextCursor,
      startedAt: run.startedAt ?? ts,
      updatedAt: ts
    })
  })
  if (!claimed) {
    return store.getRun(run.runId)
  }
  if (prevProposalId) {
    await ctx.deps.settleApprovalProposal?.(prevProposalId, 'approved', note).catch(() => undefined)
  }
  await store.appendTrajectory({
    eventId: `ptraj_${randomUUID().slice(0, 12)}`,
    runId: claimed.runId,
    stepExecId: null,
    nodeId: claimed.cursor.activeNodeId ?? null,
    iteration: null,
    kind: 'run_resumed',
    summary: note?.trim() ? `Resumed with note: ${note.trim().slice(0, 160)}` : 'Resumed run',
    data: note?.trim() ? { note: note.trim() } : null,
    createdAt: ts
  })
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
  const stepExecId = run.cursor.pendingGateStepExecId
  const prevProposalId = run.cursor.pendingApprovalProposalId
  const def = await store.getDefinition(run.pipelineId)
  const nextCursor = structuredClone(run.cursor)

  if (stepExecId) {
    const step = await store.getStepExecution(stepExecId)
    if (step) {
      await store.updateStepExecutionStatus(stepExecId, ['input-required', 'failed'], {
        status: decision === 'approved' ? 'completed' : 'failed',
        gateResult: {
          ...(step.gateResult ?? { gateKind: 'human_approval', reason: '', evaluatedAt: ts }),
          passed: decision === 'approved',
          decision,
          ...(note?.trim() ? { decisionNote: note.trim() } : {}),
          reason:
            decision === 'approved'
              ? `Approved${note?.trim() ? `: ${note.trim()}` : ''}`
              : `Rejected${note?.trim() ? `: ${note.trim()}` : ''}`,
          evaluatedAt: ts
        },
        finishedAt: ts,
        updatedAt: ts
      })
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
  }

  nextCursor.pendingGateStepExecId = null
  nextCursor.pendingGateNodeId = null
  nextCursor.pendingApprovalProposalId = null
  if (decision === 'approved' && note?.trim()) {
    nextCursor.lastFeedback = note.trim()
  }

  if (decision === 'approved') {
    if (!def) {
      throw new Error(`Pipeline definition ${run.pipelineId} not found.`)
    }
    await ctx.awaitInactiveRun(runId)
    const claimed = await ctx.withAdmitLock(async () => {
      await assertPipelineConcurrencyForResume(store, def)
      return store.updateRunState(runId, ['input-required'], {
        status: 'working',
        pausedReason: null,
        pauseRequested: false,
        cursor: nextCursor,
        startedAt: run.startedAt ?? ts,
        updatedAt: ts
      })
    })
    if (!claimed) {
      return store.getRun(runId)
    }
    if (prevProposalId) {
      await ctx.deps
        .settleApprovalProposal?.(prevProposalId, 'approved', note)
        .catch(() => undefined)
    }
    await store.appendTrajectory({
      eventId: `ptraj_${randomUUID().slice(0, 12)}`,
      runId,
      stepExecId: stepExecId ?? null,
      nodeId: run.cursor.pendingGateNodeId ?? run.cursor.activeNodeId ?? null,
      iteration: null,
      kind: 'run_resumed',
      summary: note?.trim()
        ? `Gate approved: ${note.trim().slice(0, 160)}`
        : 'Gate approved by owner',
      data: { decision: 'approved', ...(note?.trim() ? { note: note.trim() } : {}) },
      createdAt: ts
    })
    ctx.launchRun(claimed, applyPersistedCostCapForResume(def, claimed), false, true)
    return claimed
  }

  const errMsg = note?.trim() ? `Gate rejected: ${note.trim()}` : 'Gate rejected by owner.'
  const rejected = await store.updateRunState(runId, ['input-required'], {
    status: 'failed',
    pausedReason: null,
    cursor: nextCursor,
    errorMessage: errMsg,
    settledAt: ts,
    updatedAt: ts
  })
  if (rejected) {
    if (prevProposalId) {
      await ctx.deps
        .settleApprovalProposal?.(prevProposalId, 'rejected', note)
        .catch(() => undefined)
    }
    await store.appendTrajectory({
      eventId: `ptraj_${randomUUID().slice(0, 12)}`,
      runId,
      stepExecId: stepExecId ?? null,
      nodeId: run.cursor.pendingGateNodeId ?? run.cursor.activeNodeId ?? null,
      iteration: null,
      kind: 'run_settled',
      summary: errMsg,
      data: { status: 'failed', decision: 'rejected' },
      createdAt: ts
    })
    ctx.deps.notifyChanged()
    if (!rejected.dryRunSinks) {
      await ctx.deps.emitEvent({
        type: 'pipeline.run.failed',
        source: `pipeline:${rejected.pipelineId}`,
        subject: runId,
        correlationId: rejected.correlationId,
        depth: rejected.pipelineDepth + 1,
        payload: { runId, pipelineId: rejected.pipelineId, error: errMsg },
        result: { ok: false, status: 'failed', error: errMsg }
      })
    }
  }
  return rejected ?? store.getRun(runId)
}

export { cancelPipelineRun, recoverInterruptedPipelineRuns } from './pelago-pipeline-run-recovery'
