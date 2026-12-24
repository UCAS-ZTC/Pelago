// Lazy Zod RPC parameter schemas for Pelago SOP Pipelines (`pelago.pipelines.*`).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'
import {
  PELAGO_PIPELINE_ID_PATTERN,
  PELAGO_PIPELINE_MAX_CONCURRENT_RUNS,
  PELAGO_PIPELINE_RUN_ID_PATTERN
} from './pelago-pipeline-contract'
import {
  PelagoPipelineModelOverrideSchema,
  PelagoPipelineScheduleSchema,
  PelagoPipelineSequenceNodeSchema,
  isSafeBoundedRecord
} from './pelago-pipeline-node-schema'
import { PELAGO_TASK_STATES } from './pelago-verified-artifact-contract'

const MAX_INPUT_JSON_CHARS = 65_536

export const PelagoPipelineListParams = lazyZodSchema(() =>
  z.strictObject({
    enabledOnly: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineGetParams = lazyZodSchema(() =>
  z.strictObject({
    pipelineId: z.string().regex(PELAGO_PIPELINE_ID_PATTERN),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineUpsertParams = lazyZodSchema(() =>
  z.strictObject({
    pipelineId: z.string().regex(PELAGO_PIPELINE_ID_PATTERN).optional(),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).nullable().optional(),
    enabled: z.boolean().optional(),
    rootNode: PelagoPipelineSequenceNodeSchema,
    defaultState: z
      .record(z.string(), z.unknown())
      .refine(isSafeBoundedRecord(MAX_INPUT_JSON_CHARS), 'defaultState invalid or too large')
      .optional(),
    defaultWorktreeId: z.string().trim().min(1).max(200).nullable().optional(),
    requiresWorkspace: z.boolean().optional(),
    schedule: PelagoPipelineScheduleSchema.nullable().optional(),
    maxTotalCostUsd: z.number().min(0.001).max(500).nullable().optional(),
    maxDurationMs: z
      .number()
      .int()
      .min(5_000)
      .max(24 * 60 * 60_000)
      .nullable()
      .optional(),
    maxConcurrentRuns: z.number().int().min(1).max(PELAGO_PIPELINE_MAX_CONCURRENT_RUNS).optional(),
    cooldownMs: z
      .number()
      .int()
      .min(0)
      .max(24 * 60 * 60_000)
      .optional(),
    ownerBotId: z.string().trim().min(1).max(120).nullable().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineToggleParams = lazyZodSchema(() =>
  z.strictObject({
    pipelineId: z.string().regex(PELAGO_PIPELINE_ID_PATTERN),
    enabled: z.boolean(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineDeleteParams = lazyZodSchema(() =>
  z.strictObject({
    pipelineId: z.string().regex(PELAGO_PIPELINE_ID_PATTERN),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineRunStartParams = lazyZodSchema(() =>
  z.strictObject({
    pipelineId: z.string().regex(PELAGO_PIPELINE_ID_PATTERN),
    input: z
      .record(z.string(), z.unknown())
      .refine(isSafeBoundedRecord(MAX_INPUT_JSON_CHARS), 'input invalid or too large')
      .optional(),
    worktreeId: z.string().trim().min(1).max(200).optional(),
    dryRunSinks: z.boolean().optional(),
    modelOverrides: z.array(PelagoPipelineModelOverrideSchema).max(16).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineRunsListParams = lazyZodSchema(() =>
  z.strictObject({
    pipelineId: z.string().regex(PELAGO_PIPELINE_ID_PATTERN).optional(),
    status: z.enum(PELAGO_TASK_STATES).optional(),
    limit: z.number().int().min(1).max(200).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineRunGetParams = lazyZodSchema(() =>
  z.strictObject({
    runId: z.string().regex(PELAGO_PIPELINE_RUN_ID_PATTERN),
    includeTrajectory: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineRunPauseParams = lazyZodSchema(() =>
  z.strictObject({
    runId: z.string().regex(PELAGO_PIPELINE_RUN_ID_PATTERN),
    interrupt: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineRunResumeParams = lazyZodSchema(() =>
  z.strictObject({
    runId: z.string().regex(PELAGO_PIPELINE_RUN_ID_PATTERN),
    note: z.string().trim().max(2_000).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineRunCancelParams = lazyZodSchema(() =>
  z.strictObject({
    runId: z.string().regex(PELAGO_PIPELINE_RUN_ID_PATTERN),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineGateDecideParams = lazyZodSchema(() =>
  z.strictObject({
    runId: z.string().regex(PELAGO_PIPELINE_RUN_ID_PATTERN),
    decision: z.enum(['approved', 'rejected']),
    note: z.string().trim().max(2_000).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineEvalCompareParams = lazyZodSchema(() =>
  z.strictObject({
    pipelineId: z.string().regex(PELAGO_PIPELINE_ID_PATTERN),
    baselineRunIds: z.array(z.string().regex(PELAGO_PIPELINE_RUN_ID_PATTERN)).min(1).max(5),
    overrides: z.array(PelagoPipelineModelOverrideSchema).min(1).max(16),
    skipShellGates: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineEvalGetParams = lazyZodSchema(() =>
  z.strictObject({
    evalId: z.string().regex(PELAGO_PIPELINE_RUN_ID_PATTERN),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineEvalListParams = lazyZodSchema(() =>
  z.strictObject({
    pipelineId: z.string().regex(PELAGO_PIPELINE_ID_PATTERN).optional(),
    limit: z.number().int().min(1).max(50).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineScheduleSetParams = lazyZodSchema(() =>
  z.strictObject({
    pipelineId: z.string().regex(PELAGO_PIPELINE_ID_PATTERN),
    schedule: PelagoPipelineScheduleSchema.nullable(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineEvalApplyParams = lazyZodSchema(() =>
  z.strictObject({
    evalId: z.string().regex(PELAGO_PIPELINE_RUN_ID_PATTERN),
    stepIds: z.array(z.string().trim().min(1).max(64)).min(1).max(40).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineDetectTestCommandParams = lazyZodSchema(() =>
  z.strictObject({
    worktreeId: z.string().trim().min(1).max(200),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineRunDiffParams = lazyZodSchema(() =>
  z.strictObject({
    runId: z.string().regex(PELAGO_PIPELINE_RUN_ID_PATTERN),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineRunApplyChangesParams = lazyZodSchema(() =>
  z.strictObject({
    runId: z.string().regex(PELAGO_PIPELINE_RUN_ID_PATTERN),
    force: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineRunRollbackChangesParams = lazyZodSchema(() =>
  z.strictObject({
    runId: z.string().regex(PELAGO_PIPELINE_RUN_ID_PATTERN),
    force: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPipelineRunDiscardChangesParams = lazyZodSchema(() =>
  z.strictObject({
    runId: z.string().regex(PELAGO_PIPELINE_RUN_ID_PATTERN),
    ...pelagoBotCallerFields()
  })
)
