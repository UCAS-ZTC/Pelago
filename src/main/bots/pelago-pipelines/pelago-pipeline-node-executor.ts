// Recursive AST dispatcher and Agent-step executor for PelagoPipelineEngine.
import { randomUUID } from 'node:crypto'
import {
  PELAGO_MAX_STEPS_PER_RUN,
  PELAGO_PIPELINE_MAX_STATE_BYTES,
  type PelagoPipelineAgentStepNode,
  type PelagoPipelineGateResult,
  type PelagoPipelineGateStepNode,
  type PelagoPipelineNode,
  type PelagoPipelineRun,
  type PelagoPipelineStepExecution,
  type PelagoPipelineTrajectoryKind
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { executeLoopNode, executeParallelNode } from './pelago-pipeline-control-nodes'
import { executeGateStepNode } from './pelago-pipeline-gate-node'
import {
  PipelineLoopBounceSignal,
  PipelinePauseSignal,
  buildPipelineEvalRoot,
  type PipelineNodeRuntimeState
} from './pelago-pipeline-signals'
import type { StepDriverOutcome } from './pelago-pipeline-step-driver'

export {
  PipelineLoopBounceSignal,
  PipelinePauseSignal,
  buildPipelineEvalRoot,
  type PipelineNodeRuntimeState
}

export type PipelineNodeExecutorDeps = {
  executeAgentStep: (
    ctx: PipelineNodeRuntimeState,
    node: PelagoPipelineAgentStepNode,
    stepExecId: string,
    evalRoot: Record<string, unknown>
  ) => Promise<StepDriverOutcome>
  evaluateGate: (
    ctx: PipelineNodeRuntimeState,
    node: PelagoPipelineGateStepNode,
    evalRoot: Record<string, unknown>
  ) => Promise<PelagoPipelineGateResult>
  applySinks: (
    ctx: PipelineNodeRuntimeState,
    node: PelagoPipelineAgentStepNode,
    evalRoot: Record<string, unknown>,
    stepArtifactIds: readonly string[],
    stepVerification: PelagoVerificationSummary | null
  ) => Promise<string[]>
  saveStep: (step: PelagoPipelineStepExecution) => Promise<void>
  persistRunProgress: (run: PelagoPipelineRun) => Promise<void>
  appendTrajectory: (input: {
    runId: string
    stepExecId?: string | null
    nodeId?: string | null
    iteration?: number | null
    kind: PelagoPipelineTrajectoryKind
    summary: string
    data?: Record<string, unknown> | null
  }) => Promise<void>
  emitStepEvent: (
    type: string,
    run: PelagoPipelineRun,
    data: Record<string, unknown>
  ) => Promise<void>
  isPauseRequested: (runId: string) => Promise<boolean>
  now?: () => number
}

function assertStateBudget(state: Record<string, unknown>): void {
  if (hasForbiddenJsonKey(state)) {
    throw new Error('Pipeline state contains forbidden prototype keys.')
  }
  const bytes = Buffer.byteLength(JSON.stringify(state), 'utf8')
  if (bytes > PELAGO_PIPELINE_MAX_STATE_BYTES) {
    throw new Error(`Pipeline state exceeded ${PELAGO_PIPELINE_MAX_STATE_BYTES} byte cap.`)
  }
}

function checkRunGuards(ctx: PipelineNodeRuntimeState): void {
  if (ctx.signal.aborted) {
    throw new Error(
      ctx.signal.reason instanceof Error ? ctx.signal.reason.message : 'Pipeline run canceled.'
    )
  }
  if (ctx.run.cursor.totalStepExecutions >= PELAGO_MAX_STEPS_PER_RUN) {
    throw new Error(`Pipeline run exceeded max step executions (${PELAGO_MAX_STEPS_PER_RUN}).`)
  }
  const maxCost = ctx.definition.maxTotalCostUsd
  if (maxCost !== null && ctx.run.totalCostUsd >= maxCost) {
    throw new Error(
      `Pipeline cost $${ctx.run.totalCostUsd.toFixed(4)} reached maxTotalCostUsd ($${maxCost}).`
    )
  }
}

export async function executePipelineNode(
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineNode,
  inLoop: boolean
): Promise<void> {
  const now = () => (deps.now ? deps.now() : Date.now())
  checkRunGuards(ctx)
  if (await deps.isPauseRequested(ctx.run.runId)) {
    throw new PipelinePauseSignal('owner_paused')
  }
  if (!inLoop && ctx.run.cursor.completedNodeIds.includes(node.id)) {
    return
  }

  if (node.kind === 'sequence') {
    for (const step of node.steps) {
      await executePipelineNode(deps, ctx, step, inLoop)
    }
    if (!inLoop) {
      if (!ctx.run.cursor.completedNodeIds.includes(node.id)) {
        ctx.run.cursor.completedNodeIds.push(node.id)
      }
    } else if (ctx.loopContext) {
      const loopId = ctx.loopContext.loopNodeId
      const list = ctx.run.cursor.completedLoopChildIds?.[loopId] ?? []
      if (!list.includes(node.id)) {
        ctx.run.cursor.completedLoopChildIds = {
          ...ctx.run.cursor.completedLoopChildIds,
          [loopId]: [...list, node.id]
        }
      }
    }
    return
  }
  if (node.kind === 'parallel') {
    await executeParallelNode(deps, ctx, node, inLoop, now, executePipelineNode)
    return
  }
  if (node.kind === 'loop') {
    await executeLoopNode(deps, ctx, node, now, executePipelineNode)
    return
  }
  if (node.kind === 'gate_step') {
    await executeGateStepNode(deps, ctx, node, inLoop, now)
    return
  }
  await executeAgentStepNode(deps, ctx, node, inLoop, now)
}

async function executeAgentStepNode(
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineAgentStepNode,
  inLoop: boolean,
  now: () => number
): Promise<void> {
  const iteration = ctx.loopContext?.iteration ?? 1
  const stepExecId = `pstep_${randomUUID().replace(/-/g, '').slice(0, 12)}`
  const startedAt = now()
  ctx.run.cursor.activeNodeId = node.id
  ctx.run.cursor.totalStepExecutions += 1

  const stepRecord: PelagoPipelineStepExecution = {
    stepExecId,
    runId: ctx.run.runId,
    nodeId: node.id,
    nodeTitle: node.title,
    nodeKind: 'agent_step',
    iteration,
    attempt: 1,
    status: 'working',
    executionMode: node.executionMode === 'delegation' ? 'delegation' : 'direct_http',
    botId: null,
    modelUsed: null,
    delegationId: null,
    sessionId: null,
    input: { botTarget: node.botTarget, iteration },
    output: null,
    artifactIds: [],
    verification: null,
    gateResult: null,
    feedback: ctx.loopContext?.feedback || null,
    errorMessage: null,
    costUsd: 0,
    startedAt,
    finishedAt: null,
    updatedAt: startedAt
  }
  await deps.saveStep(stepRecord)
  await deps.persistRunProgress(ctx.run)
  await deps.appendTrajectory({
    runId: ctx.run.runId,
    stepExecId,
    nodeId: node.id,
    iteration,
    kind: 'step_dispatched',
    summary: `Dispatched "${node.title}" (${node.botTarget})`
  })

  try {
    const outcome = await deps.executeAgentStep(ctx, node, stepExecId, buildPipelineEvalRoot(ctx))
    const finishedAt = now()
    Object.assign(stepRecord, {
      status: 'completed' as const,
      executionMode: outcome.executionMode,
      botId: outcome.botId,
      modelUsed: outcome.modelUsed,
      delegationId: outcome.delegationId,
      sessionId: outcome.sessionId,
      output: outcome.output,
      artifactIds: outcome.artifactIds,
      verification: outcome.verification,
      costUsd: outcome.costUsd,
      finishedAt,
      updatedAt: finishedAt
    })
    await deps.saveStep(stepRecord)

    ctx.lastOutput = outcome.output
    ctx.lastArtifactIds = outcome.artifactIds
    ctx.lastVerification = outcome.verification
    ctx.stepsById[node.id] = outcome.output
    if (node.outputKey) {
      const nextState = { ...ctx.run.state, [node.outputKey]: outcome.output }
      assertStateBudget(nextState)
      ctx.run.state = nextState
    }
    for (const aid of outcome.artifactIds) {
      if (!ctx.run.artifactIds.includes(aid)) {
        ctx.run.artifactIds.push(aid)
      }
    }
    ctx.run.totalCostUsd = Number((ctx.run.totalCostUsd + outcome.costUsd).toFixed(6))
    ctx.run.cursor.lastAgentOutput = outcome.output
    ctx.run.cursor.lastAgentArtifactIds = [...outcome.artifactIds]
    ctx.run.cursor.lastAgentVerification = outcome.verification
    await deps.appendTrajectory({
      runId: ctx.run.runId,
      stepExecId,
      nodeId: node.id,
      iteration,
      kind: 'step_completed',
      summary: `Completed "${node.title}" (${outcome.modelUsed ?? outcome.executionMode})`,
      data: { costUsd: outcome.costUsd, artifactCount: outcome.artifactIds.length }
    })
    if (outcome.artifactIds.length > 0) {
      await deps.appendTrajectory({
        runId: ctx.run.runId,
        stepExecId,
        nodeId: node.id,
        iteration,
        kind: 'artifact_attached',
        summary: `Attached ${outcome.artifactIds.length} VerifiedArtifact(s)`,
        data: { artifactIds: outcome.artifactIds, verification: outcome.verification }
      })
    }
    if (node.sinks && node.sinks.length > 0) {
      const sinkMsgs = await deps.applySinks(
        ctx,
        node,
        buildPipelineEvalRoot(ctx),
        outcome.artifactIds,
        outcome.verification
      )
      if (sinkMsgs.length > 0) {
        await deps.appendTrajectory({
          runId: ctx.run.runId,
          stepExecId,
          nodeId: node.id,
          iteration,
          kind: 'sink_applied',
          summary: sinkMsgs.join(' · ')
        })
      }
    }
    if (!inLoop) {
      if (!ctx.run.cursor.completedNodeIds.includes(node.id)) {
        ctx.run.cursor.completedNodeIds.push(node.id)
      }
    } else if (ctx.loopContext) {
      const loopId = ctx.loopContext.loopNodeId
      const list = ctx.run.cursor.completedLoopChildIds?.[loopId] ?? []
      if (!list.includes(node.id)) {
        ctx.run.cursor.completedLoopChildIds = {
          ...ctx.run.cursor.completedLoopChildIds,
          [loopId]: [...list, node.id]
        }
      }
    }
    await deps.persistRunProgress(ctx.run)
    await deps.emitStepEvent('pipeline.step.completed', ctx.run, {
      nodeId: node.id,
      nodeTitle: node.title,
      stepExecId,
      iteration,
      artifactIds: outcome.artifactIds,
      verification: outcome.verification
    })
  } catch (error) {
    const finishedAt = now()
    stepRecord.status = 'failed'
    stepRecord.errorMessage = error instanceof Error ? error.message : String(error)
    stepRecord.finishedAt = finishedAt
    stepRecord.updatedAt = finishedAt
    await deps.saveStep(stepRecord)
    throw error
  }
}
