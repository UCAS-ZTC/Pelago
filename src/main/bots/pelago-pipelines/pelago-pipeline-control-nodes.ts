// Parallel fan-out/join AST executor for PelagoPipelineEngine (re-exports executeLoopNode).
import type {
  PelagoPipelineNode,
  PelagoPipelineParallelNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { markPipelineNodeCompleted } from './pelago-pipeline-branch-node'
import { aggregateVerificationSummaries } from './pelago-pipeline-gates'
import {
  computeMergedParallelState,
  isSafeParallelKey,
  mergeBranchCursorDelta,
  restoreSkippedBranchResult,
  type ParallelBranchResult
} from './pelago-pipeline-parallel-merge'
import {
  PipelineLoopBounceSignal,
  PipelinePauseSignal,
  type PipelineNodeExecutorDeps,
  type PipelineNodeRuntimeState
} from './pelago-pipeline-signals'

export { executeLoopNode } from './pelago-pipeline-loop-node'

export type RunChildNodeFn = (
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineNode,
  inLoop: boolean
) => Promise<void>

export async function executeParallelNode(
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineParallelNode,
  inLoop: boolean,
  now: () => number,
  runChild: RunChildNodeFn
): Promise<void> {
  const maxConc = Math.max(1, Math.min(node.branches.length, node.maxConcurrency ?? 4))
  const joinPolicy = node.joinPolicy ?? 'all'
  const initialState = structuredClone(ctx.run.state)
  const initialStateKeys = new Set(Object.keys(initialState))
  const initialSteps = { ...ctx.stepsById }
  const initialCursor = structuredClone(ctx.run.cursor)
  const initialArtifactIds = [...ctx.run.artifactIds]
  const initialCostUsd = ctx.run.totalCostUsd
  const results: (ParallelBranchResult | undefined)[] = Array.from({ length: node.branches.length })

  const groupController = new AbortController()
  const onParentAbort = () => groupController.abort(ctx.signal.reason)
  if (ctx.signal.aborted) {
    groupController.abort(ctx.signal.reason)
  } else {
    ctx.signal.addEventListener('abort', onParentAbort, { once: true })
  }

  let cursorIdx = 0
  const runWorker = async (): Promise<void> => {
    while (!groupController.signal.aborted) {
      const branchIdx = cursorIdx
      if (branchIdx >= node.branches.length) {
        break
      }
      cursorIdx += 1
      const branch = node.branches[branchIdx]!
      const branchCtx: PipelineNodeRuntimeState = {
        ...ctx,
        run: {
          ...ctx.run,
          state: structuredClone(initialState),
          cursor: structuredClone(initialCursor),
          artifactIds: [...initialArtifactIds],
          totalCostUsd: initialCostUsd
        },
        stepsById: { ...initialSteps },
        lastOutput: null,
        lastArtifactIds: [],
        lastVerification: null,
        signal: groupController.signal
      }
      const branchDeps: PipelineNodeExecutorDeps = {
        ...deps,
        persistRunProgress: async () => undefined
      }
      try {
        await runChild(branchDeps, branchCtx, branch, inLoop)
        const restored =
          branchCtx.lastOutput === null && branchCtx.lastArtifactIds.length === 0
            ? restoreSkippedBranchResult(branchCtx, branch)
            : null
        const existingOut = Object.hasOwn(branchCtx.stepsById, branch.id)
          ? branchCtx.stepsById[branch.id]
          : undefined
        const resolvedOutput = branchCtx.lastOutput ?? existingOut ?? restored?.output ?? {}
        const artifactIds =
          branchCtx.lastArtifactIds.length > 0
            ? [...branchCtx.lastArtifactIds]
            : [...(restored?.artifactIds ?? [])]
        results[branchIdx] = {
          branchId: branch.id,
          branchCtx,
          status: 'completed',
          resolvedOutput,
          artifactIds,
          verification: branchCtx.lastVerification ?? restored?.verification ?? null,
          deltaCost: Math.max(0, branchCtx.run.totalCostUsd - initialCostUsd)
        }
      } catch (err) {
        const deltaCost = Math.max(0, branchCtx.run.totalCostUsd - initialCostUsd)
        if (err instanceof PipelinePauseSignal || err instanceof PipelineLoopBounceSignal) {
          results[branchIdx] = {
            branchId: branch.id,
            branchCtx,
            status: err instanceof PipelinePauseSignal ? 'paused' : 'bounced',
            resolvedOutput: {},
            artifactIds: [],
            verification: null,
            controlSignal: err,
            deltaCost
          }
          if (!groupController.signal.aborted) {
            groupController.abort(err)
          }
          return
        }
        const errorObj = err instanceof Error ? err : new Error(String(err))
        results[branchIdx] = {
          branchId: branch.id,
          branchCtx,
          status: 'failed',
          resolvedOutput: { error: errorObj.message },
          artifactIds: [],
          verification: null,
          error: errorObj,
          deltaCost
        }
        if (joinPolicy === 'all') {
          groupController.abort(errorObj)
          return
        }
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: maxConc }, () => runWorker()))
  } finally {
    ctx.signal.removeEventListener('abort', onParentAbort)
  }

  const errors: Error[] = []
  let controlSignal: PipelinePauseSignal | PipelineLoopBounceSignal | null = null
  for (const res of results) {
    if (!res) {
      continue
    }
    if (res.controlSignal && !controlSignal) {
      controlSignal = res.controlSignal
    }
    if (res.error) {
      errors.push(res.error)
    }
  }

  // Validate merged state deterministically BEFORE mutating ctx.stepsById or ctx.run.state.
  const willSettleNormally = !controlSignal && !(errors.length > 0 && joinPolicy === 'all')
  const validatedNextState = willSettleNormally
    ? computeMergedParallelState(initialState, initialStateKeys, results)
    : null

  const branchOutputs: Record<string, unknown> = {}
  const branchArtifactIds: string[] = []
  const branchVerifications: PelagoVerificationSummary[] = []
  for (const res of results) {
    if (!res) {
      continue
    }
    if (res.deltaCost > 0) {
      ctx.run.totalCostUsd = Number((ctx.run.totalCostUsd + res.deltaCost).toFixed(6))
    }
    for (const aid of res.branchCtx.run.artifactIds) {
      if (!ctx.run.artifactIds.includes(aid)) {
        ctx.run.artifactIds.push(aid)
      }
    }
    mergeBranchCursorDelta(
      ctx.run.cursor,
      initialCursor,
      res.branchCtx.run.cursor,
      Boolean(controlSignal) && res.controlSignal === controlSignal
    )
    if (res.status === 'completed') {
      branchOutputs[res.branchId] = res.resolvedOutput
      for (const [stepId, stepVal] of Object.entries(res.branchCtx.stepsById)) {
        if (!isSafeParallelKey(stepId)) {
          continue
        }
        if (!Object.hasOwn(initialSteps, stepId) || stepVal !== initialSteps[stepId]) {
          ctx.stepsById[stepId] = stepVal
        }
      }
      ctx.stepsById[res.branchId] = res.resolvedOutput
      for (const aid of res.artifactIds) {
        if (!branchArtifactIds.includes(aid)) {
          branchArtifactIds.push(aid)
        }
      }
      if (res.verification) {
        branchVerifications.push(res.verification)
      }
    } else if (res.status === 'failed') {
      branchOutputs[res.branchId] = res.resolvedOutput
      ctx.stepsById[res.branchId] = res.resolvedOutput
    }
  }
  if (validatedNextState) {
    ctx.run.state = validatedNextState
  }

  if (controlSignal) {
    try {
      ctx.run.state = computeMergedParallelState(initialState, initialStateKeys, results)
    } catch {
      // Preserve initial state if completed branch deltas exceeded budget during a pause.
    }
    await deps.persistRunProgress(ctx.run)
    throw controlSignal
  }
  if (errors.length > 0 && joinPolicy === 'all') {
    await deps.persistRunProgress(ctx.run)
    throw errors[0]
  }

  const mergedOutput: Record<string, unknown> = {
    branches: branchOutputs,
    completedBranches: node.branches.length - errors.length,
    totalBranches: node.branches.length,
    failedBranches: errors.length,
    ok: errors.length === 0
  }
  ctx.stepsById[node.id] = mergedOutput
  ctx.lastOutput = mergedOutput
  ctx.lastArtifactIds = branchArtifactIds
  ctx.lastVerification = aggregateVerificationSummaries(branchVerifications)
  ctx.run.cursor.lastAgentOutput = mergedOutput
  ctx.run.cursor.lastAgentArtifactIds = [...branchArtifactIds]
  if (ctx.lastVerification !== null || branchArtifactIds.length > 0) {
    ctx.run.cursor.lastAgentVerification = ctx.lastVerification
  }
  markPipelineNodeCompleted(ctx, node.id, inLoop)
  ctx.run.updatedAt = now()
  await deps.persistRunProgress(ctx.run)
}
