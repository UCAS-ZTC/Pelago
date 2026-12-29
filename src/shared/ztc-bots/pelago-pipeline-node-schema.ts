// Lazy Zod schemas for Pelago SOP Pipeline AST nodes, 0-Token quality gates, sinks, and model overrides.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { buildZtcConditionSchema } from '../ztc-events/ztc-event-schema'
import { PELAGO_MODEL_SPECIALTIES, PELAGO_ROUTABLE_TIERS } from './pelago-model-registry-schema'
import { PELAGO_A2A_ID_PATTERN } from '../pelago-a2a/pelago-a2a-contract'
import {
  PELAGO_MAX_AST_NESTING,
  PELAGO_MAX_LOOP_ITERATIONS,
  PELAGO_MAX_PARALLEL_BRANCHES,
  PELAGO_PIPELINE_ID_PATTERN,
  PELAGO_PIPELINE_OUTPUT_MODES,
  PELAGO_PIPELINE_PERSONA_MODES,
  PELAGO_PIPELINE_STEP_MODES,
  type PelagoPipelineNode,
  type PelagoPipelineSchedule,
  type PelagoPipelineSequenceNode
} from './pelago-pipeline-contract'
import { validatePipelineCron } from './pelago-pipeline-cron'
import {
  buildExtractConfigSchema,
  buildGateSpecSchema,
  buildNodeIdSchema,
  buildStepSinkSchema,
  isSafeBoundedRecord,
  isSafeNodeId
} from './pelago-pipeline-leaf-schemas'

export { isSafeBoundedRecord } from './pelago-pipeline-leaf-schemas'

export function buildPelagoPipelineNodeSchema(
  remainingDepth: number = PELAGO_MAX_AST_NESTING
): z.ZodType<PelagoPipelineNode> {
  const nodeId = buildNodeIdSchema()
  const title = z.string().trim().min(1).max(120)
  const outputKey = z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/)
    .refine(isSafeNodeId, 'Forbidden outputKey')
    .optional()
  const inputTemplate = z
    .record(z.string(), z.unknown())
    .refine(isSafeBoundedRecord(16_384), 'inputTemplate invalid or too large')
    .optional()
  const sink = buildStepSinkSchema()
  const gate = buildGateSpecSchema()
  const extractConfig = buildExtractConfigSchema()
  const condition = buildZtcConditionSchema()

  const agentStep = z.strictObject({
    id: nodeId,
    kind: z.literal('agent_step'),
    title,
    botTarget: title,
    executionMode: z.enum(PELAGO_PIPELINE_STEP_MODES).optional(),
    personaMode: z.enum(PELAGO_PIPELINE_PERSONA_MODES).optional(),
    tier: z.enum(PELAGO_ROUTABLE_TIERS).optional(),
    specialty: z.enum(PELAGO_MODEL_SPECIALTIES).optional(),
    modelSpec: z.string().trim().min(1).max(160).optional(),
    promptTemplate: z.string().trim().min(1).max(12_000),
    outputMode: z.enum(PELAGO_PIPELINE_OUTPUT_MODES).optional(),
    outputKey,
    extractConfig: extractConfig.optional(),
    sinks: z.array(sink).max(6).optional(),
    timeoutMs: z
      .number()
      .int()
      .min(1_000)
      .max(30 * 60_000)
      .optional(),
    retryable: z.boolean().optional(),
    mustUseTools: z
      .array(
        z.strictObject({
          kind: z.enum(['mcp', 'skill', 'program']),
          name: z.string().trim().min(1).max(120),
          operations: z.array(z.string().trim().min(1).max(128)).max(24)
        })
      )
      .max(6)
      .optional(),
    checks: nodeId.optional()
  })

  const gateStep = z.strictObject({
    id: nodeId,
    kind: z.literal('gate_step'),
    title,
    gate,
    onFail: z.enum(['fail', 'pause', 'loop_continue']),
    feedbackTemplate: z.string().max(4_000).optional()
  })

  const subpipelineStep = z.strictObject({
    id: nodeId,
    kind: z.literal('subpipeline'),
    title,
    pipelineId: z.string().trim().regex(PELAGO_PIPELINE_ID_PATTERN),
    inputTemplate,
    outputKey,
    inheritWorktree: z.boolean().optional(),
    timeoutMs: z
      .number()
      .int()
      .min(5_000)
      .max(60 * 60_000)
      .optional()
  })

  const remoteAgentStep = z.strictObject({
    id: nodeId,
    kind: z.literal('remote_agent_step'),
    title,
    peerId: z
      .string()
      .trim()
      .regex(PELAGO_A2A_ID_PATTERN)
      .refine((v) => isSafeNodeId(v) && isSafeNodeId(v.toLowerCase()), 'Forbidden peerId'),
    skillId: title.optional(),
    promptTemplate: z.string().trim().min(1).max(12_000),
    inputTemplate,
    verifyAgainstSourcePathTemplate: z.string().trim().min(1).max(1_024).optional(),
    outputKey,
    sinks: z.array(sink).max(6).optional(),
    timeoutMs: z
      .number()
      .int()
      .min(2_000)
      .max(30 * 60_000)
      .optional()
  })

  if (remainingDepth <= 0) {
    return z.discriminatedUnion('kind', [agentStep, remoteAgentStep, gateStep, subpipelineStep])
  }

  const childSchema = z.lazy(() => buildPelagoPipelineNodeSchema(remainingDepth - 1))
  return z.discriminatedUnion('kind', [
    agentStep,
    remoteAgentStep,
    gateStep,
    subpipelineStep,
    z.strictObject({
      id: nodeId,
      kind: z.literal('branch'),
      title,
      when: condition,
      thenSteps: z.array(childSchema).min(1).max(16),
      elseSteps: z.array(childSchema).max(16).optional()
    }),
    z.strictObject({
      id: nodeId,
      kind: z.literal('parallel'),
      title,
      branches: z.array(childSchema).min(1).max(PELAGO_MAX_PARALLEL_BRANCHES),
      joinPolicy: z.enum(['all', 'best_effort']).optional(),
      maxConcurrency: z.number().int().min(1).max(PELAGO_MAX_PARALLEL_BRANCHES).optional()
    }),
    z.strictObject({
      id: nodeId,
      kind: z.literal('loop'),
      title,
      body: z.array(childSchema).min(1).max(16),
      maxIterations: z.number().int().min(1).max(PELAGO_MAX_LOOP_ITERATIONS),
      exitWhen: condition.optional(),
      onExhausted: z.enum(['fail', 'escalate', 'accept_last']),
      escalateBotTarget: title.optional(),
      injectFeedback: z.boolean().optional()
    }),
    z.strictObject({
      id: nodeId,
      kind: z.literal('sequence'),
      title: title.optional(),
      steps: z.array(childSchema).min(1).max(24)
    })
  ])
}

export const PelagoPipelineSequenceNodeSchema = lazyZodSchema(
  (): z.ZodType<PelagoPipelineSequenceNode> =>
    z.strictObject({
      id: buildNodeIdSchema(),
      kind: z.literal('sequence'),
      title: z.string().trim().min(1).max(120).optional(),
      steps: z.array(buildPelagoPipelineNodeSchema()).min(1).max(24)
    })
)

export const PelagoPipelineModelOverrideSchema = lazyZodSchema(() =>
  z
    .strictObject({
      targetKind: z.enum(['all', 'step', 'bot']),
      targetId: z.string().trim().min(1).max(120).optional(),
      tier: z.enum(PELAGO_ROUTABLE_TIERS).optional(),
      modelSpec: z.string().trim().min(1).max(160).optional()
    })
    .refine((val) => Boolean(val.tier || val.modelSpec), 'Override requires tier or modelSpec')
    .refine(
      (val) => val.targetKind === 'all' || Boolean(val.targetId),
      'Step or bot override requires targetId'
    )
)

export const PelagoPipelineScheduleSchema = lazyZodSchema((): z.ZodType<PelagoPipelineSchedule> =>
  z
    .strictObject({
      enabled: z.boolean(),
      cron: z.string().trim().min(1).max(128),
      timezone: z.string().trim().max(64).nullable().optional(),
      input: z
        .record(z.string(), z.unknown())
        .refine(isSafeBoundedRecord(16_384), 'schedule input invalid or too large')
        .optional(),
      worktreeId: z.string().trim().min(1).max(200).nullable().optional(),
      skipIfRunning: z.boolean().optional(),
      catchUpWindowMinutes: z.number().int().min(0).max(1440).optional()
    })
    .superRefine((val, ctx) => {
      const res = validatePipelineCron(val.cron, val.timezone)
      if (!res.ok) {
        ctx.addIssue({ code: 'custom', path: ['cron'], message: res.error })
      }
    })
)
