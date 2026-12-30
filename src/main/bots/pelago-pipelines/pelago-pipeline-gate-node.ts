// Gate-step AST executor (`grounding`, `json_path`, `shell`, `human_approval`) with 0-token loop bounce.
import { randomUUID } from 'node:crypto'
import type {
  PelagoPipelineGateStepNode,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { describeNumberDifference } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { renderSafeJsonTemplate } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import {
  PipelineLoopBounceSignal,
  PipelinePauseSignal,
  buildPipelineEvalRoot,
  type PipelineNodeExecutorDeps,
  type PipelineNodeRuntimeState
} from './pelago-pipeline-signals'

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
  // Double fail-closed guard: only eval_replay runs with dryRunSinks may simulate human approval gates.
  const isSimulatedHumanApproval =
    isHumanApproval &&
    gateResult.simulated === true &&
    ctx.run.dryRunSinks === true &&
    ctx.run.triggerKind === 'eval_replay'
  const isApprovedSkip = gateResult.skipped === true && gateResult.simulated !== true
  const needsHumanPause = isHumanApproval && !isSimulatedHumanApproval && !isApprovedSkip
  const isSimulatedSkip =
    !isApprovedSkip && (gateResult.skipped === true || (gateResult.simulated === true && !isHumanApproval))
  const isSkipped = isApprovedSkip || isSimulatedSkip
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const scrub = (raw: string): string => scrubDirectToolText(raw, vaultSecrets)
  let renderedGatePrompt: string | null = null
  if (node.gate.kind === 'shell') {
    const rawCmd =
      gateResult.executedCommand?.trim() ||
      renderSafeJsonTemplate(node.gate.command, evalRoot, finishedAt).trim()
    renderedGatePrompt = rawCmd ? scrub(rawCmd).slice(0, 8_000) : null
  } else if (node.gate.kind === 'human_approval' && node.gate.promptTemplate) {
    const rawPrompt = renderSafeJsonTemplate(node.gate.promptTemplate, evalRoot, finishedAt).trim()
    renderedGatePrompt = rawPrompt ? scrub(rawPrompt).slice(0, 8_000) : null
  }
  const safeReason = scrub(gateResult.reason)

  const stepRecord: PelagoPipelineStepExecution = {
    stepExecId,
    runId: ctx.run.runId,
    nodeId: node.id,
    nodeTitle: node.title,
    nodeKind: 'gate_step',
    iteration,
    attempt: 1,
    status: needsHumanPause
      ? 'input-required'
      : gateResult.passed || isSkipped
        ? 'completed'
        : 'failed',
    executionMode: 'gate',
    botId: null,
    modelUsed: '0-token-gate',
    delegationId: null,
    sessionId: null,
    input: { gateKind: node.gate.kind, onFail: node.onFail },
    renderedPrompt: renderedGatePrompt,
    output: gateResult.capturedJson ?? {
      passed: gateResult.passed,
      ...(isApprovedSkip ? { skipped: true, approved: true } : {}),
      ...(isSimulatedSkip ? { simulated: true, skipped: true } : {}),
      ...(isSimulatedHumanApproval ? { simulated: true, decision: gateResult.decision ?? 'approved' } : {}),
      reason: gateResult.reason
    },
    artifactIds: [],
    verification: ctx.lastVerification,
    gateResult,
    feedback: gateResult.passed || isSkipped ? null : safeReason,
    errorMessage: gateResult.passed || isSkipped || needsHumanPause ? null : safeReason,
    costUsd: 0,
    startedAt,
    finishedAt: needsHumanPause ? null : finishedAt,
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
    summary: `${node.title}: ${
      isSimulatedHumanApproval
        ? gateResult.passed
          ? 'PASSED (simulated approval)'
          : 'REJECTED (simulated)'
        : isApprovedSkip
          ? 'SKIPPED (approved)'
          : isSimulatedSkip
            ? 'SKIPPED (simulated)'
            : gateResult.passed
              ? 'PASSED'
              : needsHumanPause
                ? 'WAITING APPROVAL'
                : 'MISSED'
    } — ${gateResult.reason}`,
    data: {
      gateKind: node.gate.kind,
      passed: gateResult.passed,
      ...(isApprovedSkip ? { skipped: true, approved: true } : {}),
      ...(isSimulatedSkip ? { simulated: true, skipped: true } : {}),
      ...(isSimulatedHumanApproval ? { simulated: true, simulatedApproval: true } : {}),
      ungroundedTexts: gateResult.ungroundedTexts
    }
  })

  if (needsHumanPause && node.gate.kind === 'human_approval') {
    const renderedTitle = scrub(
      renderSafeJsonTemplate(node.gate.title, evalRoot, finishedAt).trim() || node.gate.title
    )
    const renderedPrompt = renderedGatePrompt ?? safeReason
    const timeoutAt =
      typeof node.gate.timeoutMs === 'number' &&
      Number.isFinite(node.gate.timeoutMs) &&
      node.gate.timeoutMs > 0
        ? finishedAt + node.gate.timeoutMs
        : null
    ctx.run.cursor.pendingGateStepExecId = stepExecId
    ctx.run.cursor.pendingGateNodeId = node.id
    ctx.run.cursor.pendingApprovalTimeoutAt = timeoutAt
    await deps.persistRunProgress(ctx.run)
    throw new PipelinePauseSignal('human_approval', stepExecId, renderedTitle, renderedPrompt, {
      approvalTimeoutAt: timeoutAt
    })
  }

  if (gateResult.passed || isSkipped) {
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
    onFail: node.onFail,
    reason: gateResult.reason,
    ungroundedTexts: gateResult.ungroundedTexts ?? []
  })

  if (node.onFail === 'pause' && !isSimulatedHumanApproval) {
    ctx.run.cursor.pendingGateStepExecId = stepExecId
    ctx.run.cursor.pendingGateNodeId = node.id
    await deps.persistRunProgress(ctx.run)
    throw new PipelinePauseSignal('gate_escalated', stepExecId, scrub(node.title), safeReason)
  }
  if (node.onFail === 'loop_continue' && inLoop) {
    if (
      gateResult.reasonCode === 'shell_no_test_command' ||
      gateResult.reasonCode === 'shell_override_forbidden' ||
      gateResult.reasonCode === 'shell_invalid_override'
    ) {
      throw new Error(`Gate "${node.title}" failed: ${safeReason}`)
    }
    const customFeedback = node.feedbackTemplate
      ? scrub(renderSafeJsonTemplate(node.feedbackTemplate, evalRoot, finishedAt))
      : ''
    const ungrounded = (gateResult.ungroundedTexts ?? []).map((text) => {
      const mismatch = gateResult.numberMismatches?.find((entry) => entry.claimText === text)
      return scrub(mismatch ? `${text} (${describeNumberDifference(mismatch)})` : text)
    })
    const ungroundedNote =
      ungrounded.length > 0 ? ` Ungrounded claims to fix: ${ungrounded.join(' | ')}` : ''
    const feedback = [customFeedback, safeReason, ungroundedNote].filter(Boolean).join(' ')
    throw new PipelineLoopBounceSignal(feedback, ungrounded, gateResult)
  }
  throw new Error(`Gate "${node.title}" failed: ${safeReason}`)
}
