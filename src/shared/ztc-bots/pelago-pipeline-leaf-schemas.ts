// Leaf Zod schema builders for Pelago SOP pipeline node IDs, sinks, 0-Token quality gates, and extraction configs.
import * as z from 'zod'
import { buildZtcConditionSchema } from '../ztc-events/ztc-event-schema'
import { hasForbiddenJsonKey } from '../ztc-events/ztc-json-path-evaluator'
import {
  PELAGO_GROUNDING_POLICIES,
  PELAGO_VERIFICATION_VERDICTS
} from './pelago-verified-artifact-contract'

export function isSafeNodeId(id: string): boolean {
  return (
    id !== '__proto__' && id !== 'constructor' && id !== 'prototype' && !(id in Object.prototype)
  )
}

export function isSafeBoundedRecord(maxBytes: number) {
  return (val: Record<string, unknown>): boolean => {
    if (hasForbiddenJsonKey(val)) {
      return false
    }
    try {
      const json = JSON.stringify(val)
      if (json.length > maxBytes) {
        return false
      }
      return new TextEncoder().encode(json).byteLength <= maxBytes
    } catch {
      return false
    }
  }
}

export function buildNodeIdSchema() {
  return z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9._:-]{0,63}$/i)
    .refine(isSafeNodeId, 'Forbidden pipeline node id')
}

export function buildStepSinkSchema() {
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
    }),
    z.strictObject({
      kind: z.literal('write_file'),
      pathTemplate: z.string().trim().min(1).max(240),
      contentTemplate: z.string().trim().min(1).max(65_536),
      mode: z.enum(['overwrite', 'append']).optional()
    })
  ])
}

export function buildGateSpecSchema() {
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
      commandMode: z.enum(['literal', 'auto_test']).optional(),
      commandOverrideInputKey: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .regex(/^[A-Za-z0-9_-]{1,64}$/, 'Override input key must contain only letters, digits, _ or -.')
        .refine(isSafeNodeId, 'Unsafe override input key.')
        .optional(),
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

export function buildExtractConfigSchema() {
  return z.strictObject({
    filePathTemplate: z.string().trim().min(1).max(1_024).optional(),
    textTemplate: z.string().min(1).max(16_000).optional(),
    instructions: z.string().trim().min(1).max(4_000).optional(),
    classes: z.array(z.string().trim().min(1).max(64)).min(1).max(24).optional(),
    groundingPolicy: z.enum(PELAGO_GROUNDING_POLICIES).optional(),
    passes: z.union([z.literal(1), z.literal(2)]).optional()
  })
}
