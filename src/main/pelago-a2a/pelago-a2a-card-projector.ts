// Pure Agent Card & Run->A2A Task projectors with zero-leakage scrubbing (no local paths, secrets, or privileged pipelines).
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  PELAGO_A2A_PROTOCOL_VERSION,
  type PelagoA2aAgentCard,
  type PelagoA2aAgentSkill,
  type PelagoA2aMessage,
  type PelagoA2aMessagePart,
  type PelagoA2aServerConfig,
  type PelagoA2aTask,
  type PelagoA2aTaskArtifact
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode,
  PelagoPipelineRun,
  PelagoPipelineTrajectoryEvent
} from '../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { analyzePipelineSecurityScope } from '../bots/pelago-pipelines/pelago-pipeline-security-scope'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'

const FALLBACK_PELAGO_APP_VERSION = '0.1.27'
const MAX_HISTORY_MESSAGES = 50

export type PelagoA2aProjectedTask = PelagoA2aTask & {
  history?: PelagoA2aMessage[]
}

/** Resolves the live Pelago app version for A2A Agent Cards with safe fallback in headless tests. */
export function resolvePelagoA2aAppVersion(explicit?: string): string {
  if (explicit?.trim()) {
    return explicit.trim()
  }
  try {
    return getAppEnvironment().getVersion() || FALLBACK_PELAGO_APP_VERSION
  } catch {
    return FALLBACK_PELAGO_APP_VERSION
  }
}

const QUOTED_LOCAL_PATH_RE =
  /(["'`])(?:\\\\[^\\\s"'`<>\n\r)]+\\|[A-Za-z]:[\\/]|\/(?:Users|home|root|var|etc|tmp|opt|private|mnt|Volumes|Library)\/)(?:(?!\1)[^<>\n\r])+\1/gi
const UNQUOTED_LOCAL_PATH_RE =
  /(?:\\\\[^\\\s"'`<>\n\r)]+\\(?:\\ |[^\s"'`<>\n\r)]*)|[A-Za-z]:[\\/](?:\\ |[^\s"'`<>\n\r)]*)|\/(?:Users|home|root|var|etc|tmp|opt|private|mnt|Volumes|Library)\/(?:\\ |[^\s"'`<>\n\r)]*))/gi

function containsGroundingGate(node: PelagoPipelineNode): boolean {
  if (node.kind === 'gate_step') {
    return node.gate.kind === 'grounding'
  }
  if (node.kind === 'sequence') {
    return node.steps.some(containsGroundingGate)
  }
  if (node.kind === 'parallel') {
    return node.branches.some(containsGroundingGate)
  }
  if (node.kind === 'loop') {
    return node.body.some(containsGroundingGate)
  }
  if (node.kind === 'branch') {
    return (
      node.thenSteps.some(containsGroundingGate) ||
      (node.elseSteps?.some(containsGroundingGate) ?? false)
    )
  }
  return false
}

/**
 * Returns true iff a pipeline is strictly safe to expose to external A2A callers:
 * enabled, tool-less `direct_http` / inline-extract only, zero mutating sinks, zero disk file extraction,
 * zero shell/IM/remote steps, and zero unresolved subpipelines.
 */
export function isPipelineSafeForA2aExposure(
  allDefinitions: readonly PelagoPipelineDefinition[],
  def: PelagoPipelineDefinition
): boolean {
  if (!def.enabled) {
    return false
  }
  const scope = analyzePipelineSecurityScope(allDefinitions, def.rootNode, def.pipelineId)
  return (
    !scope.hasShell &&
    !scope.hasIm &&
    !scope.hasSharedSink &&
    !scope.hasAnySink &&
    !scope.hasToolCapableAgentStep &&
    !scope.hasFileExtraction &&
    !scope.hasRemote &&
    scope.unresolvedChildIds.length === 0
  )
}

/** Builds a standard A2A Agent Card exposing only authorized, non-privileged SOP pipelines. */
export function buildPelagoAgentCard(input: {
  config: PelagoA2aServerConfig
  allDefinitions: readonly PelagoPipelineDefinition[]
  endpointUrl: string
  appVersion: string
  allowedSkillIds?: readonly string[] | null
}): PelagoA2aAgentCard {
  const { config, allDefinitions, endpointUrl, appVersion, allowedSkillIds } = input
  const exposedSet = new Set(config.exposedPipelineIds)
  const allowAll = !allowedSkillIds || allowedSkillIds.includes('*')
  const tokenAllowSet = allowAll ? null : new Set(allowedSkillIds)

  const skills: PelagoA2aAgentSkill[] = []
  for (const def of allDefinitions) {
    if (!exposedSet.has(def.pipelineId)) {
      continue
    }
    if (tokenAllowSet && !tokenAllowSet.has(def.pipelineId)) {
      continue
    }
    if (!isPipelineSafeForA2aExposure(allDefinitions, def)) {
      continue
    }
    const hasGroundingGate = containsGroundingGate(def.rootNode)
    skills.push({
      id: def.pipelineId,
      name: def.name,
      description: def.description?.trim() || `Pelago SOP Pipeline "${def.name}"`,
      tags: hasGroundingGate ? ['pelago', 'sop', 'verified-grounding'] : ['pelago', 'sop'],
      inputModes: ['text/plain', 'application/json'],
      outputModes: ['text/plain', 'application/json'],
      pelago: {
        pipelineId: def.pipelineId,
        hasGroundingGate,
        maxTotalCostUsd: def.maxTotalCostUsd
      }
    })
  }

  return {
    name: config.companyName.trim() || 'Pelago AI Company',
    description:
      config.companyDescription.trim() ||
      'Local-first Verified Agent Pipeline organization powered by Pelago.',
    url: endpointUrl,
    version: appVersion,
    protocolVersion: PELAGO_A2A_PROTOCOL_VERSION,
    capabilities: {
      streaming: true,
      pushNotifications: false,
      stateTransitionHistory: true
    },
    defaultInputModes: ['text/plain', 'application/json'],
    defaultOutputModes: ['text/plain', 'application/json'],
    authentication: {
      schemes: ['Bearer']
    },
    skills,
    pelago: {
      verifiedArtifacts: true,
      groundingEngine: 'utf16-deterministic'
    }
  }
}

export function scrubA2aOutboundText(text: string, secrets: readonly string[]): string {
  return scrubDirectToolText(text, secrets)
    .replace(QUOTED_LOCAL_PATH_RE, '$1<path>$1')
    .replace(UNQUOTED_LOCAL_PATH_RE, '<path>')
}

function scrubOutboundValue(value: unknown, secrets: readonly string[], depth = 6): unknown {
  if (depth < 0) {
    return null
  }
  if (typeof value === 'string') {
    return scrubA2aOutboundText(value, secrets)
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubOutboundValue(item, secrets, depth - 1))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype' && k !== 'absolutePath') {
        const cleanKey = scrubA2aOutboundText(k, secrets)
        if (cleanKey !== '__proto__' && cleanKey !== 'constructor' && cleanKey !== 'prototype') {
          out[cleanKey] = scrubOutboundValue(v, secrets, depth - 1)
        }
      }
    }
    return out
  }
  return value
}

function buildTaskHistory(
  run: PelagoPipelineRun,
  trajectory: readonly PelagoPipelineTrajectoryEvent[] | undefined,
  secrets: readonly string[]
): PelagoA2aMessage[] {
  const history: PelagoA2aMessage[] = []
  const rawPrompt =
    typeof run.input.text === 'string' && run.input.text.trim()
      ? run.input.text.trim()
      : typeof run.input.prompt === 'string' && run.input.prompt.trim()
        ? run.input.prompt.trim()
        : typeof run.input.topic === 'string' && run.input.topic.trim()
          ? run.input.topic.trim()
          : ''
  if (rawPrompt) {
    history.push({
      role: 'user',
      messageId: `${run.runId}:input`,
      taskId: run.runId,
      contextId: run.correlationId,
      parts: [{ kind: 'text', text: scrubA2aOutboundText(rawPrompt, secrets).slice(0, 2_000) }],
      metadata: { timestamp: new Date(run.createdAt || run.startedAt || Date.now()).toISOString() }
    })
  }
  const events = trajectory && trajectory.length > 0 ? trajectory.slice(-MAX_HISTORY_MESSAGES) : []
  for (const ev of events) {
    history.push({
      role: 'agent',
      messageId: ev.eventId,
      taskId: run.runId,
      contextId: run.correlationId,
      parts: [{ kind: 'text', text: scrubA2aOutboundText(ev.summary, secrets).slice(0, 1_000) }],
      metadata: {
        kind: ev.kind,
        ...(ev.nodeId ? { nodeId: ev.nodeId } : {}),
        ...(ev.iteration !== null ? { iteration: ev.iteration } : {}),
        timestamp: new Date(ev.createdAt || Date.now()).toISOString()
      }
    })
  }
  if (events.length === 0) {
    history.push({
      role: 'agent',
      messageId: `${run.runId}:status`,
      taskId: run.runId,
      contextId: run.correlationId,
      parts: [
        {
          kind: 'text',
          text: scrubA2aOutboundText(
            run.errorMessage
              ? `Task ${run.status}: ${run.errorMessage}`
              : `Task transitioned to ${run.status}.`,
            secrets
          ).slice(0, 1_000)
        }
      ],
      metadata: {
        state: run.status,
        timestamp: new Date(run.updatedAt || run.settledAt || Date.now()).toISOString()
      }
    })
  }
  return history
}

/** Projects a local `PelagoPipelineRun` + verified artifacts into a sanitized standard `PelagoA2aTask`. */
export function projectPipelineRunToA2aTask(input: {
  run: PelagoPipelineRun
  artifacts: readonly PelagoVerifiedArtifact[]
  secrets: readonly string[]
  trajectory?: readonly PelagoPipelineTrajectoryEvent[]
}): PelagoA2aProjectedTask {
  const { run, artifacts, secrets, trajectory } = input
  const msgParts: PelagoA2aMessagePart[] = []
  if (run.errorMessage) {
    msgParts.push({ kind: 'text', text: scrubA2aOutboundText(run.errorMessage, secrets) })
  } else if (run.output) {
    const summary = typeof run.output.summary === 'string' ? run.output.summary : null
    if (summary) {
      msgParts.push({ kind: 'text', text: scrubA2aOutboundText(summary, secrets) })
    }
    const cleanData = scrubOutboundValue(run.output, secrets)
    if (cleanData && typeof cleanData === 'object' && !Array.isArray(cleanData)) {
      msgParts.push({ kind: 'data', data: cleanData as Record<string, unknown> })
    }
  }

  const a2aArtifacts: PelagoA2aTaskArtifact[] = artifacts.map((art) => {
    const parts: PelagoA2aMessagePart[] = []
    for (const part of art.parts) {
      if (part.kind === 'text') {
        parts.push({ kind: 'text', text: scrubA2aOutboundText(part.text, secrets) })
      } else if (part.kind === 'data') {
        const clean = scrubOutboundValue(part.data, secrets)
        if (clean && typeof clean === 'object' && !Array.isArray(clean)) {
          parts.push({ kind: 'data', data: clean as Record<string, unknown> })
        }
      }
    }
    return {
      artifactId: art.artifactId,
      name: scrubA2aOutboundText(art.title, secrets),
      ...(art.description ? { description: scrubA2aOutboundText(art.description, secrets) } : {}),
      parts,
      metadata: {
        verification: scrubOutboundValue(art.verification, secrets),
        producerKind: art.producerKind
      }
    }
  })

  return {
    id: run.runId,
    contextId: run.correlationId,
    status: {
      state: run.status,
      timestamp: new Date(run.updatedAt || Date.now()).toISOString(),
      ...(msgParts.length > 0 ? { message: { role: 'agent', parts: msgParts } } : {})
    },
    history: buildTaskHistory(run, trajectory, secrets),
    ...(a2aArtifacts.length > 0 ? { artifacts: a2aArtifacts } : {}),
    metadata: {
      pipelineId: run.pipelineId,
      pipelineVersion: run.pipelineVersion,
      costUsd: run.totalCostUsd,
      verification: run.cursor.lastAgentVerification
        ? scrubOutboundValue(run.cursor.lastAgentVerification, secrets)
        : null
    }
  }
}
