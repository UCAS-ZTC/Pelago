// Human-approval gate timeout enforcement and transient agent-step retry classifier for Pelago SOP Pipelines.
import { randomUUID } from 'node:crypto'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineCursor,
  PelagoPipelineNode,
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PipelineControlContext } from './pelago-pipeline-run-controls'
import {
  PipelineLoopBounceSignal,
  PipelinePauseSignal,
  buildPipelineEvalRoot,
  type PipelineNodeExecutorDeps,
  type PipelineNodeRuntimeState
} from './pelago-pipeline-signals'
import type { StepDriverOutcome } from './pelago-pipeline-step-driver'

const NON_RETRYABLE_STEP_ERROR_RE =
  /\b(abort(?:ed)?|cancel(?:ed|led)?|superseded|shutting down|budget|hard cap|maxTotalCostUsd|cost cap|spend cap|max step executions|owner-authorized|owner provenance|unauthorized|forbidden|governance|policy|not allowed|permission|approval|cannot launch|dry-run|is paused|target bot not found|blocked|protected path|traversal)\b/i

/** Returns true when a step error is transient and eligible for bounded retry (`node.retryable === true`). */
export function isRetryableAgentStepError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) {
    return false
  }
  if (error instanceof PipelinePauseSignal || error instanceof PipelineLoopBounceSignal) {
    return false
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return false
  }
  const msg = error instanceof Error ? error.message : String(error)
  return !NON_RETRYABLE_STEP_ERROR_RE.test(msg)
}

/** Expires a single `human_approval` paused run if its `pendingApprovalTimeoutAt` deadline has passed. */
export async function expireApprovalRunIfTimedOut(
  ctx: PipelineControlContext,
  run: PelagoPipelineRun,
  nowMs: number = ctx.now()
): Promise<PelagoPipelineRun | null> {
  if (run.status !== 'input-required' || run.pausedReason !== 'human_approval') {
    return null
  }
  const timeoutAt = run.cursor.pendingApprovalTimeoutAt
  if (typeof timeoutAt !== 'number' || !Number.isFinite(timeoutAt) || nowMs < timeoutAt) {
    return null
  }
  const store = ctx.deps.store()
  const stepExecId = run.cursor.pendingGateStepExecId
  const prevProposalId = run.cursor.pendingApprovalProposalId
  const nextCursor = structuredClone(run.cursor)
  nextCursor.pendingGateStepExecId = null
  nextCursor.pendingGateNodeId = null
  nextCursor.pendingApprovalProposalId = null
  nextCursor.pendingApprovalTimeoutAt = null

  const errMsg = 'Human approval gate timed out.'
  const expired = await store.updateRunState(run.runId, ['input-required'], {
    status: 'failed',
    pausedReason: null,
    cursor: nextCursor,
    errorMessage: errMsg,
    settledAt: nowMs,
    updatedAt: nowMs
  })
  if (!expired) {
    return null
  }
  if (stepExecId) {
    const step = await store.getStepExecution(stepExecId)
    if (step) {
      await store.updateStepExecutionStatus(stepExecId, ['input-required'], {
        status: 'failed',
        gateResult: {
          ...(step.gateResult ?? { gateKind: 'human_approval', reason: '', evaluatedAt: nowMs }),
          passed: false,
          decision: 'rejected',
          reason: errMsg,
          evaluatedAt: nowMs
        },
        errorMessage: errMsg,
        finishedAt: nowMs,
        updatedAt: nowMs
      })
    }
  }
  if (prevProposalId) {
    await ctx.deps.settleApprovalProposal?.(prevProposalId, 'rejected', errMsg).catch(() => undefined)
  }
  await store.appendTrajectory({
    eventId: `ptraj_${randomUUID().slice(0, 12)}`,
    runId: run.runId,
    stepExecId: stepExecId ?? null,
    nodeId: run.cursor.pendingGateNodeId ?? run.cursor.activeNodeId ?? null,
    iteration: null,
    kind: 'run_settled',
    summary: `Failed: ${errMsg}`,
    data: { status: 'failed', reason: 'approval_timeout', timeoutAt },
    createdAt: nowMs
  })
  ctx.deps.notifyChanged()
  if (!expired.dryRunSinks) {
    await ctx.deps.emitEvent({
      type: 'pipeline.run.failed',
      source: `pipeline:${expired.pipelineId}`,
      subject: expired.runId,
      correlationId: expired.correlationId,
      depth: expired.pipelineDepth + 1,
      payload: { runId: expired.runId, pipelineId: expired.pipelineId, error: errMsg },
      result: { ok: false, status: 'failed', error: errMsg, reason: 'approval_timeout' }
    })
  }
  return expired
}

/** Scans `input-required` runs, expires overdue `human_approval` deadlines, and returns earliest upcoming deadline. */
export async function expireTimedOutApprovalRuns(
  ctx: PipelineControlContext,
  withRunLock: <T>(runId: string, fn: () => Promise<T>) => Promise<T>
): Promise<{ expiredCount: number; nextTimeoutAt: number | null }> {
  const store = ctx.deps.store()
  const waiting = await store.listRuns({ status: 'input-required', limit: 200 })
  const nowMs = ctx.now()
  let expiredCount = 0
  let nextTimeoutAt: number | null = null

  for (const run of waiting) {
    if (run.pausedReason !== 'human_approval') {
      continue
    }
    const timeoutAt = run.cursor.pendingApprovalTimeoutAt
    if (typeof timeoutAt !== 'number' || !Number.isFinite(timeoutAt)) {
      continue
    }
    if (nowMs >= timeoutAt) {
      const settled = await withRunLock(run.runId, async () => {
        const latest = await store.getRun(run.runId)
        return latest ? expireApprovalRunIfTimedOut(ctx, latest, ctx.now()) : null
      })
      if (settled) {
        expiredCount += 1
      }
    } else if (nextTimeoutAt === null || timeoutAt < nextTimeoutAt) {
      nextTimeoutAt = timeoutAt
    }
  }
  return { expiredCount, nextTimeoutAt }
}

/** Runs an agent step with 1 bounded transient-error retry when `node.retryable === true`. */
export async function runAgentStepWithRetry(args: {
  deps: PipelineNodeExecutorDeps
  ctx: PipelineNodeRuntimeState
  node: PelagoPipelineAgentStepNode
  stepRecord: PelagoPipelineStepExecution
  iteration: number
  now: () => number
}): Promise<StepDriverOutcome> {
  const { deps, ctx, node, stepRecord, iteration, now } = args
  const maxAttempts = node.retryable === true ? 2 : 1
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await deps.executeAgentStep(ctx, node, stepRecord.stepExecId, buildPipelineEvalRoot(ctx))
    } catch (stepErr) {
      if (attempt >= maxAttempts || !isRetryableAgentStepError(stepErr, ctx.signal)) {
        throw stepErr
      }
      const errMsg = stepErr instanceof Error ? stepErr.message : String(stepErr)
      stepRecord.attempt = attempt + 1
      stepRecord.updatedAt = now()
      await deps.saveStep(stepRecord)
      await deps.appendTrajectory({
        runId: ctx.run.runId,
        stepExecId: stepRecord.stepExecId,
        nodeId: node.id,
        iteration,
        kind: 'step_dispatched',
        summary: `Retrying "${node.title}" (attempt ${attempt + 1}/${maxAttempts}) after transient error: ${errMsg.slice(0, 140)}`,
        data: { attempt: attempt + 1, maxAttempts, previousError: errMsg, retry: true }
      })
    }
  }
}

export function findEnclosingLoopId(
  node: PelagoPipelineNode,
  targetId: string,
  enclosingLoopId: string | null = null
): string | null {
  if (node.id === targetId) {
    return enclosingLoopId
  }
  const children =
    node.kind === 'sequence'
      ? node.steps
      : node.kind === 'parallel'
        ? node.branches
        : node.kind === 'loop'
          ? node.body
          : node.kind === 'branch'
            ? [...node.thenSteps, ...(node.elseSteps ?? [])]
            : []
  const nextLoop = node.kind === 'loop' ? node.id : enclosingLoopId
  for (const child of children) {
    const hit = findEnclosingLoopId(child, targetId, nextLoop)
    if (hit) {
      return hit
    }
  }
  return null
}

/** Builds the updated cursor for `resumePipelineRun`, granting an extra revision pass on escalated loop retries. */
export function buildResumedPipelineCursor(
  cursor: PelagoPipelineCursor,
  note?: string,
  options?: { mode?: 'retry' | 'accept' }
): {
  nextCursor: PelagoPipelineCursor
  trimmedNote: string
  escalatedLoopId: string | null
  shouldRetryLoop: boolean
} {
  const trimmedNote = note?.trim() ?? ''
  const nextCursor = structuredClone(cursor)
  const escalatedLoopId = cursor.escalatedLoopNodeId ?? null
  const shouldRetryLoop =
    Boolean(escalatedLoopId) &&
    (options?.mode === 'retry' || (options?.mode !== 'accept' && trimmedNote.length > 0))
  if (shouldRetryLoop && escalatedLoopId) {
    nextCursor.escalatedLoopNodeId = null
    nextCursor.lastFeedback =
      trimmedNote || cursor.lastFeedback || 'Owner requested another revision pass.'
    const prevIter =
      typeof nextCursor.loopIterations[escalatedLoopId] === 'number'
        ? nextCursor.loopIterations[escalatedLoopId]!
        : 1
    nextCursor.loopIterations = { ...nextCursor.loopIterations, [escalatedLoopId]: prevIter + 1 }
    const prevExtra = nextCursor.loopExtraIterations?.[escalatedLoopId] ?? 0
    nextCursor.loopExtraIterations = {
      ...nextCursor.loopExtraIterations,
      [escalatedLoopId]: prevExtra + 1
    }
    if (
      nextCursor.completedLoopChildIds &&
      Object.hasOwn(nextCursor.completedLoopChildIds, escalatedLoopId)
    ) {
      delete nextCursor.completedLoopChildIds[escalatedLoopId]
    }
  } else if (trimmedNote) {
    nextCursor.lastFeedback = trimmedNote
  }
  nextCursor.pendingGateStepExecId = null
  nextCursor.pendingGateNodeId = null
  nextCursor.pendingApprovalProposalId = null
  nextCursor.pendingApprovalTimeoutAt = null
  return { nextCursor, trimmedNote, escalatedLoopId, shouldRetryLoop }
}
