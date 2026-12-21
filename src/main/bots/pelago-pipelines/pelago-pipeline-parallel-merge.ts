// Deterministic state, cursor, and skipped-branch merge helpers for parallel SOP pipeline execution.
import { randomUUID } from 'node:crypto'
import {
  PELAGO_PIPELINE_MAX_STATE_BYTES,
  type PelagoPipelineCursor,
  type PelagoPipelineNode,
  type PelagoPipelineParallelNode,
  type PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { aggregateVerificationSummaries } from './pelago-pipeline-gates'
import type {
  PipelineLoopBounceSignal,
  PipelineNodeRuntimeState,
  PipelinePauseSignal
} from './pelago-pipeline-signals'

export type ParallelBranchResult = {
  branchId: string
  branchCtx: PipelineNodeRuntimeState
  status: 'completed' | 'paused' | 'bounced' | 'failed'
  resolvedOutput: Record<string, unknown>
  artifactIds: string[]
  verification: PelagoVerificationSummary | null
  controlSignal?: PipelinePauseSignal | PipelineLoopBounceSignal
  error?: Error
  deltaCost: number
}

export const isSafeParallelKey = (k: string): boolean =>
  k !== '__proto__' && k !== 'constructor' && k !== 'prototype'

export function isParallelBranchCompleted(
  ctx: PipelineNodeRuntimeState,
  branch: PelagoPipelineNode,
  inLoop: boolean
): boolean {
  if (!inLoop) {
    return ctx.run.cursor.completedNodeIds.includes(branch.id)
  }
  const loopId = ctx.loopContext?.loopNodeId
  if (!loopId) {
    return false
  }
  const loopMap = ctx.run.cursor.completedLoopChildIds
  const doneInLoop =
    loopMap && Object.hasOwn(loopMap, loopId) ? (loopMap[loopId] ?? []) : []
  return doneInLoop.includes(branch.id)
}

export function buildParallelStepExecution(args: {
  ctx: PipelineNodeRuntimeState
  node: PelagoPipelineParallelNode
  joinPolicy: string
  mergedOutput: Record<string, unknown>
  artifactIds: string[]
  verification: PelagoVerificationSummary | null
  startedAt: number
  finishedAt: number
  durationMs?: number
}): PelagoPipelineStepExecution {
  return {
    stepExecId: `pstep_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
    runId: args.ctx.run.runId,
    nodeId: args.node.id,
    nodeTitle: args.node.title ?? args.node.id,
    nodeKind: 'parallel',
    iteration: args.ctx.loopContext?.iteration ?? 1,
    attempt: 1,
    status: 'completed',
    executionMode: 'gate',
    botId: null,
    modelUsed: null,
    delegationId: null,
    sessionId: null,
    input: {
      joinPolicy: args.joinPolicy,
      totalBranches: args.node.branches.length,
      ...(args.durationMs !== undefined ? { durationMs: args.durationMs } : {})
    },
    output: args.mergedOutput,
    artifactIds: args.artifactIds,
    verification: args.verification,
    gateResult: null,
    feedback: null,
    errorMessage: null,
    costUsd: 0,
    startedAt: args.startedAt,
    finishedAt: args.finishedAt,
    updatedAt: args.finishedAt
  }
}

function collectBranchNodeIds(node: PelagoPipelineNode, out: string[]): void {
  out.push(node.id)
  if (node.kind === 'sequence') {
    for (const child of node.steps) {
      collectBranchNodeIds(child, out)
    }
  } else if (node.kind === 'parallel') {
    for (const child of node.branches) {
      collectBranchNodeIds(child, out)
    }
  } else if (node.kind === 'loop') {
    for (const child of node.body) {
      collectBranchNodeIds(child, out)
    }
  } else if (node.kind === 'branch') {
    for (const child of [...node.thenSteps, ...(node.elseSteps ?? [])]) {
      collectBranchNodeIds(child, out)
    }
  }
}

export function restoreSkippedBranchResult(
  ctx: PipelineNodeRuntimeState,
  branch: PelagoPipelineNode
): {
  output: Record<string, unknown> | undefined
  artifactIds: string[]
  verification: PelagoVerificationSummary | null
} {
  const ids: string[] = []
  collectBranchNodeIds(branch, ids)
  let output: Record<string, unknown> | undefined = Object.hasOwn(ctx.stepsById, branch.id)
    ? ctx.stepsById[branch.id]
    : undefined
  const artifactIds: string[] = []
  const verifications: PelagoVerificationSummary[] = []
  for (const id of ids) {
    if (Object.hasOwn(ctx.stepsById, id)) {
      output = ctx.stepsById[id]
    }
    const rec = ctx.priorCompletedStepsByNodeId?.get(id)
    if (!rec) {
      continue
    }
    for (const aid of rec.artifactIds) {
      if (!artifactIds.includes(aid)) {
        artifactIds.push(aid)
      }
    }
    if (rec.verification) {
      verifications.push(rec.verification)
    }
  }
  return { output, artifactIds, verification: aggregateVerificationSummaries(verifications) }
}

/** Validates and computes deterministic merged state across completed branches BEFORE mutating parent state/steps. */
export function computeMergedParallelState(
  initialState: Record<string, unknown>,
  initialKeys: ReadonlySet<string>,
  results: readonly (ParallelBranchResult | undefined)[]
): Record<string, unknown> {
  const nextState: Record<string, unknown> = { ...initialState }
  let changed = false
  for (const res of results) {
    if (!res || res.status !== 'completed') {
      continue
    }
    for (const [k, v] of Object.entries(res.branchCtx.run.state)) {
      if (!isSafeParallelKey(k)) {
        continue
      }
      if (!initialKeys.has(k) || JSON.stringify(v) !== JSON.stringify(initialState[k])) {
        nextState[k] = v
        changed = true
      }
    }
  }
  if (
    changed &&
    (hasForbiddenJsonKey(nextState) ||
      Buffer.byteLength(JSON.stringify(nextState), 'utf8') > PELAGO_PIPELINE_MAX_STATE_BYTES)
  ) {
    throw new Error('Merged parallel branch state exceeded safety or byte budget.')
  }
  return nextState
}

/** Deterministically merges a branch's isolated cursor mutations into the parent cursor. */
export function mergeBranchCursorDelta(
  target: PelagoPipelineCursor,
  initial: PelagoPipelineCursor,
  branch: PelagoPipelineCursor,
  copyControlFields: boolean
): void {
  const stepDelta = Math.max(0, branch.totalStepExecutions - initial.totalStepExecutions)
  target.totalStepExecutions += stepDelta
  for (const id of branch.completedNodeIds) {
    if (!target.completedNodeIds.includes(id)) {
      target.completedNodeIds.push(id)
    }
  }
  if (branch.completedLoopChildIds) {
    for (const [loopId, ids] of Object.entries(branch.completedLoopChildIds)) {
      if (!isSafeParallelKey(loopId)) {
        continue
      }
      const existing = target.completedLoopChildIds?.[loopId] ?? []
      const merged = [...existing]
      for (const id of ids) {
        if (!merged.includes(id)) {
          merged.push(id)
        }
      }
      target.completedLoopChildIds = { ...target.completedLoopChildIds, [loopId]: merged }
    }
  }
  if (initial.completedLoopChildIds && target.completedLoopChildIds) {
    for (const loopId of Object.keys(initial.completedLoopChildIds)) {
      if (isSafeParallelKey(loopId) && !(branch.completedLoopChildIds && Object.hasOwn(branch.completedLoopChildIds, loopId))) {
        delete target.completedLoopChildIds[loopId]
      }
    }
  }
  for (const [k, v] of Object.entries(branch.loopIterations)) {
    if (
      isSafeParallelKey(k) &&
      (!Object.hasOwn(initial.loopIterations, k) || initial.loopIterations[k] !== v)
    ) {
      target.loopIterations[k] = v
    }
  }
  for (const k of Object.keys(initial.loopIterations)) {
    if (isSafeParallelKey(k) && !Object.hasOwn(branch.loopIterations, k)) {
      delete target.loopIterations[k]
    }
  }
  if (branch.loopExtraIterations) {
    for (const [k, v] of Object.entries(branch.loopExtraIterations)) {
      if (isSafeParallelKey(k) && initial.loopExtraIterations?.[k] !== v) {
        target.loopExtraIterations = { ...target.loopExtraIterations, [k]: v }
      }
    }
  }
  if (initial.loopExtraIterations && target.loopExtraIterations) {
    for (const k of Object.keys(initial.loopExtraIterations)) {
      if (isSafeParallelKey(k) && !(branch.loopExtraIterations && Object.hasOwn(branch.loopExtraIterations, k))) {
        delete target.loopExtraIterations[k]
      }
    }
  }
  if (branch.branchChoices) {
    for (const [k, v] of Object.entries(branch.branchChoices)) {
      if (isSafeParallelKey(k) && initial.branchChoices?.[k] !== v) {
        target.branchChoices = { ...target.branchChoices, [k]: v }
      }
    }
  }
  if (branch.pendingSubpipelineRunIds) {
    for (const [k, v] of Object.entries(branch.pendingSubpipelineRunIds)) {
      if (isSafeParallelKey(k) && initial.pendingSubpipelineRunIds?.[k] !== v) {
        target.pendingSubpipelineRunIds = { ...target.pendingSubpipelineRunIds, [k]: v }
      }
    }
  }
  if (copyControlFields) {
    target.activeNodeId = branch.activeNodeId
    target.pendingGateStepExecId = branch.pendingGateStepExecId
    target.pendingGateNodeId = branch.pendingGateNodeId
    target.pendingApprovalTimeoutAt = branch.pendingApprovalTimeoutAt
    target.escalatedLoopNodeId = branch.escalatedLoopNodeId
    if (branch.lastFeedback !== initial.lastFeedback) {
      target.lastFeedback = branch.lastFeedback
    }
    if (branch.lastUngroundedTexts !== initial.lastUngroundedTexts) {
      target.lastUngroundedTexts = branch.lastUngroundedTexts
    }
  }
}
