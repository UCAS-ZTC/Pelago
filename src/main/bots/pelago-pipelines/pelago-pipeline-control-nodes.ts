// Parallel fan-out/join AST executor for PelagoPipelineEngine (re-exports executeLoopNode).
import {
  PELAGO_PIPELINE_MAX_STATE_BYTES,
  type PelagoPipelineCursor,
  type PelagoPipelineNode,
  type PelagoPipelineParallelNode,
  type PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { markPipelineNodeCompleted } from './pelago-pipeline-branch-node'
import { aggregateVerificationSummaries } from './pelago-pipeline-gates'
import {
  buildParallelStepExecution,
  computeMergedParallelState,
  isParallelBranchCompleted,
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

type ParallelBranchCheckpoint = {
  cursor: PelagoPipelineCursor
  state: Record<string, unknown>
  artifactIds: string[]
  totalCostUsd: number
}

function countCompletedNodes(cursor: PelagoPipelineCursor): number {
  let count = cursor.completedNodeIds.length
  if (cursor.completedLoopChildIds) {
    for (const ids of Object.values(cursor.completedLoopChildIds)) { count += ids.length }
  }
  return count
}

function buildCheckpointedParallelRun(
  baseRun: PelagoPipelineRun,
  initial: { state: Record<string, unknown>; keys: ReadonlySet<string>; cursor: PelagoPipelineCursor; artifactIds: readonly string[]; costUsd: number },
  branchCount: number,
  snapshots: ReadonlyMap<number, ParallelBranchCheckpoint>,
  updatedAt: number
): PelagoPipelineRun {
  const cursor = structuredClone(initial.cursor)
  const state: Record<string, unknown> = structuredClone(initial.state)
  const artifactIds = [...initial.artifactIds]
  let totalCostUsd = initial.costUsd
  const claimedKeys = new Set<string>()
  const conflictedKeys = new Set<string>()
  const pendingPatches = new Map<string, unknown>()
  for (let idx = 0; idx < branchCount; idx += 1) {
    const snap = snapshots.get(idx)
    if (!snap) { continue }
    const deltaCost = Math.max(0, snap.totalCostUsd - initial.costUsd)
    if (deltaCost > 0) { totalCostUsd = Number((totalCostUsd + deltaCost).toFixed(6)) }
    for (const aid of snap.artifactIds) { if (!artifactIds.includes(aid)) { artifactIds.push(aid) } }
    mergeBranchCursorDelta(cursor, initial.cursor, snap.cursor, false)
    for (const [k, v] of Object.entries(snap.state)) {
      if (!isSafeParallelKey(k)) { continue }
      if (initial.keys.has(k) && JSON.stringify(v) === JSON.stringify(initial.state[k])) { continue }
      if (claimedKeys.has(k)) { conflictedKeys.add(k); pendingPatches.delete(k) }
      else if (!conflictedKeys.has(k)) { claimedKeys.add(k); pendingPatches.set(k, v) }
    }
  }
  for (const [k, v] of pendingPatches) { state[k] = v }
  const safeState =
    !hasForbiddenJsonKey(state) && Buffer.byteLength(JSON.stringify(state), 'utf8') <= PELAGO_PIPELINE_MAX_STATE_BYTES
      ? state
      : structuredClone(initial.state)
  return { ...baseRun, state: safeState, cursor, artifactIds, totalCostUsd, updatedAt }
}

export async function executeParallelNode(
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineParallelNode,
  inLoop: boolean,
  now: () => number,
  runChild: RunChildNodeFn
): Promise<void> {
  const parallelStartedAt = now()
  let maxChildFinishedAt = parallelStartedAt
  const maxConc = Math.max(1, Math.min(node.branches.length, node.maxConcurrency ?? 4))
  const joinPolicy = node.joinPolicy ?? 'all'
  const initialState = structuredClone(ctx.run.state)
  const initialStateKeys = new Set(Object.keys(initialState))
  const initialSteps = { ...ctx.stepsById }
  const initialCursor = structuredClone(ctx.run.cursor)
  const initialCompletedCount = countCompletedNodes(initialCursor)
  const initialArtifactIds = [...ctx.run.artifactIds]
  const initialCostUsd = ctx.run.totalCostUsd
  const initialSnap = { state: initialState, keys: initialStateKeys, cursor: initialCursor, artifactIds: initialArtifactIds, costUsd: initialCostUsd }
  const results: (ParallelBranchResult | undefined)[] = Array.from({ length: node.branches.length })
  const branchCheckpoints = new Map<number, ParallelBranchCheckpoint>()
  let checkpointChain: Promise<void> = Promise.resolve()

  const scheduleIncrementalCheckpoint = (branchIdx: number, branchRun: PelagoPipelineRun): Promise<void> => {
    branchCheckpoints.set(branchIdx, {
      cursor: structuredClone(branchRun.cursor),
      state: structuredClone(branchRun.state),
      artifactIds: [...branchRun.artifactIds],
      totalCostUsd: branchRun.totalCostUsd
    })
    checkpointChain = checkpointChain.catch(() => undefined).then(async () => {
      await deps.persistRunProgress(buildCheckpointedParallelRun(ctx.run, initialSnap, node.branches.length, branchCheckpoints, now()))
    })
    return checkpointChain
  }

  const groupController = new AbortController()
  const onParentAbort = () => groupController.abort(ctx.signal.reason)
  if (ctx.signal.aborted) { groupController.abort(ctx.signal.reason) }
  else { ctx.signal.addEventListener('abort', onParentAbort, { once: true }) }

  let cursorIdx = 0
  const runWorker = async (): Promise<void> => {
    while (!groupController.signal.aborted) {
      const branchIdx = cursorIdx
      if (branchIdx >= node.branches.length) { break }
      cursorIdx += 1
      const branch = node.branches[branchIdx]!
      const skippedBeforeRun = isParallelBranchCompleted(ctx, branch, inLoop)
      const initialLastOutput = ctx.lastOutput ? structuredClone(ctx.lastOutput) : null
      const branchInitArtifactIds = [...ctx.lastArtifactIds]
      const initialLastVerification = ctx.lastVerification ? structuredClone(ctx.lastVerification) : null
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
        lastOutput: initialLastOutput,
        lastArtifactIds: branchInitArtifactIds,
        lastVerification: initialLastVerification,
        signal: groupController.signal
      }
      let lastPersistedBranchCount = initialCompletedCount
      const branchDeps: PipelineNodeExecutorDeps = {
        ...deps,
        persistRunProgress: async (branchRun) => {
          const doneCount = countCompletedNodes(branchRun.cursor)
          if (doneCount <= lastPersistedBranchCount) { return }
          lastPersistedBranchCount = doneCount
          await scheduleIncrementalCheckpoint(branchIdx, branchRun)
        }
      }
      try {
        await runChild(branchDeps, branchCtx, branch, inLoop)
        maxChildFinishedAt = Math.max(maxChildFinishedAt, now())
        if (!skippedBeforeRun && countCompletedNodes(branchCtx.run.cursor) > lastPersistedBranchCount) {
          lastPersistedBranchCount = countCompletedNodes(branchCtx.run.cursor)
          await scheduleIncrementalCheckpoint(branchIdx, branchCtx.run)
        }
        const branchProducedOutput = branchCtx.lastOutput !== initialLastOutput
        const branchUpdatedArtifacts = branchCtx.lastArtifactIds !== branchInitArtifactIds
        const branchUpdatedVerification = branchCtx.lastVerification !== initialLastVerification
        const restored = skippedBeforeRun || (!branchProducedOutput && !branchUpdatedArtifacts) ? restoreSkippedBranchResult(branchCtx, branch) : null
        const existingOut = Object.hasOwn(branchCtx.stepsById, branch.id) ? branchCtx.stepsById[branch.id] : undefined
        const resolvedOutput = (branchProducedOutput ? branchCtx.lastOutput : undefined) ?? existingOut ?? restored?.output ?? {}
        const artifactIds = branchUpdatedArtifacts ? [...branchCtx.lastArtifactIds] : [...(restored?.artifactIds ?? [])]
        const verification = branchProducedOutput || branchUpdatedArtifacts || branchUpdatedVerification ? branchCtx.lastVerification : (restored?.verification ?? null)
        results[branchIdx] = {
          branchId: branch.id, branchCtx, status: 'completed', resolvedOutput, artifactIds, verification,
          deltaCost: Math.max(0, branchCtx.run.totalCostUsd - initialCostUsd)
        }
      } catch (err) {
        maxChildFinishedAt = Math.max(maxChildFinishedAt, now())
        const deltaCost = Math.max(0, branchCtx.run.totalCostUsd - initialCostUsd)
        const pauseFromAbort = ctx.signal.aborted && ctx.signal.reason instanceof PipelinePauseSignal ? ctx.signal.reason : null
        const ctrlErr = err instanceof PipelinePauseSignal || err instanceof PipelineLoopBounceSignal ? err : pauseFromAbort
        if (ctrlErr) {
          results[branchIdx] = {
            branchId: branch.id, branchCtx, status: ctrlErr instanceof PipelinePauseSignal ? 'paused' : 'bounced',
            resolvedOutput: {}, artifactIds: [], verification: null, controlSignal: ctrlErr, deltaCost
          }
          if (!groupController.signal.aborted) { groupController.abort(ctrlErr) }
          return
        }
        const errorObj = err instanceof Error ? err : new Error(String(err))
        results[branchIdx] = {
          branchId: branch.id, branchCtx, status: 'failed', resolvedOutput: { error: errorObj.message },
          artifactIds: [], verification: null, error: errorObj, deltaCost
        }
        if (joinPolicy === 'all') { groupController.abort(errorObj); return }
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: maxConc }, () => runWorker()))
    await checkpointChain.catch(() => undefined)
  } finally {
    ctx.signal.removeEventListener('abort', onParentAbort)
  }

  const errors: Error[] = []
  let controlSignal: PipelinePauseSignal | PipelineLoopBounceSignal | null = null
  for (const res of results) {
    if (!res) { continue }
    if (res.controlSignal && !controlSignal) { controlSignal = res.controlSignal }
    if (res.error) { errors.push(res.error) }
  }
  if (!controlSignal && ctx.signal.aborted && ctx.signal.reason instanceof PipelinePauseSignal) { controlSignal = ctx.signal.reason }

  // Validate merged state deterministically BEFORE mutating ctx.stepsById or ctx.run.state.
  const willSettleNormally = !controlSignal && !(errors.length > 0 && joinPolicy === 'all')
  const validatedNextState = willSettleNormally ? computeMergedParallelState(initialState, initialStateKeys, results) : null
  const branchOutputs: Record<string, unknown> = {}
  const branchArtifactIds: string[] = []
  const branchVerifications: PelagoVerificationSummary[] = []
  for (const res of results) {
    if (!res) { continue }
    if (res.deltaCost > 0) { ctx.run.totalCostUsd = Number((ctx.run.totalCostUsd + res.deltaCost).toFixed(6)) }
    for (const aid of res.branchCtx.run.artifactIds) { if (!ctx.run.artifactIds.includes(aid)) { ctx.run.artifactIds.push(aid) } }
    mergeBranchCursorDelta(ctx.run.cursor, initialCursor, res.branchCtx.run.cursor, Boolean(controlSignal) && res.controlSignal === controlSignal)
    if (res.status === 'completed') {
      branchOutputs[res.branchId] = res.resolvedOutput
      for (const [stepId, stepVal] of Object.entries(res.branchCtx.stepsById)) {
        if (isSafeParallelKey(stepId) && (!Object.hasOwn(initialSteps, stepId) || stepVal !== initialSteps[stepId])) {
          ctx.stepsById[stepId] = stepVal
        }
      }
      ctx.stepsById[res.branchId] = res.resolvedOutput
      for (const aid of res.artifactIds) { if (!branchArtifactIds.includes(aid)) { branchArtifactIds.push(aid) } }
      if (res.verification) { branchVerifications.push(res.verification) }
    } else if (res.status === 'failed') {
      branchOutputs[res.branchId] = res.resolvedOutput
      ctx.stepsById[res.branchId] = res.resolvedOutput
    }
  }
  if (validatedNextState) { ctx.run.state = validatedNextState }

  if (controlSignal || (errors.length > 0 && joinPolicy === 'all')) {
    try { ctx.run.state = computeMergedParallelState(initialState, initialStateKeys, results) } catch {}
    await deps.persistRunProgress(ctx.run)
    throw controlSignal ?? errors[0]
  }

  const mergedOutput: Record<string, unknown> = {
    branches: branchOutputs,
    completedBranches: node.branches.length - errors.length,
    totalBranches: node.branches.length,
    failedBranches: errors.length,
    ok: errors.length === 0
  }
  const finishedAt = Math.max(now(), maxChildFinishedAt)
  ctx.stepsById[node.id] = mergedOutput
  ctx.lastOutput = mergedOutput
  ctx.lastArtifactIds = branchArtifactIds
  ctx.lastVerification = aggregateVerificationSummaries(branchVerifications)
  ctx.run.cursor.lastAgentOutput = mergedOutput
  ctx.run.cursor.lastAgentArtifactIds = [...branchArtifactIds]
  if (ctx.lastVerification !== null || branchArtifactIds.length > 0) {
    ctx.run.cursor.lastAgentVerification = ctx.lastVerification
  }
  await deps.saveStep(buildParallelStepExecution({
    ctx, node, joinPolicy, mergedOutput, artifactIds: branchArtifactIds,
    verification: ctx.lastVerification, startedAt: finishedAt, finishedAt,
    durationMs: Math.max(0, finishedAt - parallelStartedAt)
  }))
  markPipelineNodeCompleted(ctx, node.id, inLoop)
  ctx.run.updatedAt = finishedAt
  await deps.persistRunProgress(ctx.run)
}
