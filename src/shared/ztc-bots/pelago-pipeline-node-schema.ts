// Lazy Zod schemas for Pelago SOP Pipeline AST nodes, 0-Token quality gates, sinks, and model overrides.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { buildZtcConditionSchema } from '../ztc-events/ztc-event-schema'
import { hasForbiddenJsonKey } from '../ztc-events/ztc-json-path-evaluator'
import { PELAGO_MODEL_SPECIALTIES, PELAGO_ROUTABLE_TIERS } from './pelago-model-registry-schema'
import {
  PELAGO_MAX_LOOP_ITERATIONS,
  PELAGO_MAX_PARALLEL_BRANCHES,
  PELAGO_PIPELINE_OUTPUT_MODES,
  PELAGO_PIPELINE_STEP_MODES,
  type PelagoPipelineNode,
  type PelagoPipelineSequenceNode
} from './pelago-pipeline-contract'
import {
  PELAGO_GROUNDING_POLICIES,
  PELAGO_VERIFICATION_VERDICTS
} from './pelago-verified-artifact-contract'

function buildNodeIdSchema() {
  return z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9._:-]{0,63}$/i)
}

function buildStepSinkSchema() {
  return z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('upsert_card'),
      cardId: z.string().trim().min(1).max(80),
      ownerBotId: z.string().trim().min(1).max(120).optional(),
      shared: z.boolean().optional(),
      titleTemplate: z.string().trim().min(1).max(160),
      subtitleTemplate: z.string().max(240).optional(),
      statusTemplate: z.string().max(40).optional(),
      markdownTemplate: z.string().max(20_000),
      tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
      attachEvidence: z.boolean().optional()
    }),
    z.strictObject({
      kind: z.literal('patch_card'),
      cardId: z.string().trim().min(1).max(80),
      ownerBotId: z.string().trim().min(1).max(120).optional(),
      shared: z.boolean().optional(),
      blockId: z.string().trim().min(1).max(64).optional(),
      seriesId: z.string().trim().min(1).max(64),
      seriesName: z.string().trim().min(1).max(80).optional(),
      xTemplate: z.string().trim().min(1).max(160),
      yPath: z.string().trim().min(1).max(160),
      statusTemplate: z.string().max(40).optional(),
      subtitleTemplate: z.string().max(240).optional(),
      attachEvidence: z.boolean().optional(),
      maxPoints: z.number().int().min(2).max(300).optional()
    }),
    z.strictObject({
      kind: z.literal('append_memory'),
      scope: z.enum(['shared', 'department', 'bot']),
      departmentId: z.string().trim().min(1).max(120).optional(),
      botId: z.string().trim().min(1).max(120).optional(),
      factTemplate: z.string().trim().min(1).max(2_000),
      linkArtifact: z.boolean().optional()
    }),
    z.strictObject({
      kind: z.literal('notify_im'),
      channels: z
        .array(z.enum(['feishu', 'telegram']))
        .min(1)
        .max(2)
        .optional(),
      titleTemplate: z.string().max(160).optional(),
      messageTemplate: z.string().trim().min(1).max(4_000),
      severity: z.enum(['info', 'warning', 'critical']).optional()
    })
  ])
}

function buildGateSpecSchema() {
  const condition = buildZtcConditionSchema()
  return z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('grounding'),
      minGroundingRate: z.number().min(0).max(1).optional(),
      maxUngroundedCount: z.number().int().min(0).max(500).optional(),
      minTotalClaims: z.number().int().min(0).max(500).optional(),
      requireSchemaValid: z.boolean().optional(),
      requiredVerdict: z.enum(PELAGO_VERIFICATION_VERDICTS).optional(),
      requireFreshSources: z.boolean().optional(),
      artifactSource: z.enum(['prev_step', 'run_all']).optional()
    }),
    z.strictObject({
      kind: z.literal('json_path'),
      condition,
      requiredKeys: z.array(z.string().trim().min(1).max(120)).max(24).optional()
    }),
    z.strictObject({
      kind: z.literal('shell'),
      command: z.string().trim().min(1).max(2_000),
      cwd: z.string().max(500).optional(),
      timeoutMs: z.number().int().min(500).max(120_000).optional(),
      expectedExitCode: z.number().int().min(0).max(255).optional(),
      captureJsonStdout: z.boolean().optional()
    }),
    z.strictObject({
      kind: z.literal('human_approval'),
      title: z.string().trim().min(1).max(160),
      promptTemplate: z.string().max(2_000).optional(),
      timeoutMs: z
        .number()
        .int()
        .min(5_000)
        .max(7 * 24 * 60 * 60_000)
        .optional()
    })
  ])
}

function buildExtractConfigSchema() {
  return z.strictObject({
    filePathTemplate: z.string().trim().min(1).max(1_024).optional(),
    textTemplate: z.string().min(1).max(16_000).optional(),
    instructions: z.string().trim().min(1).max(4_000).optional(),
    classes: z.array(z.string().trim().min(1).max(64)).min(1).max(24).optional(),
    groundingPolicy: z.enum(PELAGO_GROUNDING_POLICIES).optional(),
    passes: z.union([z.literal(1), z.literal(2)]).optional()
  })
}

export function buildPelagoPipelineNodeSchema(): z.ZodType<PelagoPipelineNode> {
  const nodeId = buildNodeIdSchema()
  const sink = buildStepSinkSchema()
  const gate = buildGateSpecSchema()
  const extractConfig = buildExtractConfigSchema()
  const condition = buildZtcConditionSchema()

  const agentStep = z.strictObject({
    id: nodeId,
    kind: z.literal('agent_step'),
    title: z.string().trim().min(1).max(120),
    botTarget: z.string().trim().min(1).max(120),
    executionMode: z.enum(PELAGO_PIPELINE_STEP_MODES).optional(),
    tier: z.enum(PELAGO_ROUTABLE_TIERS).optional(),
    specialty: z.enum(PELAGO_MODEL_SPECIALTIES).optional(),
    modelSpec: z.string().trim().min(1).max(160).optional(),
    promptTemplate: z.string().trim().min(1).max(12_000),
    outputMode: z.enum(PELAGO_PIPELINE_OUTPUT_MODES).optional(),
    outputKey: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/)
      .refine(
        (k) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype',
        'Forbidden outputKey'
      )
      .optional(),
    extractConfig: extractConfig.optional(),
    sinks: z.array(sink).max(6).optional(),
    timeoutMs: z
      .number()
      .int()
      .min(1_000)
      .max(30 * 60_000)
      .optional(),
    retryable: z.boolean().optional()
  })

  const gateStep = z.strictObject({
    id: nodeId,
    kind: z.literal('gate_step'),
    title: z.string().trim().min(1).max(120),
    gate,
    onFail: z.enum(['fail', 'pause', 'loop_continue']),
    feedbackTemplate: z.string().max(4_000).optional()
  })

  const nodeSchema: z.ZodType<PelagoPipelineNode> = z.lazy(() =>
    z.discriminatedUnion('kind', [
      agentStep,
      gateStep,
      z.strictObject({
        id: nodeId,
        kind: z.literal('parallel'),
        title: z.string().trim().min(1).max(120),
        branches: z.array(nodeSchema).min(1).max(PELAGO_MAX_PARALLEL_BRANCHES),
        joinPolicy: z.enum(['all', 'best_effort']).optional(),
        maxConcurrency: z.number().int().min(1).max(PELAGO_MAX_PARALLEL_BRANCHES).optional()
      }),
      z.strictObject({
        id: nodeId,
        kind: z.literal('loop'),
        title: z.string().trim().min(1).max(120),
        body: z.array(nodeSchema).min(1).max(16),
        maxIterations: z.number().int().min(1).max(PELAGO_MAX_LOOP_ITERATIONS),
        exitWhen: condition.optional(),
        onExhausted: z.enum(['fail', 'escalate', 'accept_last']),
        escalateBotTarget: z.string().trim().min(1).max(120).optional(),
        injectFeedback: z.boolean().optional()
      }),
      z.strictObject({
        id: nodeId,
        kind: z.literal('sequence'),
        title: z.string().trim().min(1).max(120).optional(),
        steps: z.array(nodeSchema).min(1).max(24)
      })
    ])
  )
  return nodeSchema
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

export function isSafeBoundedRecord(maxChars: number) {
  return (val: Record<string, unknown>): boolean => {
    if (hasForbiddenJsonKey(val)) {
      return false
    }
    try {
      return JSON.stringify(val).length <= maxChars
    } catch {
      return false
    }
  }
}
