// Input validation and initial run record builder for Pelago SOP pipeline launches.
import { randomUUID } from 'node:crypto'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import type { StartPipelineRunInput } from './pelago-pipeline-engine'

const MAX_PIPELINE_RUN_INPUT_BYTES = 65_536

export function buildInitialPipelineRun(params: {
  def: PelagoPipelineDefinition
  input: StartPipelineRunInput
  depth: number
  now: number
}): { run: PelagoPipelineRun; effectiveDef: PelagoPipelineDefinition } {
  const { def, input, depth, now } = params
  const runInput = input.input ?? {}
  if (hasForbiddenJsonKey(runInput)) {
    throw new Error('Pipeline input contains forbidden keys.')
  }
  if (Buffer.byteLength(JSON.stringify(runInput), 'utf8') > MAX_PIPELINE_RUN_INPUT_BYTES) {
    throw new Error(`Pipeline input exceeds ${MAX_PIPELINE_RUN_INPUT_BYTES} byte cap.`)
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

  const run: PelagoPipelineRun = {
    runId: `prun_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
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
    worktreeId: input.worktreeId ?? null,
    input: runInput,
    state: structuredClone(def.defaultState),
    cursor: {
      completedNodeIds: [],
      loopIterations: {},
      ...(input.a2aCallerTokenId ? { a2aCallerTokenId: input.a2aCallerTokenId } : {}),
      ...(typeof effectiveDef.maxTotalCostUsd === 'number' &&
      effectiveDef.maxTotalCostUsd !== def.maxTotalCostUsd
        ? { effectiveMaxTotalCostUsd: effectiveDef.maxTotalCostUsd }
        : {}),
      ancestorPipelineIds: [...(input.ancestorPipelineIds ?? [])],
      totalStepExecutions: 0
    },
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
