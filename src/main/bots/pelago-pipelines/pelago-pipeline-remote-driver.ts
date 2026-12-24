// Host driver for `remote_agent_step`: calls A2A peer and wraps outputs into local 0-token VerifiedArtifacts.
import { createHash } from 'node:crypto'
import {
  PELAGO_PIPELINE_MAX_STATE_BYTES,
  type PelagoPipelineRemoteAgentStepNode,
  type PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { scrubA2aOutboundText } from '../../pelago-a2a/pelago-a2a-card-projector'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { verifyClaimsDeterministically } from '../../pelago-grounding/pelago-grounded-artifact-builder'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { resolveArtifactSourceInput } from '../pelago-artifacts/pelago-artifact-source-reader'
import { isPureOwnerEvalReplayRun } from './pelago-pipeline-dryrun-artifacts'
import {
  canonicalizeJson,
  decodeA2aTaskPayload,
  extractClaimsFromA2aTask,
  scrubRemoteValue
} from './pelago-pipeline-remote-payload'
import { isUntrustedEventPipelineRun, type RemoteStepExecOutcome } from './pelago-pipeline-signals'
import type { PelagoPipelineWorkspaceContext } from './pelago-pipeline-workspace-binding'

export { extractClaimsFromA2aTask } from './pelago-pipeline-remote-payload'

/** Dispatches a `remote_agent_step` to a registered A2A peer and optionally grounds claims locally at 0 tokens. */

export async function runPelagoRemoteAgentStep(args: {
  runtime: OrcaRuntimeService
  run: PelagoPipelineRun
  node: PelagoPipelineRemoteAgentStepNode
  stepExecId: string
  prompt: string
  renderedInput: Record<string, unknown>
  sourcePath: string | null
  workspace?: PelagoPipelineWorkspaceContext | null
  signal: AbortSignal
}): Promise<RemoteStepExecOutcome> {
  const { runtime, run, node, prompt, renderedInput, sourcePath, signal } = args
  if (!run.actsForOwner || isUntrustedEventPipelineRun(run)) {
    throw new Error(
      `External or untrusted pipeline run cannot dispatch outbound remote A2A step "${node.title}".`
    )
  }
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const safeInputRaw = scrubRemoteValue(renderedInput, vaultSecrets)
  const safeInput: Record<string, unknown> =
    safeInputRaw && typeof safeInputRaw === 'object' && !Array.isArray(safeInputRaw)
      ? { ...(safeInputRaw as Record<string, unknown>) }
      : {}

  const inlineSourceText =
    !sourcePath && typeof renderedInput.sourceText === 'string' && renderedInput.sourceText.trim()
      ? renderedInput.sourceText.trim()
      : null
  let localVerificationSource: Awaited<ReturnType<typeof resolveArtifactSourceInput>> | null = null
  if (sourcePath || inlineSourceText) {
    const callerBot = run.initiatedByBotId
      ? (runtime.bots.list().find((b) => b.id === run.initiatedByBotId) ?? null)
      : null
    const rawSourcePathTemplate = node.verifyAgainstSourcePathTemplate?.trim() ?? ''
    const isPureOwnerEvalReplay =
      run.triggerKind === 'eval_replay' && isPureOwnerEvalReplayRun(run.runId)
    const isOwnerDirectInputSource =
      (run.triggerKind === 'owner' || isPureOwnerEvalReplay) &&
      run.provenance === 'owner' &&
      run.actsForOwner &&
      run.initiatedByBotId === null &&
      run.parentRunId === null &&
      /^\{\{[ \t]{0,8}input\.[A-Za-z0-9_-]{1,64}[ \t]{0,8}\}\}$/.test(rawSourcePathTemplate)
    const hasAgentTemplatedSourcePath =
      rawSourcePathTemplate.includes('{{') && !isOwnerDirectInputSource
    localVerificationSource = await resolveArtifactSourceInput({
      runtime,
      ...(sourcePath ? { filePath: sourcePath } : { text: inlineSourceText ?? undefined }),
      sourceLabel: sourcePath ?? node.title,
      worktreeId: args.workspace?.effectiveWorktreeId ?? run.worktreeId ?? undefined,
      workspaceRootOverride: args.workspace?.isFolderSnapshot ? args.workspace.path : undefined,
      isAgentCaller:
        !run.actsForOwner ||
        run.provenance !== 'owner' ||
        run.initiatedByBotId !== null ||
        (run.triggerKind === 'eval_replay' && !isPureOwnerEvalReplay) ||
        hasAgentTemplatedSourcePath,
      actsForOwner: run.actsForOwner && !isUntrustedEventPipelineRun(run),
      callerBotId: callerBot?.id ?? run.initiatedByBotId,
      callerBotFolder: callerBot?.folder ?? null,
      includeSharedBrain: false
    })
    const scrubbedExcerpt = scrubA2aOutboundText(localVerificationSource.text, vaultSecrets).slice(
      0,
      12_000
    )
    if (sourcePath) {
      delete safeInput.sourceText
    }
    if (scrubbedExcerpt && !safeInput.sourceExcerpt) {
      safeInput.sourceExcerpt = scrubbedExcerpt
    }
  }
  const promptWithSource =
    typeof safeInput.sourceExcerpt === 'string' && safeInput.sourceExcerpt && !prompt.includes(safeInput.sourceExcerpt.slice(0, 80))
      ? `${prompt}\n\n[Source Excerpt]\n${safeInput.sourceExcerpt}`
      : prompt
  const safePrompt = scrubA2aOutboundText(promptWithSource, vaultSecrets)
  let peer: Awaited<ReturnType<typeof runtime.pelagoA2a.sendToPeer>>['peer']
  let task: Awaited<ReturnType<typeof runtime.pelagoA2a.sendToPeer>>['task']
  const remotePayloadDigest = createHash('sha256')
    .update(
      JSON.stringify({
        peerId: node.peerId,
        skillId: node.skillId,
        text: safePrompt,
        data: canonicalizeJson(safeInput)
      })
    )
    .digest('hex')
  try {
    // Reuse messageId on identical crash/timeout recovery retries; mint a fresh
    // ID on a new loop iteration, explicit resume from terminal failure, or
    // changed request payload so peers never replay stale failures or throw 409.
    const iterations = Object.entries(run.cursor.loopIterations).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0
    )
    const resumeGen = run.cursor.resumeGeneration ?? 0
    const digest = createHash('sha256')
      .update(JSON.stringify([run.runId, node.id, iterations, resumeGen, remotePayloadDigest]))
      .digest('hex')
    const sent = await runtime.pelagoA2a.sendToPeer({
      messageId: `msg_${digest}`,
      peerId: node.peerId,
      skillId: node.skillId,
      text: safePrompt,
      data: safeInput,
      timeoutMs: node.timeoutMs,
      signal
    })
    peer = sent.peer
    task = sent.task
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : 'Remote A2A dispatch failed.'
    throw new Error(scrubDirectToolText(rawMsg, vaultSecrets).slice(0, 500))
  }
  if (task.status.state !== 'completed') {
    const rawParts = Array.isArray(task.status.message?.parts) ? task.status.message.parts : []
    const textPart = rawParts.find(
      (p) =>
        p &&
        typeof p === 'object' &&
        p.kind === 'text' &&
        typeof p.text === 'string' &&
        p.text.trim()
    )
    const rawErr =
      textPart && textPart.kind === 'text'
        ? textPart.text.trim()
        : `Remote A2A peer "${peer.name}" ended with state "${task.status.state}".`
    throw new Error(scrubDirectToolText(rawErr, vaultSecrets).slice(0, 500))
  }

  const { summaryText, data } = decodeA2aTaskPayload(task, vaultSecrets)
  let output: Record<string, unknown> = {
    ...data,
    summary: summaryText.slice(0, 4_000),
    remotePeerId: peer.peerId,
    remoteTaskId: task.id
  }
  if (Buffer.byteLength(JSON.stringify(output), 'utf8') > PELAGO_PIPELINE_MAX_STATE_BYTES) {
    output = {
      summary: summaryText.slice(0, 4_000),
      remotePeerId: peer.peerId,
      remoteTaskId: task.id,
      truncated: true
    }
  }

  const artifactIds: string[] = []
  let verification: PelagoVerificationSummary | null = null

  if (localVerificationSource) {
    const claims = extractClaimsFromA2aTask(data, summaryText)
    const artifact = verifyClaimsDeterministically({
      title: `${node.title} · A2A (${peer.name})`,
      description: `0-token local verification of remote A2A task ${task.id}`,
      producerKind: 'a2a_remote',
      producerBotId: null,
      taskId: task.id,
      contextId: run.correlationId,
      worktreeId: run.worktreeId,
      source: localVerificationSource,
      claims,
      summaryText,
      structuredData: output,
      vaultSecrets,
      metadata: {
        peerId: peer.peerId,
        peerName: peer.name,
        remoteSkillId: node.skillId ?? null,
        pipelineRunId: run.runId
      }
    })
    const saved = await runtime.pelagoArtifacts.save(artifact)
    artifactIds.push(saved.artifactId)
    verification = saved.verification
  }

  return {
    remoteTaskId: task.id,
    output,
    artifactIds,
    verification,
    costUsd: 0
  }
}
