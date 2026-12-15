// Portable `.pelago-pipeline.json` single-blueprint export & fail-closed import (0 deps, secret-redacted, schedule-disarmed).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  hasForbiddenJsonKey,
  redactUnknownSnapshotTree,
  scanPelagoSnapshotSecrets,
  type PelagoSnapshotSecretFinding
} from './pelago-company-snapshot-redaction'
import {
  collectPipelineBotTargets,
  collectPipelineRemotePeerIds,
  collectPipelineShellGates,
  collectPipelineSubpipelineIds,
  pipelineContainsImSink,
  pipelineContainsSharedSink,
  pipelineContainsShellGate,
  pipelineContainsWriteFileSink,
  validatePipelineAstStructure,
  type PelagoPipelineShellGatePreview
} from './pelago-pipeline-ast-checks'
import {
  PELAGO_MAX_PIPELINE_DEPTH,
  type PelagoPipelineDefinition,
  type PelagoPipelineNode,
  type PelagoPipelineSequenceNode,
  type PelagoPipelineStepSink
} from './pelago-pipeline-contract'
import { PelagoPipelineUpsertParams } from './pelago-pipeline-rpc-params'

export const PELAGO_PIPELINE_BLUEPRINT_SCHEMA_VERSION = 1 as const
export const PELAGO_PIPELINE_BLUEPRINT_KIND = 'pelago-pipeline-blueprint' as const
export const PELAGO_PIPELINE_BLUEPRINT_MAX_BYTES = 256 * 1024

const WINDOWS_RESERVED_BASENAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

export const PelagoBlueprintPipelinePayloadSchema = lazyZodSchema(() =>
  PelagoPipelineUpsertParams.omit({ callerSessionId: true, botToken: true, reason: true })
)
export type PelagoBlueprintPipelinePayload = z.infer<typeof PelagoBlueprintPipelinePayloadSchema>

export const PelagoPipelineBlueprintFileSchema = lazyZodSchema(() =>
  z.strictObject({
    schemaVersion: z.literal(PELAGO_PIPELINE_BLUEPRINT_SCHEMA_VERSION),
    kind: z.literal(PELAGO_PIPELINE_BLUEPRINT_KIND),
    exportedAt: z.string().trim().min(1).max(64),
    pipeline: PelagoBlueprintPipelinePayloadSchema
  })
)
export type PelagoPipelineBlueprintFile = z.infer<typeof PelagoPipelineBlueprintFileSchema>

export type PelagoPipelineBlueprintExportResult = {
  file: PelagoPipelineBlueprintFile
  json: string
  filename: string
  redactedFindings: PelagoSnapshotSecretFinding[]
}

export type PelagoPipelineBlueprintParseResult =
  | {
      ok: true
      file: PelagoPipelineBlueprintFile
      shellGates: PelagoPipelineShellGatePreview[]
      hasShellGate: boolean
      hasRemoteAgent: boolean
      remotePeerIds: string[]
      hasSubpipeline: boolean
      subpipelineIds: string[]
      hasSharedSink: boolean
      hasImSink: boolean
      hasWriteFileSink: boolean
      concreteBotTargets: string[]
      hasSchedule: boolean
      secretFindings: PelagoSnapshotSecretFinding[]
    }
  | { ok: false; error: string }

function stripHostLocalSinkIds(sink: PelagoPipelineStepSink): PelagoPipelineStepSink {
  if (sink.kind === 'upsert_card' || sink.kind === 'patch_card') {
    const { ownerBotId: _ignored, ...rest } = sink
    return rest
  }
  if (sink.kind === 'append_memory') {
    const { botId: _ignoredBot, departmentId: _ignoredDept, ...rest } = sink
    return rest
  }
  return sink
}

function sanitizeNodeHostRefs<T extends PelagoPipelineNode>(node: T): T {
  if (node.kind === 'agent_step' || node.kind === 'remote_agent_step') {
    return node.sinks?.length ? { ...node, sinks: node.sinks.map(stripHostLocalSinkIds) } : node
  }
  if (node.kind === 'sequence') {
    return { ...node, steps: node.steps.map(sanitizeNodeHostRefs) }
  }
  if (node.kind === 'parallel') {
    return { ...node, branches: node.branches.map(sanitizeNodeHostRefs) }
  }
  if (node.kind === 'loop') {
    return { ...node, body: node.body.map(sanitizeNodeHostRefs) }
  }
  if (node.kind === 'branch') {
    return {
      ...node,
      thenSteps: node.thenSteps.map(sanitizeNodeHostRefs),
      ...(node.elseSteps ? { elseSteps: node.elseSteps.map(sanitizeNodeHostRefs) } : {})
    }
  }
  return node
}

function sanitizeBlueprintPipeline(
  pipeline: PelagoBlueprintPipelinePayload
): PelagoBlueprintPipelinePayload {
  return {
    ...pipeline,
    rootNode: sanitizeNodeHostRefs(pipeline.rootNode),
    ownerBotId: null,
    schedule: pipeline.schedule ? { ...pipeline.schedule, enabled: false, worktreeId: null } : null
  }
}

function redactBlueprintPipeline(
  pipeline: PelagoBlueprintPipelinePayload
):
  | { ok: true; cleaned: PelagoBlueprintPipelinePayload; findings: PelagoSnapshotSecretFinding[] }
  | { ok: false; error: string } {
  // Wrap under `pipelines[0]` so shared STRICT_IDENTIFIER_PATH & MAX_LEN_RULES apply identically.
  const wrapped = { pipelines: [pipeline] }
  const findings = scanPelagoSnapshotSecrets(wrapped)
  const redacted = redactUnknownSnapshotTree(wrapped) as { pipelines: unknown[] }
  const parsed = PelagoBlueprintPipelinePayloadSchema.safeParse(redacted.pipelines[0])
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = issue?.path?.length ? `${issue.path.join('.')}: ` : ''
    return { ok: false, error: `${path}${issue?.message ?? 'Invalid blueprint after redaction.'}` }
  }
  return { ok: true, cleaned: parsed.data, findings }
}

/** Formats a safe filename slug for a single-blueprint download (guards dotfiles & Windows reserved basenames). */
export function buildPipelineBlueprintFilename(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 48)
    .replace(/^[-.]+|[-.]+$/g, '')
  const safe = !slug || WINDOWS_RESERVED_BASENAME_RE.test(slug) ? 'pipeline' : slug
  return `${safe}.pelago-pipeline.json`
}

/** Collects direct AND transitive shell gates invoked via referenced local subpipelines (cycle-safe). */
export function collectTransitiveBlueprintShellGates(
  rootNode: PelagoPipelineSequenceNode,
  existingPipelines: readonly Pick<PelagoPipelineDefinition, 'pipelineId' | 'rootNode'>[]
): (PelagoPipelineShellGatePreview & { sourcePipelineId?: string })[] {
  const byId = new Map(existingPipelines.map((p) => [p.pipelineId, p]))
  const results: (PelagoPipelineShellGatePreview & { sourcePipelineId?: string })[] =
    collectPipelineShellGates(rootNode)
  const visited = new Set<string>()
  const walkChildren = (node: PelagoPipelineNode, depth: number): void => {
    if (depth >= PELAGO_MAX_PIPELINE_DEPTH) {
      return
    }
    for (const childId of collectPipelineSubpipelineIds(node)) {
      if (visited.has(childId)) {
        continue
      }
      visited.add(childId)
      const child = byId.get(childId)
      if (!child) {
        continue
      }
      for (const gate of collectPipelineShellGates(child.rootNode)) {
        results.push({ ...gate, sourcePipelineId: childId })
      }
      walkChildren(child.rootNode, depth + 1)
    }
  }
  walkChildren(rootNode, 0)
  return results
}

/** Exports a single SOP pipeline definition into a secret-redacted, schedule-disarmed `.pelago-pipeline.json` document. */
export function exportPelagoPipelineBlueprint(
  pipeline: PelagoPipelineDefinition,
  options?: { now?: () => Date }
): PelagoPipelineBlueprintExportResult {
  const candidate = sanitizeBlueprintPipeline({
    name: pipeline.name,
    description: pipeline.description,
    enabled: true,
    rootNode: structuredClone(pipeline.rootNode),
    ...(Object.keys(pipeline.defaultState).length > 0
      ? { defaultState: structuredClone(pipeline.defaultState) }
      : {}),
    schedule: pipeline.schedule ? structuredClone(pipeline.schedule) : null,
    maxTotalCostUsd: pipeline.maxTotalCostUsd,
    maxDurationMs: pipeline.maxDurationMs,
    maxConcurrentRuns: pipeline.maxConcurrentRuns,
    cooldownMs: pipeline.cooldownMs,
    ownerBotId: null
  })
  const redacted = redactBlueprintPipeline(candidate)
  if (!redacted.ok) {
    throw new Error(redacted.error)
  }
  const astError = validatePipelineAstStructure(
    redacted.cleaned.rootNode,
    redacted.cleaned.defaultState
  )
  if (astError) {
    throw new Error(astError)
  }
  const file = PelagoPipelineBlueprintFileSchema.parse({
    schemaVersion: PELAGO_PIPELINE_BLUEPRINT_SCHEMA_VERSION,
    kind: PELAGO_PIPELINE_BLUEPRINT_KIND,
    exportedAt: (options?.now ? options.now() : new Date()).toISOString(),
    pipeline: redacted.cleaned
  })
  return {
    file,
    json: `${JSON.stringify(file, null, 2)}\n`,
    filename: buildPipelineBlueprintFilename(redacted.cleaned.name),
    redactedFindings: redacted.findings
  }
}

/** Fail-closed parser for `.pelago-pipeline.json` files: enforces byte cap, prototype guard, strict schema, redaction, AST checks, and schedule disarming. */
export function parsePelagoPipelineBlueprintJson(
  rawJson: string
): PelagoPipelineBlueprintParseResult {
  if (
    rawJson.length > PELAGO_PIPELINE_BLUEPRINT_MAX_BYTES ||
    new TextEncoder().encode(rawJson).byteLength > PELAGO_PIPELINE_BLUEPRINT_MAX_BYTES
  ) {
    return { ok: false, error: 'Pipeline blueprint exceeds the 256 KB size limit.' }
  }
  let parsedRaw: unknown
  try {
    parsedRaw = JSON.parse(rawJson)
  } catch {
    return { ok: false, error: 'Invalid JSON syntax in pipeline blueprint.' }
  }
  if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
    return { ok: false, error: 'Pipeline blueprint root must be a JSON object.' }
  }
  if (hasForbiddenJsonKey(parsedRaw)) {
    return {
      ok: false,
      error: 'Pipeline blueprint contains forbidden prototype keys or exceeds max nesting depth.'
    }
  }
  const checked = PelagoPipelineBlueprintFileSchema.safeParse(parsedRaw)
  if (!checked.success) {
    const issue = checked.error.issues[0]
    const path = issue?.path?.length ? `${issue.path.join('.')}: ` : ''
    return { ok: false, error: `${path}${issue?.message ?? 'Invalid pipeline blueprint.'}` }
  }
  const hasSchedule = Boolean(checked.data.pipeline.schedule)
  const redacted = redactBlueprintPipeline(sanitizeBlueprintPipeline(checked.data.pipeline))
  if (!redacted.ok) {
    return { ok: false, error: redacted.error }
  }
  const cleaned = redacted.cleaned
  const astError = validatePipelineAstStructure(
    cleaned.rootNode,
    cleaned.defaultState,
    cleaned.pipelineId
  )
  if (astError) {
    return { ok: false, error: astError }
  }
  const shellGates = collectPipelineShellGates(cleaned.rootNode)
  const remotePeerIds = collectPipelineRemotePeerIds(cleaned.rootNode)
  const subpipelineIds = collectPipelineSubpipelineIds(cleaned.rootNode)
  const concreteBotTargets = collectPipelineBotTargets(cleaned.rootNode).filter(
    (target) => !target.startsWith('$')
  )
  return {
    ok: true,
    file: { ...checked.data, pipeline: cleaned },
    shellGates,
    hasShellGate: shellGates.length > 0,
    hasRemoteAgent: remotePeerIds.length > 0,
    remotePeerIds,
    hasSubpipeline: subpipelineIds.length > 0,
    subpipelineIds,
    hasSharedSink: pipelineContainsSharedSink(cleaned.rootNode),
    hasImSink: pipelineContainsImSink(cleaned.rootNode),
    hasWriteFileSink: pipelineContainsWriteFileSink(cleaned.rootNode),
    concreteBotTargets,
    hasSchedule,
    secretFindings: redacted.findings
  }
}

/** Converts a parsed blueprint into a safe `pelago.pipelines.upsert` payload (blocks shell gates unless explicitly approved). */
export function blueprintToUpsertPayload(
  file: PelagoPipelineBlueprintFile,
  options?: { allowShellGates?: boolean; preservePipelineId?: boolean }
): PelagoBlueprintPipelinePayload {
  const { pipeline } = file
  if (pipelineContainsShellGate(pipeline.rootNode) && options?.allowShellGates !== true) {
    throw new Error(
      'Blueprint contains shell gate commands and requires explicit approval before import.'
    )
  }
  const sanitized = sanitizeBlueprintPipeline(pipeline)
  if (options?.preservePipelineId) {
    return sanitized
  }
  const { pipelineId: _ignoredId, ...withoutId } = sanitized
  return withoutId
}
