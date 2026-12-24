// Remote A2A agent step AST node executor (`remote_agent_step`) with dry-run isolation & rework feedback.
import { randomUUID } from 'node:crypto'
import {
  PELAGO_PIPELINE_MAX_STATE_BYTES,
  type PelagoPipelineRemoteAgentStepNode,
  type PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  hasForbiddenJsonKey,
  renderSafeJsonTemplate,
  renderSafePromptFromContext
} from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { scrubA2aOutboundText } from '../../pelago-a2a/pelago-a2a-card-projector'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { markPipelineNodeCompleted } from './pelago-pipeline-branch-node'
import {
  applyStepSinksSafely,
  resolveSinkArtifactFallback,
  type PelagoPipelineSinkWarningRecord
} from './pelago-pipeline-sink-safety'
import {
  buildPipelineEvalRoot,
  type PipelineNodeExecutorDeps,
  type PipelineNodeRuntimeState
} from './pelago-pipeline-signals'

const MAX_REMOTE_INPUT_BYTES = 65_536

function renderInputTemplate(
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
    return value.map((item) => renderInputTemplate(item, evalRoot, nowMs, depth - 1))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
        out[k] = renderInputTemplate(v, evalRoot, nowMs, depth - 1)
      }
    }
    return out
  }
  return value
}

export async function executeRemoteAgentStepNode(
  deps: PipelineNodeExecutorDeps,
  ctx: PipelineNodeRuntimeState,
  node: PelagoPipelineRemoteAgentStepNode,
  inLoop: boolean,
  now: () => number
): Promise<void> {
  if (!deps.executeRemoteAgentStep) {
    throw new Error(`Remote A2A execution is not configured for step "${node.title}".`)
  }
  const iteration = ctx.loopContext?.iteration ?? 1
  const stepExecId = `pstep_${randomUUID().replace(/-/g, '').slice(0, 12)}`
  const startedAt = now()
  ctx.run.cursor.activeNodeId = node.id
  ctx.run.cursor.totalStepExecutions += 1

  const fullEvalRoot = buildPipelineEvalRoot(ctx)
  // Never expose local host filesystem paths to outbound remote A2A prompts or input templates.
  const remoteWorkspace =
    fullEvalRoot.workspace && typeof fullEvalRoot.workspace === 'object'
      ? { ...(fullEvalRoot.workspace as Record<string, unknown>), path: '', sourcePath: '' }
      : {}
  const evalRoot: Record<string, unknown> = { ...fullEvalRoot, workspace: remoteWorkspace }
  let prompt = renderSafePromptFromContext(node.promptTemplate, evalRoot)
  if (ctx.loopContext?.feedback) {
    const safeFeedback = scrubA2aOutboundText(ctx.loopContext.feedback, []).slice(0, 800)
    const alreadyListsUngrounded = safeFeedback.includes('Ungrounded claims to fix:')
    const cappedUngrounded = ctx.loopContext.ungroundedTexts
      .slice(0, 5)
      .map((u) => scrubA2aOutboundText(u, []).slice(0, 160))
      .filter(Boolean)
    const ungroundedList =
      !alreadyListsUngrounded && cappedUngrounded.length > 0
        ? `\nUngrounded claims to fix: ${cappedUngrounded.join(' | ')}`
        : ''
    prompt = `${prompt}\n\n[Local 0-Token Quality Gate Rework Feedback — Iteration ${iteration}/${ctx.loopContext.maxIterations}]:\n${safeFeedback}${ungroundedList}`
  }

  const renderedRaw = node.inputTemplate
    ? renderInputTemplate(node.inputTemplate, evalRoot, startedAt)
    : {}
  const renderedInput =
    renderedRaw && typeof renderedRaw === 'object' && !Array.isArray(renderedRaw)
      ? (renderedRaw as Record<string, unknown>)
      : {}
  if (
    hasForbiddenJsonKey(renderedInput) ||
    Buffer.byteLength(JSON.stringify(renderedInput), 'utf8') > MAX_REMOTE_INPUT_BYTES
  ) {
    throw new Error(`Remote step "${node.title}" input payload invalid or exceeded 64 KiB cap.`)
  }
  const sourcePath = node.verifyAgainstSourcePathTemplate
    ? renderSafeJsonTemplate(node.verifyAgainstSourcePathTemplate, fullEvalRoot, startedAt).trim() ||
      null
    : null

  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const scrubbedPrompt = scrubA2aOutboundText(prompt, vaultSecrets).slice(0, 16_000)
  const scrubbedFeedback = ctx.loopContext?.feedback
    ? scrubDirectToolText(ctx.loopContext.feedback, vaultSecrets)
    : null
  const stepRecord: PelagoPipelineStepExecution = {
    stepExecId,
    runId: ctx.run.runId,
    nodeId: node.id,
    nodeTitle: node.title,
    nodeKind: 'remote_agent_step',
    iteration,
    attempt: 1,
    status: 'working',
    executionMode: 'a2a_remote',
    botId: null,
    modelUsed: `a2a:${node.peerId}${node.skillId ? `/${node.skillId}` : ''}`,
    delegationId: null,
    sessionId: null,
    input: { peerId: node.peerId, skillId: node.skillId ?? null, iteration },
    renderedPrompt: scrubbedPrompt,
    output: null,
    artifactIds: [],
    verification: null,
    gateResult: null,
    feedback: scrubbedFeedback,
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
    summary: `Dispatched A2A peer "${node.peerId}"${node.skillId ? ` (${node.skillId})` : ''}`
  })

  try {
    const outcome = ctx.run.dryRunSinks
      ? {
          remoteTaskId: `dryrun_${stepExecId}`,
          output: {
            summary: `[dry-run] simulated remote A2A call to ${node.peerId}`,
            dryRun: true,
            simulated: true
          },
          artifactIds: [] as string[],
          verification: null,
          costUsd: 0
        }
      : await deps.executeRemoteAgentStep(ctx, node, stepExecId, prompt, renderedInput, sourcePath)

    let safeOutput = outcome.output
    if (
      hasForbiddenJsonKey(safeOutput) ||
      Buffer.byteLength(JSON.stringify(safeOutput), 'utf8') > PELAGO_PIPELINE_MAX_STATE_BYTES
    ) {
      safeOutput = {
        summary:
          typeof outcome.output.summary === 'string'
            ? outcome.output.summary.slice(0, 4_000)
            : 'Remote output exceeded size limit and was truncated.',
        remoteTaskId: outcome.remoteTaskId,
        truncated: true
      }
    }

    const finishedAt = now()
    Object.assign(stepRecord, {
      status: 'completed' as const,
      delegationId: outcome.remoteTaskId,
      output: safeOutput,
      artifactIds: outcome.artifactIds,
      verification: outcome.verification,
      costUsd: outcome.costUsd,
      finishedAt,
      updatedAt: finishedAt
    })
    await deps.saveStep(stepRecord)

    const sinkEvidence = resolveSinkArtifactFallback({
      stepArtifactIds: outcome.artifactIds,
      stepVerification: outcome.verification,
      priorArtifactIds: ctx.lastArtifactIds,
      priorVerification: ctx.lastVerification,
      runArtifactIds: ctx.run.artifactIds,
      cursorVerification: ctx.run.cursor.lastAgentVerification
    })

    ctx.lastOutput = safeOutput
    ctx.lastArtifactIds = outcome.artifactIds
    ctx.lastVerification = outcome.verification
    ctx.stepsById[node.id] = safeOutput
    if (node.outputKey) {
      const nextState = { ...ctx.run.state, [node.outputKey]: safeOutput }
      if (
        hasForbiddenJsonKey(nextState) ||
        Buffer.byteLength(JSON.stringify(nextState), 'utf8') > PELAGO_PIPELINE_MAX_STATE_BYTES
      ) {
        throw new Error(`Remote step state exceeded ${PELAGO_PIPELINE_MAX_STATE_BYTES} byte cap.`)
      }
      ctx.run.state = nextState
    }
    for (const aid of outcome.artifactIds) {
      if (!ctx.run.artifactIds.includes(aid)) {
        ctx.run.artifactIds.push(aid)
      }
    }
    ctx.run.totalCostUsd = Number((ctx.run.totalCostUsd + outcome.costUsd).toFixed(6))
    ctx.run.cursor.lastAgentOutput = safeOutput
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
      summary: `Completed A2A "${node.title}" (${outcome.remoteTaskId})`,
      data: {
        remoteTaskId: outcome.remoteTaskId,
        artifactCount: outcome.artifactIds.length,
        verdict: outcome.verification?.verdict ?? null
      }
    })
    if (outcome.artifactIds.length > 0) {
      await deps.appendTrajectory({
        runId: ctx.run.runId,
        stepExecId,
        nodeId: node.id,
        iteration,
        kind: 'artifact_attached',
        summary: `Attached ${outcome.artifactIds.length} a2a_remote VerifiedArtifact(s)`,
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
      remoteTaskId: outcome.remoteTaskId,
      artifactIds: outcome.artifactIds,
      verification: outcome.verification,
      ...(sinkWarnings.length > 0 ? { sinkWarnings } : {})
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
