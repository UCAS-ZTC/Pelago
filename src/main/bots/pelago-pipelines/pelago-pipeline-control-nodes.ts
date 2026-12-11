// Parallel fan-out/join and bounded Maker-Checker Loop AST executors for PelagoPipelineEngine.
import {
  PELAGO_PIPELINE_MAX_STATE_BYTES,
  type PelagoPipelineLoopNode,
  type PelagoPipelineNode,
  type PelagoPipelineParallelNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  evaluateJsonCondition,
  hasForbiddenJsonKey
} from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { aggregateVerificationSummaries } from './pelago-pipeline-gates'
import {
  PipelineLoopBounceSignal,
  PipelinePauseSignal,
  buildPipelineEvalRoot,
  type PipelineNodeExecutorDeps,
  type PipelineNodeRuntimeState
} from './pelago-pipeline-node-executor'

export type RunChildNodeFn = (
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineNode,
  inLoop: boolean
) => Promise<void>

function markLoopChildDone(ctx: PipelineNodeRuntimeState, nodeId: string): void {
  if (!ctx.loopContext) {
    return
  }
  const loopId = ctx.loopContext.loopNodeId
  const list = ctx.run.cursor.completedLoopChildIds?.[loopId] ?? []
  if (!list.includes(nodeId)) {
    ctx.run.cursor.completedLoopChildIds = {
      ...ctx.run.cursor.completedLoopChildIds,
      [loopId]: [...list, nodeId]
    }
  }
}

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
  const errors: Error[] = []
  const branchOutputs: Record<string, unknown> = {}
  const branchStateDeltas: Record<string, unknown>[] = []
  const branchArtifactIds: string[] = []
  const branchVerifications: PelagoVerificationSummary[] = []
  let controlSignal: PipelinePauseSignal | PipelineLoopBounceSignal | null = null

  const groupController = new AbortController()
  const onParentAbort = () => groupController.abort(ctx.signal.reason)
  if (ctx.signal.aborted) {
    groupController.abort(ctx.signal.reason)
  } else {
    ctx.signal.addEventListener('abort', onParentAbort, { once: true })
  }

  let cursorIdx = 0
  const runWorker = async (): Promise<void> => {
    while (cursorIdx < node.branches.length && !groupController.signal.aborted) {
      const idx = cursorIdx
      cursorIdx += 1
      const branch = node.branches[idx]
      if (!branch) {
        continue
      }
      const baselineKeys = new Set(Object.keys(ctx.run.state))
      const isolatedState = structuredClone(ctx.run.state)
      const branchCtx: PipelineNodeRuntimeState = {
        ...ctx,
        run: { ...ctx.run, state: isolatedState },
        stepsById: { ...ctx.stepsById },
        lastArtifactIds: [...ctx.lastArtifactIds],
        signal: groupController.signal
      }
      try {
        await runChild(deps, branchCtx, branch, inLoop)
        branchOutputs[branch.id] = branchCtx.lastOutput ?? branchCtx.stepsById[branch.id] ?? {}
        const delta: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(branchCtx.run.state)) {
          if (!baselineKeys.has(k) || JSON.stringify(v) !== JSON.stringify(ctx.run.state[k])) {
            delta[k] = v
          }
        }
        branchStateDeltas.push(delta)
        for (const aid of branchCtx.lastArtifactIds) {
          if (!branchArtifactIds.includes(aid)) {
            branchArtifactIds.push(aid)
          }
        }
        if (branchCtx.lastVerification) {
          branchVerifications.push(branchCtx.lastVerification)
        }
      } catch (err) {
        if (err instanceof PipelinePauseSignal || err instanceof PipelineLoopBounceSignal) {
          if (!controlSignal) {
            controlSignal = err
            groupController.abort(err)
          }
          return
        }
        const errorObj = err instanceof Error ? err : new Error(String(err))
        errors.push(errorObj)
        branchOutputs[branch.id] = { error: errorObj.message }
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

  if (controlSignal) {
    throw controlSignal
  }
  if (errors.length > 0 && joinPolicy === 'all') {
    throw errors[0]
  }
  const mergedState: Record<string, unknown> = { ...ctx.run.state }
  for (const delta of branchStateDeltas) {
    Object.assign(mergedState, delta)
  }
  if (
    hasForbiddenJsonKey(mergedState) ||
    Buffer.byteLength(JSON.stringify(mergedState), 'utf8') > PELAGO_PIPELINE_MAX_STATE_BYTES
  ) {
    throw new Error('Merged parallel branch state exceeded safety or byte budget.')
  }
  ctx.run.state = mergedState

  const completedBranches = node.branches.length - errors.length
  const mergedOutput: Record<string, unknown> = {
    branches: branchOutputs,
    completedBranches,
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
  ctx.run.cursor.lastAgentVerification = ctx.lastVerification
  if (!inLoop) {
    if (!ctx.run.cursor.completedNodeIds.includes(node.id)) {
      ctx.run.cursor.completedNodeIds.push(node.id)
    }
  } else {
    markLoopChildDone(ctx, node.id)
  }
  ctx.run.updatedAt = now()
  await deps.persistRunProgress(ctx.run)
}

export async function executeLoopNode(
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineLoopNode,
  now: () => number,
  runChild: RunChildNodeFn
): Promise<void> {
  if (ctx.run.cursor.escalatedLoopNodeId === node.id) {
    ctx.run.cursor.escalatedLoopNodeId = null
    if (!ctx.run.cursor.completedNodeIds.includes(node.id)) {
      ctx.run.cursor.completedNodeIds.push(node.id)
    }
    ctx.run.cursor.lastFeedback = null
    ctx.run.cursor.lastUngroundedTexts = []
    if (ctx.run.cursor.completedLoopChildIds) {
      delete ctx.run.cursor.completedLoopChildIds[node.id]
    }
    ctx.run.updatedAt = now()
    await deps.persistRunProgress(ctx.run)
    return
  }

  const startIter = Math.max(1, ctx.run.cursor.loopIterations[node.id] ?? 1)
  let feedback = ctx.run.cursor.lastFeedback ?? ''
  let ungroundedTexts = ctx.run.cursor.lastUngroundedTexts ?? []
  const prevLoop = ctx.loopContext

  try {
    for (let iter = startIter; iter <= node.maxIterations; iter += 1) {
      const isFreshIteration = iter > startIter || !ctx.run.cursor.completedLoopChildIds?.[node.id]
      if (isFreshIteration) {
        ctx.run.cursor.completedLoopChildIds = {
          ...ctx.run.cursor.completedLoopChildIds,
          [node.id]: []
        }
      }
      ctx.run.cursor.loopIterations[node.id] = iter
      ctx.loopContext = {
        loopNodeId: node.id,
        iteration: iter,
        maxIterations: node.maxIterations,
        feedback: node.injectFeedback === false ? '' : feedback,
        ungroundedTexts: node.injectFeedback === false ? [] : ungroundedTexts
      }
      let bounced = false
      for (const child of node.body) {
        const doneChildren = ctx.run.cursor.completedLoopChildIds?.[node.id] ?? []
        if (doneChildren.includes(child.id)) {
          continue
        }
        try {
          await runChild(deps, ctx, child, true)
        } catch (err) {
          if (err instanceof PipelineLoopBounceSignal) {
            bounced = true
            feedback = err.feedback
            ungroundedTexts = err.ungroundedTexts
            ctx.run.cursor.lastFeedback = feedback
            ctx.run.cursor.lastUngroundedTexts = ungroundedTexts
            ctx.run.cursor.completedLoopChildIds = {
              ...ctx.run.cursor.completedLoopChildIds,
              [node.id]: []
            }
            await deps.appendTrajectory({
              runId: ctx.run.runId,
              nodeId: node.id,
              iteration: iter,
              kind: 'loop_rework',
              summary:
                iter < node.maxIterations
                  ? `Loop "${node.title}" iter ${iter}/${node.maxIterations} bounced -> retrying with 0-token feedback`
                  : `Loop "${node.title}" exhausted ${node.maxIterations}/${node.maxIterations} iterations`,
              data: { feedback, ungroundedTexts }
            })
            break
          }
          throw err
        }
      }

      if (!bounced) {
        const exitMet = node.exitWhen
          ? evaluateJsonCondition(node.exitWhen, buildPipelineEvalRoot(ctx))
          : true
        if (exitMet) {
          if (!ctx.run.cursor.completedNodeIds.includes(node.id)) {
            ctx.run.cursor.completedNodeIds.push(node.id)
          }
          ctx.run.cursor.lastFeedback = null
          ctx.run.cursor.lastUngroundedTexts = []
          if (ctx.run.cursor.completedLoopChildIds) {
            delete ctx.run.cursor.completedLoopChildIds[node.id]
          }
          ctx.run.updatedAt = now()
          await deps.persistRunProgress(ctx.run)
          return
        }
        feedback = `Loop exit condition not yet satisfied after iteration ${iter}.`
      }

      if (iter === node.maxIterations) {
        if (node.onExhausted === 'accept_last') {
          if (!ctx.run.cursor.completedNodeIds.includes(node.id)) {
            ctx.run.cursor.completedNodeIds.push(node.id)
          }
          ctx.run.cursor.lastFeedback = null
          ctx.run.cursor.lastUngroundedTexts = []
          if (ctx.run.cursor.completedLoopChildIds) {
            delete ctx.run.cursor.completedLoopChildIds[node.id]
          }
          ctx.run.updatedAt = now()
          await deps.persistRunProgress(ctx.run)
          return
        }
        if (node.onExhausted === 'escalate') {
          ctx.run.cursor.escalatedLoopNodeId = node.id
          await deps.persistRunProgress(ctx.run)
          throw new PipelinePauseSignal(
            'gate_escalated',
            undefined,
            `${node.title} exhausted ${node.maxIterations} revisions`,
            feedback || 'Maker-Checker loop exhausted max revisions and needs owner review.'
          )
        }
        throw new Error(
          `Loop "${node.title}" exhausted ${node.maxIterations} iterations: ${feedback}`
        )
      }
    }
  } finally {
    ctx.loopContext = prevLoop
  }
}
