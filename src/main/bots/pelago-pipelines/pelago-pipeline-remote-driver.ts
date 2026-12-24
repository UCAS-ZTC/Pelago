// Host driver for `remote_agent_step`: calls A2A peer and wraps outputs into local 0-token VerifiedArtifacts.
import { createHash } from 'node:crypto'
import type { PelagoA2aTask } from '../../../shared/pelago-a2a/pelago-a2a-contract'
import {
  PELAGO_PIPELINE_MAX_STATE_BYTES,
  type PelagoPipelineRemoteAgentStepNode,
  type PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoClaimInput,
  PelagoVerificationSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { scrubA2aOutboundText } from '../../pelago-a2a/pelago-a2a-card-projector'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { verifyClaimsDeterministically } from '../../pelago-grounding/pelago-grounded-artifact-builder'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { resolveArtifactSourceInput } from '../pelago-artifacts/pelago-artifact-source-reader'
import { isPureOwnerEvalReplayRun } from './pelago-pipeline-dryrun-artifacts'
import { isUntrustedEventPipelineRun, type RemoteStepExecOutcome } from './pelago-pipeline-signals'
import type { PelagoPipelineWorkspaceContext } from './pelago-pipeline-workspace-binding'

function scrubRemoteValue(value: unknown, secrets: readonly string[], depth = 6): unknown {
  if (depth < 0) {
    return null
  }
  if (typeof value === 'string') {
    return scrubA2aOutboundText(value, secrets)
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubRemoteValue(item, secrets, depth - 1))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype' && k !== 'absolutePath') {
        out[k] = scrubRemoteValue(v, secrets, depth - 1)
      }
    }
    return out
  }
  return value
}

/** Extracts candidate claims from a remote A2A task for local 0-Token zero-trust verification. */
export function extractClaimsFromA2aTask(
  mergedData: Record<string, unknown>,
  summaryText: string
): PelagoClaimInput[] {
  const claims: PelagoClaimInput[] = []
  const rawClaims = Array.isArray(mergedData.claims) ? mergedData.claims : []
  for (const entry of rawClaims.slice(0, 100)) {
    if (typeof entry === 'string' && entry.trim()) {
      claims.push({ extractionClass: 'remote_claim', extractionText: entry.trim().slice(0, 500) })
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>
      const text =
        typeof obj.extractionText === 'string'
          ? obj.extractionText.trim()
          : typeof obj.text === 'string'
            ? obj.text.trim()
            : ''
      if (text) {
        const cls =
          typeof obj.extractionClass === 'string' && obj.extractionClass.trim()
            ? obj.extractionClass.trim().slice(0, 64)
            : 'remote_claim'
        claims.push({ extractionClass: cls, extractionText: text.slice(0, 500) })
      }
    }
  }
  if (claims.length > 0) {
    return claims
  }
  // Fallback: split non-empty lines from remote summary text for deterministic alignment.
  for (const line of summaryText.split(/\r?\n/)) {
    const cleaned = line.replace(/^[\s\-*•\d.)]+/, '').trim()
    if (cleaned.length >= 4 && claims.length < 40) {
      claims.push({ extractionClass: 'remote_statement', extractionText: cleaned.slice(0, 500) })
    }
  }
  return claims
}

function decodeA2aTaskPayload(
  task: PelagoA2aTask,
  secrets: readonly string[]
): { summaryText: string; data: Record<string, unknown> } {
  const texts: string[] = []
  let data: Record<string, unknown> = {}
  const collectParts = (parts: unknown) => {
    if (!Array.isArray(parts)) {
      return
    }
    for (const part of parts) {
      if (!part || typeof part !== 'object' || Array.isArray(part)) {
        continue
      }
      const p = part as Record<string, unknown>
      if (p.kind === 'text' && typeof p.text === 'string' && p.text.trim()) {
        texts.push(scrubDirectToolText(p.text, secrets))
      } else if (
        p.kind === 'data' &&
        p.data &&
        typeof p.data === 'object' &&
        !Array.isArray(p.data) &&
        !hasForbiddenJsonKey(p.data)
      ) {
        const clean = scrubRemoteValue(p.data, secrets)
        if (clean && typeof clean === 'object' && !Array.isArray(clean)) {
          data = { ...data, ...(clean as Record<string, unknown>) }
        }
      }
    }
  }
  collectParts(task.status.message?.parts)
  if (Array.isArray(task.artifacts)) {
    for (const art of task.artifacts) {
      if (art && typeof art === 'object') {
        collectParts(art.parts)
      }
    }
  }
  const summaryText =
    texts.join('\n\n').trim() ||
    (typeof data.summary === 'string' ? data.summary : JSON.stringify(data).slice(0, 2_000))
  return { summaryText, data }
}

/** Dispatches a `remote_agent_step` to a registered A2A peer and optionally grounds claims locally at 0 tokens. */
function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJson)
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key]
      if (entry !== undefined) {
        sorted[key] = canonicalizeJson(entry)
      }
    }
    return sorted
  }
  return value
}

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
