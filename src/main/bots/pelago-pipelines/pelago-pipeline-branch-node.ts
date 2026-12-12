// 0-token conditional Branch AST executor & descendant cursor cleanup helpers.
import type {
  PelagoPipelineBranchNode,
  PelagoPipelineNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { evaluateJsonCondition } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import type { RunChildNodeFn } from './pelago-pipeline-control-nodes'
import {
  buildPipelineEvalRoot,
  type PipelineNodeExecutorDeps,
  type PipelineNodeRuntimeState
} from './pelago-pipeline-signals'

export function markPipelineNodeCompleted(
  ctx: PipelineNodeRuntimeState,
  nodeId: string,
  inLoop: boolean
): void {
  if (!inLoop) {
    if (!ctx.run.cursor.completedNodeIds.includes(nodeId)) {
      ctx.run.cursor.completedNodeIds.push(nodeId)
    }
    return
  }
  if (ctx.loopContext) {
    const loopId = ctx.loopContext.loopNodeId
    const existing = ctx.run.cursor.completedLoopChildIds
    const list = existing && Object.hasOwn(existing, loopId) ? (existing[loopId] ?? []) : []
    if (!list.includes(nodeId)) {
      ctx.run.cursor.completedLoopChildIds = {
        ...existing,
        [loopId]: [...list, nodeId]
      }
    }
  }
}

/** Clears transient per-iteration branch choices and subpipeline pointers under a node. */
export function clearDescendantLoopTransientState(
  node: PelagoPipelineNode,
  branchChoices: Record<string, 'then' | 'else'> | undefined,
  pendingSubpipelines: Record<string, string> | undefined
): void {
  if (node.kind === 'branch') {
    if (branchChoices && Object.hasOwn(branchChoices, node.id)) {
      delete branchChoices[node.id]
    }
    for (const child of node.thenSteps) {
      clearDescendantLoopTransientState(child, branchChoices, pendingSubpipelines)
    }
    for (const child of node.elseSteps ?? []) {
      clearDescendantLoopTransientState(child, branchChoices, pendingSubpipelines)
    }
    return
  }
  if (node.kind === 'subpipeline') {
    if (pendingSubpipelines && Object.hasOwn(pendingSubpipelines, node.id)) {
      delete pendingSubpipelines[node.id]
    }
    return
  }
  if (node.kind === 'sequence') {
    for (const child of node.steps) {
      clearDescendantLoopTransientState(child, branchChoices, pendingSubpipelines)
    }
    return
  }
  if (node.kind === 'parallel') {
    for (const child of node.branches) {
      clearDescendantLoopTransientState(child, branchChoices, pendingSubpipelines)
    }
    return
  }
  if (node.kind === 'loop') {
    for (const child of node.body) {
      clearDescendantLoopTransientState(child, branchChoices, pendingSubpipelines)
    }
  }
}

/** Evaluates a 0-token conditional branch and persists the chosen arm for deterministic resume. */
export async function executeBranchNode(
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineBranchNode,
  inLoop: boolean,
  now: () => number,
  runChild: RunChildNodeFn
): Promise<void> {
  const choices = ctx.run.cursor.branchChoices
  const existingChoice = choices && Object.hasOwn(choices, node.id) ? choices[node.id] : undefined
  let choice: 'then' | 'else'
  if (existingChoice === 'then' || existingChoice === 'else') {
    choice = existingChoice
  } else {
    const matched = evaluateJsonCondition(node.when, buildPipelineEvalRoot(ctx))
    choice = matched ? 'then' : 'else'
    ctx.run.cursor.branchChoices = {
      ...choices,
      [node.id]: choice
    }
    ctx.run.cursor.activeNodeId = node.id
    await deps.persistRunProgress(ctx.run)
    await deps.appendTrajectory({
      runId: ctx.run.runId,
      nodeId: node.id,
      iteration: ctx.loopContext?.iteration ?? 1,
      kind: 'branch_evaluated',
      summary: `${node.title}: condition ${matched ? 'TRUE -> then' : 'FALSE -> else'}`,
      data: { matched, branch: choice }
    })
  }

  const children = choice === 'then' ? node.thenSteps : (node.elseSteps ?? [])
  for (const child of children) {
    await runChild(deps, ctx, child, inLoop)
  }

  ctx.stepsById[node.id] = { matched: choice === 'then', branch: choice }
  if (ctx.run.cursor.branchChoices && Object.hasOwn(ctx.run.cursor.branchChoices, node.id)) {
    delete ctx.run.cursor.branchChoices[node.id]
  }
  markPipelineNodeCompleted(ctx, node.id, inLoop)
  ctx.run.updatedAt = now()
  await deps.persistRunProgress(ctx.run)
}
