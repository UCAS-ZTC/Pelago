// 0-token conditional Branch AST executor & descendant cursor cleanup helpers.
import { randomUUID } from 'node:crypto'
import type {
  PelagoPipelineBranchNode,
  PelagoPipelineNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { evaluatePipelineJsonCondition } from './pelago-pipeline-condition-eval'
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

/** Clears transient per-iteration branch choices, subpipeline pointers, and nested loop state under a node. */
export function clearDescendantLoopTransientState(
  node: PelagoPipelineNode,
  branchChoices: Record<string, 'then' | 'else'> | undefined,
  pendingSubpipelines: Record<string, string> | undefined,
  nestedLoops?: {
    loopIterations?: Record<string, number>
    loopExtraIterations?: Record<string, number>
    completedLoopChildIds?: Record<string, string[]>
    loopFeedbackById?: Record<string, { feedback: string; ungroundedTexts: string[] }>
  }
): void {
  if (node.kind === 'branch') {
    if (branchChoices && Object.hasOwn(branchChoices, node.id)) {
      delete branchChoices[node.id]
    }
    for (const child of node.thenSteps) {
      clearDescendantLoopTransientState(child, branchChoices, pendingSubpipelines, nestedLoops)
    }
    for (const child of node.elseSteps ?? []) {
      clearDescendantLoopTransientState(child, branchChoices, pendingSubpipelines, nestedLoops)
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
      clearDescendantLoopTransientState(child, branchChoices, pendingSubpipelines, nestedLoops)
    }
    return
  }
  if (node.kind === 'parallel') {
    for (const child of node.branches) {
      clearDescendantLoopTransientState(child, branchChoices, pendingSubpipelines, nestedLoops)
    }
    return
  }
  if (node.kind === 'loop') {
    if (nestedLoops?.loopIterations && Object.hasOwn(nestedLoops.loopIterations, node.id)) {
      delete nestedLoops.loopIterations[node.id]
    }
    if (
      nestedLoops?.loopExtraIterations &&
      Object.hasOwn(nestedLoops.loopExtraIterations, node.id)
    ) {
      delete nestedLoops.loopExtraIterations[node.id]
    }
    if (
      nestedLoops?.completedLoopChildIds &&
      Object.hasOwn(nestedLoops.completedLoopChildIds, node.id)
    ) {
      delete nestedLoops.completedLoopChildIds[node.id]
    }
    if (nestedLoops?.loopFeedbackById && Object.hasOwn(nestedLoops.loopFeedbackById, node.id)) {
      delete nestedLoops.loopFeedbackById[node.id]
    }
    for (const child of node.body) {
      clearDescendantLoopTransientState(child, branchChoices, pendingSubpipelines, nestedLoops)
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
  const startedAt = now()
  const choices = ctx.run.cursor.branchChoices
  const existingChoice = choices && Object.hasOwn(choices, node.id) ? choices[node.id] : undefined
  let choice: 'then' | 'else'
  if (existingChoice === 'then' || existingChoice === 'else') {
    choice = existingChoice
  } else {
    const matched = evaluatePipelineJsonCondition(node.when, buildPipelineEvalRoot(ctx))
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

  const branchOutput = { matched: choice === 'then', branch: choice }
  ctx.stepsById[node.id] = branchOutput
  const finishedAt = now()
  await deps.saveStep({
    stepExecId: `pstep_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
    runId: ctx.run.runId,
    nodeId: node.id,
    nodeTitle: node.title ?? node.id,
    nodeKind: 'branch',
    iteration: ctx.loopContext?.iteration ?? 1,
    attempt: 1,
    status: 'completed',
    executionMode: 'gate',
    botId: null,
    modelUsed: null,
    delegationId: null,
    sessionId: null,
    input: { branch: choice },
    output: branchOutput,
    artifactIds: [],
    verification: null,
    gateResult: null,
    feedback: null,
    errorMessage: null,
    costUsd: 0,
    startedAt,
    finishedAt,
    updatedAt: finishedAt
  })
  if (ctx.run.cursor.branchChoices && Object.hasOwn(ctx.run.cursor.branchChoices, node.id)) {
    delete ctx.run.cursor.branchChoices[node.id]
  }
  markPipelineNodeCompleted(ctx, node.id, inLoop)
  ctx.run.updatedAt = finishedAt
  await deps.persistRunProgress(ctx.run)
}
