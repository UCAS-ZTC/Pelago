// Input validation and initial run record builder for Pelago SOP pipeline launches.
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type {
  PelagoPipelineCursor,
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import type { StartPipelineRunInput } from './pelago-pipeline-engine'

const MAX_PIPELINE_RUN_INPUT_BYTES = 65_536

// The run's primary key is the durable receipt, committed with run_started.
// Scope it to the authenticated caller and never persist the supplied ID verbatim.
export function a2aReceiptId(input: StartPipelineRunInput): string | undefined {
  if (input.triggerKind !== 'a2a' || !input.a2aCallerTokenId || !input.a2aMessageId) {
    return undefined
  }
  const key = JSON.stringify([input.a2aCallerTokenId, input.a2aMessageId])
  return `prun_${createHash('sha256').update(key).digest('hex').slice(0, 32)}`
}

export function computeA2aRawInputDigest(rawInput: Record<string, unknown> | undefined): string {
  const normalized = JSON.stringify(sortJsonKeys(rawInput ?? {}))
  return createHash('sha256').update(normalized).digest('hex')
}

function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonKeys)
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key]
      if (entry !== undefined) {
        out[key] = sortJsonKeys(entry)
      }
    }
    return out
  }
  return value
}

export function checkA2aReplay(
  prior: PelagoPipelineRun, input: StartPipelineRunInput, def: PelagoPipelineDefinition
): PelagoPipelineRun {
  const inputMatches = prior.cursor.a2aRawInputDigest
    ? prior.cursor.a2aRawInputDigest === computeA2aRawInputDigest(input.input)
    : isDeepStrictEqual(
        sortJsonKeys(prior.input),
        sortJsonKeys({ ...def.defaultState, ...input.input })
      )
  if (prior.triggerKind !== 'a2a' || prior.cursor.a2aCallerTokenId !== input.a2aCallerTokenId ||
      prior.pipelineId !== input.pipelineId ||
      (input.correlationId !== undefined && prior.correlationId !== input.correlationId) ||
      !inputMatches) {
    const error = new Error('A2A messageId was already used for a different request.')
    error.name = 'A2aMessageConflictError'
    throw error
  }
  return prior
}

export function buildInitialPipelineRun(params: {
  def: PelagoPipelineDefinition
  input: StartPipelineRunInput
  depth: number
  now: number
}): { run: PelagoPipelineRun; effectiveDef: PelagoPipelineDefinition } {
  const { def, input, depth, now } = params
  const runInput = input.input ?? {}
  if (hasForbiddenJsonKey(runInput) || hasForbiddenJsonKey(def.defaultState)) {
    throw new Error('Pipeline input or defaultState contains forbidden keys.')
  }
  const normalizedRunInput: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(runInput)) {
    normalizedRunInput[k] = typeof v === 'string' && v.trim() === '' ? '' : v
  }
  const clonedDefaultState = structuredClone(def.defaultState)
  const effectiveInput: Record<string, unknown> = { ...clonedDefaultState, ...normalizedRunInput }
  if (Buffer.byteLength(JSON.stringify(effectiveInput), 'utf8') > MAX_PIPELINE_RUN_INPUT_BYTES) {
    throw new Error(`Pipeline input exceeds ${MAX_PIPELINE_RUN_INPUT_BYTES} byte cap.`)
  }
  if (
    Buffer.byteLength(JSON.stringify(clonedDefaultState), 'utf8') > MAX_PIPELINE_RUN_INPUT_BYTES
  ) {
    throw new Error(`Pipeline defaultState exceeds ${MAX_PIPELINE_RUN_INPUT_BYTES} byte cap.`)
  }

  const effectiveDef: PelagoPipelineDefinition =
    typeof input.maxTotalCostUsdOverride === 'number' &&
    Number.isFinite(input.maxTotalCostUsdOverride)
      ? {
          ...def,
          maxTotalCostUsd:
            def.maxTotalCostUsd === null
              ? input.maxTotalCostUsdOverride
              : Math.min(def.maxTotalCostUsd, input.maxTotalCostUsdOverride)
        }
      : def

  const cursor: PelagoPipelineCursor = {
    completedNodeIds: [],
    loopIterations: {},
    ...(input.a2aCallerTokenId ? { a2aCallerTokenId: input.a2aCallerTokenId } : {}),
    ...(input.triggerKind === 'a2a' && input.a2aMessageId
      ? { a2aRawInputDigest: computeA2aRawInputDigest(input.input) }
      : {}),
    ...(typeof input.maxTotalCostUsdOverride === 'number' &&
    Number.isFinite(input.maxTotalCostUsdOverride) &&
    typeof effectiveDef.maxTotalCostUsd === 'number'
      ? { effectiveMaxTotalCostUsd: effectiveDef.maxTotalCostUsd }
      : {}),
    ancestorPipelineIds: [...(input.ancestorPipelineIds ?? [])],
    ...(input.trial ? { trialOfRevision: input.trial.revision } : {}),
    ...(input.originSessionId ? { originSessionId: input.originSessionId } : {}),
    totalStepExecutions: 0
  }
  if (typeof input.untrustedEventSource === 'boolean') {
    Reflect.set(cursor, 'untrustedEventSource', input.untrustedEventSource)
  }
  if (typeof input.sourceEventRuleId === 'string' && input.sourceEventRuleId.trim()) {
    Reflect.set(cursor, 'sourceEventRuleId', input.sourceEventRuleId.trim())
  }
  if (typeof input.sourceEventDispatchId === 'string' && input.sourceEventDispatchId.trim()) {
    Reflect.set(cursor, 'sourceEventDispatchId', input.sourceEventDispatchId.trim())
  }
  if (input.inheritedFolderSnapshot) {
    cursor.folderSnapshot = input.inheritedFolderSnapshot
  }

  const run: PelagoPipelineRun = {
    runId: a2aReceiptId(input) ?? `prun_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    pipelineId: def.pipelineId,
    pipelineVersion: def.version,
    pipelineName: def.name,
    status: 'submitted',
    pausedReason: null,
    pauseRequested: false,
    triggerKind: input.triggerKind,
    provenance: input.provenance,
    actsForOwner: input.provenance === 'owner' && input.actsForOwner,
    initiatedByBotId: input.initiatedByBotId ?? null,
    correlationId: input.correlationId ?? `corr_${randomUUID().slice(0, 12)}`,
    parentRunId: input.parentRunId ?? null,
    pipelineDepth: depth,
    dryRunSinks: input.dryRunSinks === true,
    modelOverrides: input.modelOverrides ?? [],
    worktreeId:
      input.worktreeId !== undefined
        ? input.worktreeId
        : input.provenance === 'owner' &&
            input.actsForOwner &&
            input.triggerKind !== 'a2a' &&
            input.untrustedEventSource !== true
          ? (def.defaultWorktreeId ?? null)
          : null,
    input: effectiveInput,
    state: structuredClone(clonedDefaultState),
    cursor,
    artifactIds: [],
    output: null,
    errorMessage: null,
    totalCostUsd: 0,
    startedAt: null,
    updatedAt: now,
    settledAt: null,
    createdAt: now
  }
  return { run, effectiveDef }
}
