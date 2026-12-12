// Bounded Maker-Checker Loop AST executor for PelagoPipelineEngine.
import type { PelagoPipelineLoopNode } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { evaluateJsonCondition } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import {
  clearDescendantLoopTransientState,
  markPipelineNodeCompleted
} from './pelago-pipeline-branch-node'
import type { RunChildNodeFn } from './pelago-pipeline-control-nodes'
import {
  PipelineLoopBounceSignal,
  PipelinePauseSignal,
  buildPipelineEvalRoot,
  type PipelineNodeExecutorDeps,
  type PipelineNodeRuntimeState
} from './pelago-pipeline-signals'

function readOwnLoopList(map: Record<string, string[]> | undefined, key: string): string[] {
  return map && Object.hasOwn(map, key) ? (map[key] ?? []) : []
}

function readOwnLoopIter(map: Record<string, number>, key: string): number {
  const val = Object.hasOwn(map, key) ? map[key] : undefined
  return typeof val === 'number' && Number.isFinite(val) ? Math.max(1, Math.floor(val)) : 1
}

function finalizeLoopCursor(
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineLoopNode,
  inLoop: boolean
): void {
  markPipelineNodeCompleted(ctx, node.id, inLoop)
  ctx.run.cursor.lastFeedback = null
  ctx.run.cursor.lastUngroundedTexts = []
  if (Object.hasOwn(ctx.run.cursor.loopIterations, node.id)) {
    delete ctx.run.cursor.loopIterations[node.id]
  }
  if (
    ctx.run.cursor.completedLoopChildIds &&
    Object.hasOwn(ctx.run.cursor.completedLoopChildIds, node.id)
  ) {
    delete ctx.run.cursor.completedLoopChildIds[node.id]
  }
  for (const child of node.body) {
    clearDescendantLoopTransientState(
      child,
      ctx.run.cursor.branchChoices,
      ctx.run.cursor.pendingSubpipelineRunIds
    )
  }
}

export async function executeLoopNode(
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineLoopNode,
  inLoop: boolean,
  now: () => number,
  runChild: RunChildNodeFn
): Promise<void> {
  if (ctx.run.cursor.escalatedLoopNodeId === node.id) {
    ctx.run.cursor.escalatedLoopNodeId = null
    finalizeLoopCursor(ctx, node, inLoop)
    ctx.run.updatedAt = now()
    await deps.persistRunProgress(ctx.run)
    return
  }

  const startIter = readOwnLoopIter(ctx.run.cursor.loopIterations, node.id)
  let feedback = ctx.run.cursor.lastFeedback ?? ''
  let ungroundedTexts = ctx.run.cursor.lastUngroundedTexts ?? []
  const prevLoop = ctx.loopContext

  try {
    for (let iter = startIter; iter <= node.maxIterations; iter += 1) {
      const hasSavedChildren = Boolean(
        ctx.run.cursor.completedLoopChildIds &&
        Object.hasOwn(ctx.run.cursor.completedLoopChildIds, node.id)
      )
      if (iter > startIter || !hasSavedChildren) {
        ctx.run.cursor.completedLoopChildIds = {
          ...ctx.run.cursor.completedLoopChildIds,
          [node.id]: []
        }
        for (const child of node.body) {
          clearDescendantLoopTransientState(
            child,
            ctx.run.cursor.branchChoices,
            ctx.run.cursor.pendingSubpipelineRunIds
          )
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
        if (readOwnLoopList(ctx.run.cursor.completedLoopChildIds, node.id).includes(child.id)) {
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
            for (const bodyChild of node.body) {
              clearDescendantLoopTransientState(
                bodyChild,
                ctx.run.cursor.branchChoices,
                ctx.run.cursor.pendingSubpipelineRunIds
              )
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
          ctx.loopContext = prevLoop
          finalizeLoopCursor(ctx, node, inLoop)
          ctx.run.updatedAt = now()
          await deps.persistRunProgress(ctx.run)
          return
        }
        feedback = `Loop exit condition not yet satisfied after iteration ${iter}.`
      }

      if (iter === node.maxIterations) {
        if (node.onExhausted === 'accept_last') {
          ctx.loopContext = prevLoop
          finalizeLoopCursor(ctx, node, inLoop)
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
