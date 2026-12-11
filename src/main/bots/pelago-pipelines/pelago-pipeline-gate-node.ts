// Gate-step AST executor (`grounding`, `json_path`, `shell`, `human_approval`) with 0-token loop bounce.
import { randomUUID } from 'node:crypto'
import type {
  PelagoPipelineGateStepNode,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { renderSafeJsonTemplate } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import {
  PipelineLoopBounceSignal,
  PipelinePauseSignal,
  buildPipelineEvalRoot,
  type PipelineNodeExecutorDeps,
  type PipelineNodeRuntimeState
} from './pelago-pipeline-node-executor'

export async function executeGateStepNode(
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineGateStepNode,
  inLoop: boolean,
  now: () => number
): Promise<void> {
  const iteration = ctx.loopContext?.iteration ?? 1
  const stepExecId = `pstep_${randomUUID().replace(/-/g, '').slice(0, 12)}`
  const startedAt = now()
  ctx.run.cursor.activeNodeId = node.id
  ctx.run.cursor.totalStepExecutions += 1

  const evalRoot = buildPipelineEvalRoot(ctx)
  const gateResult = await deps.evaluateGate(ctx, node, evalRoot)
  const finishedAt = now()
  const isHumanApproval = node.gate.kind === 'human_approval'

  const stepRecord: PelagoPipelineStepExecution = {
    stepExecId,
    runId: ctx.run.runId,
    nodeId: node.id,
    nodeTitle: node.title,
    nodeKind: 'gate_step',
    iteration,
    attempt: 1,
    status: isHumanApproval ? 'input-required' : gateResult.passed ? 'completed' : 'failed',
    executionMode: 'gate',
    botId: null,
    modelUsed: '0-token-gate',
    delegationId: null,
    sessionId: null,
    input: { gateKind: node.gate.kind, onFail: node.onFail },
    output: gateResult.capturedJson ?? { passed: gateResult.passed, reason: gateResult.reason },
    artifactIds: [],
    verification: ctx.lastVerification,
    gateResult,
    feedback: gateResult.passed ? null : gateResult.reason,
    errorMessage: gateResult.passed || isHumanApproval ? null : gateResult.reason,
    costUsd: 0,
    startedAt,
    finishedAt: isHumanApproval ? null : finishedAt,
    updatedAt: finishedAt
  }
  await deps.saveStep(stepRecord)
  ctx.stepsById[node.id] = stepRecord.output ?? { passed: gateResult.passed }

  await deps.appendTrajectory({
    runId: ctx.run.runId,
    stepExecId,
    nodeId: node.id,
    iteration,
    kind: 'gate_evaluated',
    summary: `${node.title}: ${gateResult.passed ? 'PASSED' : isHumanApproval ? 'WAITING APPROVAL' : 'MISSED'} — ${gateResult.reason}`,
    data: {
      gateKind: node.gate.kind,
      passed: gateResult.passed,
      ungroundedTexts: gateResult.ungroundedTexts
    }
  })

  if (isHumanApproval && node.gate.kind === 'human_approval') {
    const renderedPrompt = node.gate.promptTemplate
      ? renderSafeJsonTemplate(node.gate.promptTemplate, evalRoot, finishedAt)
      : gateResult.reason
    ctx.run.cursor.pendingGateStepExecId = stepExecId
    ctx.run.cursor.pendingGateNodeId = node.id
    await deps.persistRunProgress(ctx.run)
    throw new PipelinePauseSignal('human_approval', stepExecId, node.gate.title, renderedPrompt)
  }

  if (gateResult.passed) {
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
    return
  }

  await deps.emitStepEvent('pipeline.gate.failed', ctx.run, {
    nodeId: node.id,
    nodeTitle: node.title,
    gateKind: node.gate.kind,
    reason: gateResult.reason,
    ungroundedTexts: gateResult.ungroundedTexts ?? []
  })

  if (node.onFail === 'pause') {
    ctx.run.cursor.pendingGateStepExecId = stepExecId
    ctx.run.cursor.pendingGateNodeId = node.id
    await deps.persistRunProgress(ctx.run)
    throw new PipelinePauseSignal('gate_escalated', stepExecId, node.title, gateResult.reason)
  }
  if (node.onFail === 'loop_continue' && inLoop) {
    const customFeedback = node.feedbackTemplate
      ? renderSafeJsonTemplate(node.feedbackTemplate, evalRoot, finishedAt)
      : ''
    const ungrounded = gateResult.ungroundedTexts ?? []
    const ungroundedNote =
      ungrounded.length > 0 ? ` Ungrounded claims to fix: ${ungrounded.join(' | ')}` : ''
    const feedback = [customFeedback, gateResult.reason, ungroundedNote].filter(Boolean).join(' ')
    throw new PipelineLoopBounceSignal(feedback, ungrounded, gateResult)
  }
  throw new Error(`Gate "${node.title}" failed: ${gateResult.reason}`)
}
