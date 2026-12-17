// Subpipeline AST node executor with bounded input rendering, crash-safe child tracking, and cost/artifact roll-up.
import { randomUUID } from 'node:crypto'
import {
  PELAGO_PIPELINE_MAX_STATE_BYTES,
  type PelagoPipelineStepExecution,
  type PelagoPipelineSubpipelineNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  hasForbiddenJsonKey,
  renderSafeJsonTemplate
} from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { markPipelineNodeCompleted } from './pelago-pipeline-branch-node'
import {
  PipelinePauseSignal,
  buildPipelineEvalRoot,
  type PipelineNodeExecutorDeps,
  type PipelineNodeRuntimeState
} from './pelago-pipeline-signals'

const MAX_RENDERED_SUBPIPELINE_INPUT_BYTES = 65_536

function renderTemplateValue(
  value: unknown,
  evalRoot: Record<string, unknown>,
  nowMs: number,
  depth = 6
): unknown {
  if (depth < 0) {
    return null
  }
  if (typeof value === 'string') {
    return renderSafeJsonTemplate(value, evalRoot, nowMs)
  }
  if (Array.isArray(value)) {
    return value.map((item) => renderTemplateValue(item, evalRoot, nowMs, depth - 1))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
        out[k] = renderTemplateValue(v, evalRoot, nowMs, depth - 1)
      }
    }
    return out
  }
  return value
}

function clearPendingChildPointer(ctx: PipelineNodeRuntimeState, nodeId: string): void {
  const map = ctx.run.cursor.pendingSubpipelineRunIds
  if (map && Object.hasOwn(map, nodeId)) {
    delete map[nodeId]
  }
}

/** Invokes a child SOP pipeline with depth/cycle checks, crash-safe pointer persistence, and cost roll-up. */
export async function executeSubpipelineNode(
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineSubpipelineNode,
  inLoop: boolean,
  now: () => number
): Promise<void> {
  if (!deps.executeSubpipeline) {
    throw new Error(`Subpipeline execution is not configured for node "${node.title}".`)
  }
  const iteration = ctx.loopContext?.iteration ?? 1
  const pendingMap = ctx.run.cursor.pendingSubpipelineRunIds
  const existingChildRunId =
    pendingMap && Object.hasOwn(pendingMap, node.id) ? (pendingMap[node.id] ?? null) : null
  const priorPaused = existingChildRunId ? ctx.priorPausedStepsByNodeId?.get(node.id) : undefined
  const reusableStep =
    priorPaused && (!priorPaused.delegationId || priorPaused.delegationId === existingChildRunId)
      ? priorPaused
      : null
  const stepExecId = reusableStep
    ? reusableStep.stepExecId
    : `pstep_${randomUUID().replace(/-/g, '').slice(0, 12)}`
  const nowTs = now()
  const startedAt = reusableStep?.startedAt ?? nowTs
  ctx.run.cursor.activeNodeId = node.id
  if (!reusableStep) {
    ctx.run.cursor.totalStepExecutions += 1
  }

  const evalRoot = buildPipelineEvalRoot(ctx)
  const renderedRaw = node.inputTemplate
    ? renderTemplateValue(node.inputTemplate, evalRoot, nowTs)
    : {}
  const renderedInput =
    renderedRaw && typeof renderedRaw === 'object' && !Array.isArray(renderedRaw)
      ? (renderedRaw as Record<string, unknown>)
      : {}
  if (hasForbiddenJsonKey(renderedInput)) {
    throw new Error(`Subpipeline "${node.title}" rendered input contains forbidden keys.`)
  }
  const inputBytes = Buffer.byteLength(JSON.stringify(renderedInput), 'utf8')
  if (inputBytes > MAX_RENDERED_SUBPIPELINE_INPUT_BYTES) {
    throw new Error(
      `Subpipeline "${node.title}" rendered input exceeded ${MAX_RENDERED_SUBPIPELINE_INPUT_BYTES} bytes.`
    )
  }

  const stepRecord: PelagoPipelineStepExecution = {
    stepExecId,
    runId: ctx.run.runId,
    nodeId: node.id,
    nodeTitle: node.title,
    nodeKind: 'subpipeline',
    iteration,
    attempt: reusableStep ? reusableStep.attempt + 1 : 1,
    status: 'working',
    executionMode: 'subpipeline',
    botId: null,
    modelUsed: `subpipeline:${node.pipelineId}`,
    delegationId: existingChildRunId,
    sessionId: null,
    input: { pipelineId: node.pipelineId, existingChildRunId },
    output: null,
    artifactIds: [],
    verification: null,
    gateResult: null,
    feedback: ctx.loopContext?.feedback || null,
    errorMessage: null,
    costUsd: reusableStep?.costUsd ?? 0,
    startedAt,
    finishedAt: null,
    updatedAt: nowTs
  }
  await deps.saveStep(stepRecord)
  await deps.persistRunProgress(ctx.run)
  await deps.appendTrajectory({
    runId: ctx.run.runId,
    stepExecId,
    nodeId: node.id,
    iteration,
    kind: 'subpipeline_invoked',
    summary: existingChildRunId
      ? `Resuming subpipeline "${node.pipelineId}" (${existingChildRunId})`
      : `Invoked subpipeline "${node.pipelineId}"`
  })

  try {
    const outcome = await deps.executeSubpipeline(
      ctx,
      node,
      stepExecId,
      renderedInput,
      existingChildRunId,
      async (childRunId) => {
        stepRecord.delegationId = childRunId
        stepRecord.updatedAt = now()
        await deps.saveStep(stepRecord)
        ctx.run.cursor.pendingSubpipelineRunIds = {
          ...ctx.run.cursor.pendingSubpipelineRunIds,
          [node.id]: childRunId
        }
        await deps.persistRunProgress(ctx.run)
      }
    )
    const finishedAt = now()

    if (outcome.status === 'input-required') {
      stepRecord.status = 'input-required'
      stepRecord.delegationId = outcome.childRunId
      stepRecord.costUsd = outcome.costUsd
      stepRecord.updatedAt = finishedAt
      await deps.saveStep(stepRecord)
      ctx.run.cursor.pendingSubpipelineRunIds = {
        ...ctx.run.cursor.pendingSubpipelineRunIds,
        [node.id]: outcome.childRunId
      }
      await deps.persistRunProgress(ctx.run)
      const childAlreadyOwnsApproval = Boolean(
        outcome.pendingApprovalProposalId ||
          reusableStep ||
          outcome.pausedReason === 'human_approval' ||
          outcome.pausedReason === 'gate_escalated'
      )
      throw new PipelinePauseSignal(
        'gate_escalated',
        stepExecId,
        `Subpipeline "${node.title}" paused`,
        `Child pipeline run "${outcome.childRunId}" is waiting for input (${outcome.pausedReason ?? 'approval'}). Resume after resolving the child run.`,
        { skipApprovalProposal: childAlreadyOwnsApproval }
      )
    }

    if (ctx.signal.aborted && ctx.signal.reason instanceof PipelinePauseSignal) {
      stepRecord.delegationId = outcome.childRunId
      throw ctx.signal.reason
    }

    // Roll up child cost and artifacts even if child failed/canceled so FinOps totals stay accurate.
    clearPendingChildPointer(ctx, node.id)
    for (const aid of outcome.artifactIds) {
      if (!ctx.run.artifactIds.includes(aid)) {
        ctx.run.artifactIds.push(aid)
      }
    }
    ctx.run.totalCostUsd = Number((ctx.run.totalCostUsd + outcome.costUsd).toFixed(6))
    stepRecord.delegationId = outcome.childRunId
    stepRecord.artifactIds = outcome.artifactIds
    stepRecord.costUsd = outcome.costUsd

    if (outcome.status !== 'completed') {
      await deps.persistRunProgress(ctx.run)
      throw new Error(
        outcome.errorMessage ||
          `Subpipeline "${node.pipelineId}" ended with status "${outcome.status}".`
      )
    }

    Object.assign(stepRecord, {
      status: 'completed' as const,
      output: outcome.output,
      verification: outcome.verification,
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
      if (
        hasForbiddenJsonKey(nextState) ||
        Buffer.byteLength(JSON.stringify(nextState), 'utf8') > PELAGO_PIPELINE_MAX_STATE_BYTES
      ) {
        throw new Error(`Subpipeline state exceeded ${PELAGO_PIPELINE_MAX_STATE_BYTES} byte cap.`)
      }
      ctx.run.state = nextState
    }
    ctx.run.cursor.lastAgentOutput = outcome.output
    ctx.run.cursor.lastAgentArtifactIds = [...outcome.artifactIds]
    if (outcome.verification !== null || outcome.artifactIds.length > 0) {
      ctx.run.cursor.lastAgentVerification = outcome.verification
    }
    markPipelineNodeCompleted(ctx, node.id, inLoop)
    await deps.persistRunProgress(ctx.run)
    await deps.appendTrajectory({
      runId: ctx.run.runId,
      stepExecId,
      nodeId: node.id,
      iteration,
      kind: 'step_completed',
      summary: `Completed subpipeline "${node.pipelineId}" (${outcome.childRunId}) · $${outcome.costUsd.toFixed(4)}`,
      data: {
        childRunId: outcome.childRunId,
        costUsd: outcome.costUsd,
        artifactCount: outcome.artifactIds.length
      }
    })
    await deps.emitStepEvent('pipeline.step.completed', ctx.run, {
      nodeId: node.id,
      nodeTitle: node.title,
      stepExecId,
      iteration,
      childRunId: outcome.childRunId,
      artifactIds: outcome.artifactIds,
      verification: outcome.verification
    })
  } catch (error) {
    const pauseSignal =
      error instanceof PipelinePauseSignal
        ? error
        : ctx.signal.aborted && ctx.signal.reason instanceof PipelinePauseSignal
          ? ctx.signal.reason
          : null
    if (pauseSignal) {
      if (stepRecord.status === 'working') {
        const pausedAt = now()
        stepRecord.status = 'canceled'
        stepRecord.errorMessage = 'Paused by owner'
        stepRecord.finishedAt = pausedAt
        stepRecord.updatedAt = pausedAt
        await deps.saveStep(stepRecord)
        if (stepRecord.delegationId) {
          ctx.run.cursor.pendingSubpipelineRunIds = {
            ...ctx.run.cursor.pendingSubpipelineRunIds,
            [node.id]: stepRecord.delegationId
          }
          await deps.persistRunProgress(ctx.run)
        }
      }
      throw pauseSignal
    }
    clearPendingChildPointer(ctx, node.id)
    const finishedAt = now()
    stepRecord.status = 'failed'
    stepRecord.errorMessage = error instanceof Error ? error.message : String(error)
    stepRecord.finishedAt = finishedAt
    stepRecord.updatedAt = finishedAt
    await deps.saveStep(stepRecord)
    throw error
  }
}
