// Recursive AST dispatcher and Agent-step executor for PelagoPipelineEngine.
import { randomUUID } from 'node:crypto'
import {
  PELAGO_MAX_STEPS_PER_RUN,
  PELAGO_PIPELINE_MAX_STATE_BYTES,
  type PelagoPipelineAgentStepNode,
  type PelagoPipelineNode,
  type PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  isGroundedExtractionStep,
  pipelineStepTakesTools
} from '../../../shared/ztc-bots/pelago-pipeline-step-mode'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { executeBranchNode, markPipelineNodeCompleted } from './pelago-pipeline-branch-node'
import { executeLoopNode, executeParallelNode } from './pelago-pipeline-control-nodes'
import { executeGateStepNode } from './pelago-pipeline-gate-node'
import { runAgentStepWithItsTools } from './pelago-pipeline-must-use'
import { executeRemoteAgentStepNode } from './pelago-pipeline-remote-step'
import {
  applyStepSinksSafely,
  resolveSinkArtifactFallback,
  type PelagoPipelineSinkWarningRecord
} from './pelago-pipeline-sink-safety'
import { executeSubpipelineNode } from './pelago-pipeline-subpipeline-node'
import {
  PipelineLoopBounceSignal,
  PipelinePauseSignal,
  buildPipelineEvalRoot,
  pipelineRunMayUseTools,
  type PipelineNodeExecutorDeps,
  type PipelineNodeRuntimeState,
  type SubpipelineExecOutcome
} from './pelago-pipeline-signals'

export { PipelineLoopBounceSignal, PipelinePauseSignal, buildPipelineEvalRoot }
export type { PipelineNodeExecutorDeps, PipelineNodeRuntimeState, SubpipelineExecOutcome }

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
    if (ctx.signal.reason instanceof PipelinePauseSignal) {
      throw ctx.signal.reason
    }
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
  if (inLoop && ctx.loopContext) {
    const loopMap = ctx.run.cursor.completedLoopChildIds
    const doneInLoop =
      loopMap && Object.hasOwn(loopMap, ctx.loopContext.loopNodeId)
        ? (loopMap[ctx.loopContext.loopNodeId] ?? [])
        : []
    if (doneInLoop.includes(node.id)) {
      return
    }
  }

  switch (node.kind) {
    case 'sequence':
      for (const step of node.steps) {
        await executePipelineNode(deps, ctx, step, inLoop)
      }
      markPipelineNodeCompleted(ctx, node.id, inLoop)
      return
    case 'parallel':
      return executeParallelNode(deps, ctx, node, inLoop, now, executePipelineNode)
    case 'loop':
      return executeLoopNode(deps, ctx, node, inLoop, now, executePipelineNode)
    case 'branch':
      return executeBranchNode(deps, ctx, node, inLoop, now, executePipelineNode)
    case 'subpipeline':
      return executeSubpipelineNode(deps, ctx, node, inLoop, now)
    case 'gate_step':
      return executeGateStepNode(deps, ctx, node, inLoop, now)
    case 'remote_agent_step':
      return executeRemoteAgentStepNode(deps, ctx, node, inLoop, now)
    default:
      return executeAgentStepNode(deps, ctx, node, inLoop, now)
  }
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
    executionMode:
      !isGroundedExtractionStep(node) &&
      pipelineStepTakesTools(node, pipelineRunMayUseTools(ctx.run))
        ? 'delegation'
        : 'direct_http',
    botId: null,
    modelUsed: null,
    delegationId: null,
    sessionId: null,
    input: { botTarget: node.botTarget, iteration },
    renderedPrompt: null,
    output: null,
    artifactIds: [],
    verification: null,
    gateResult: null,
    feedback: ctx.loopContext?.feedback || null,
    errorMessage: null,
    costUsd: 0,
    usage: null,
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

  const priorArtifactIds = ctx.lastArtifactIds
  const priorVerification = ctx.lastVerification
  try {
    const outcome = await runAgentStepWithItsTools({ deps, ctx, node, stepRecord, iteration, now })
    const finishedAt = now()
    Object.assign(stepRecord, {
      status: 'completed' as const,
      executionMode: outcome.executionMode,
      botId: outcome.botId,
      modelUsed: outcome.modelUsed,
      modelSource: outcome.modelSource ?? null,
      delegationId: outcome.delegationId,
      sessionId: outcome.sessionId,
      renderedPrompt: outcome.renderedPrompt ?? null,
      output: outcome.output,
      artifactIds: outcome.artifactIds,
      verification: outcome.verification,
      costUsd: outcome.costUsd,
      usage: outcome.usage ?? null,
      ...deps.callsOfStep?.(stepExecId),
      finishedAt,
      updatedAt: finishedAt
    })
    await deps.saveStep(stepRecord)

    const sinkEvidence = resolveSinkArtifactFallback({
      stepArtifactIds: outcome.artifactIds,
      stepVerification: outcome.verification,
      priorArtifactIds,
      priorVerification,
      runArtifactIds: ctx.run.artifactIds,
      cursorVerification: ctx.run.cursor.lastAgentVerification
    })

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
    if (outcome.verification !== null || outcome.artifactIds.length > 0) {
      ctx.run.cursor.lastAgentVerification = outcome.verification
    }
    await deps.appendTrajectory({
      runId: ctx.run.runId,
      stepExecId,
      nodeId: node.id,
      iteration,
      kind: 'step_completed',
      summary: `Completed "${node.title}" (${outcome.modelUsed ?? outcome.executionMode})`,
      data: {
        costUsd: outcome.costUsd,
        artifactCount: outcome.artifactIds.length,
        ...(outcome.routing ? { routing: outcome.routing } : {})
      }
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
    let sinkWarnings: PelagoPipelineSinkWarningRecord[] = []
    if (node.sinks && node.sinks.length > 0) {
      const evalRoot = buildPipelineEvalRoot(ctx)
      const out = await applyStepSinksSafely(
        deps,
        ctx,
        node,
        evalRoot,
        sinkEvidence.artifactIds,
        sinkEvidence.verification
      )
      sinkWarnings = out.warnings
      const allMsgs = [...out.messages, ...sinkWarnings.map((w) => w.warning)]
      if (allMsgs.length > 0) {
        await deps.appendTrajectory({
          runId: ctx.run.runId,
          stepExecId,
          nodeId: node.id,
          iteration,
          kind: 'sink_applied',
          summary: allMsgs.join(' · '),
          ...(sinkWarnings.length > 0 ? { data: { sinkWarnings } } : {})
        })
      }
    }
    markPipelineNodeCompleted(ctx, node.id, inLoop)
    await deps.persistRunProgress(ctx.run)
    await deps.emitStepEvent('pipeline.step.completed', ctx.run, {
      nodeId: node.id,
      nodeTitle: node.title,
      stepExecId,
      iteration,
      artifactIds: outcome.artifactIds,
      verification: outcome.verification,
      ...(sinkWarnings.length > 0 ? { sinkWarnings } : {})
    })
  } catch (error) {
    const finishedAt = now()
    const pauseSignal =
      error instanceof PipelinePauseSignal
        ? error
        : ctx.signal.aborted && ctx.signal.reason instanceof PipelinePauseSignal
          ? ctx.signal.reason
          : null
    stepRecord.status = pauseSignal ? 'canceled' : 'failed'
    stepRecord.errorMessage = pauseSignal
      ? pauseSignal.reason === 'owner_paused'
        ? 'Paused by owner'
        : (pauseSignal.approvalPrompt ?? pauseSignal.message)
      : error instanceof Error
        ? error.message
        : String(error)
    Object.assign(stepRecord, deps.callsOfStep?.(stepExecId))
    stepRecord.finishedAt = finishedAt
    stepRecord.updatedAt = finishedAt
    await deps.saveStep(stepRecord)
    throw pauseSignal ?? error
  }
}
