// RPC parameter schemas for `pelago.models.*` registry, policy, and autonomous bot model routing.
import * as z from 'zod'
import { BOT_AGENTS } from '../bot-types'
import { isSafeModelFabricProviderId } from '../model-fabric/model-fabric-identifiers'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'
import {
  isValidModelOverridePattern,
  PELAGO_BILLING_KINDS,
  PELAGO_MAX_MODEL_NOTE_LENGTH,
  PELAGO_MAX_MODEL_PATTERN_LENGTH,
  PELAGO_MAX_OVERRIDES,
  PELAGO_MODEL_SPECIALTIES,
  PELAGO_MODEL_TIERS,
  PELAGO_ROUTABLE_TIERS,
  PelagoModelClassificationOverrideSchema,
  PelagoModelPolicySchema,
  PelagoModelPricingSchema
} from './pelago-model-registry-schema'
import { PELAGO_MODEL_SUBRUN_STATUSES } from './pelago-model-subrun-types'

const CONTROL_CHAR_RE = /\p{Cc}/u
const noControl = (label: string) => (v: string) => {
  void label
  return !CONTROL_CHAR_RE.test(v)
}

export const PelagoModelsCatalogParams = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1).optional(),
    includeExcluded: z.boolean().optional(),
    refresh: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoModelSetOverrideParams = lazyZodSchema(() =>
  z
    .strictObject({
      pattern: z.string().trim().min(4).max(PELAGO_MAX_MODEL_PATTERN_LENGTH),
      matchKind: z.enum(['exact', 'glob']),
      tier: z.enum(PELAGO_MODEL_TIERS).optional(),
      specialties: z.array(z.enum(PELAGO_MODEL_SPECIALTIES)).max(8).optional(),
      billingKind: z.enum(PELAGO_BILLING_KINDS).optional(),
      quotaWeight: z.number().finite().min(0).max(50).optional(),
      pricingOverride: PelagoModelPricingSchema.nullable().optional(),
      note: z
        .string()
        .max(PELAGO_MAX_MODEL_NOTE_LENGTH)
        .refine(noControl('note'), 'Note cannot contain control characters.')
        .nullable()
        .optional()
    })
    .refine(
      (entry) => isValidModelOverridePattern(entry.pattern, entry.matchKind),
      'Pattern must be "<agent>::<modelId>" (exact) or "<agent|*>::<glob>" (glob).'
    )
)

export const PelagoModelDeleteOverrideParams = lazyZodSchema(() =>
  z.strictObject({ pattern: z.string().trim().min(4).max(PELAGO_MAX_MODEL_PATTERN_LENGTH) })
)

export const PelagoModelResetOverridesParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoModelImportOverridesParams = lazyZodSchema(() =>
  z.strictObject({
    mode: z.enum(['merge', 'replace']).optional(),
    overrides: z.array(PelagoModelClassificationOverrideSchema).max(PELAGO_MAX_OVERRIDES),
    policy: PelagoModelPolicySchema.optional()
  })
)

export const PelagoModelPolicyGetParams = lazyZodSchema(() =>
  z.strictObject({
    scope: z.enum(['company', 'department', 'bot', 'effective']).optional(),
    deptId: z.string().min(1).optional(),
    botId: z.string().min(1).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoModelPolicySetParams = lazyZodSchema(() =>
  z.strictObject({
    scope: z.enum(['company', 'department', 'bot']),
    deptId: z.string().min(1).optional(),
    botId: z.string().min(1).optional(),
    policy: PelagoModelPolicySchema.nullable()
  })
)

export const PelagoModelAutoRecommendParams = lazyZodSchema(() =>
  z.strictObject({ apply: z.boolean().optional() })
)

export const PelagoModelBotRunParams = lazyZodSchema(() => {
  const { callerSessionId, botToken } = pelagoBotCallerFields()
  return z.strictObject({
    botId: z.string().min(1).optional(),
    tier: z.enum(PELAGO_ROUTABLE_TIERS).optional(),
    specialty: z.enum(PELAGO_MODEL_SPECIALTIES).optional(),
    agent: z.enum(BOT_AGENTS).optional(),
    providerId: z
      .string()
      .trim()
      .refine(isSafeModelFabricProviderId, 'Invalid Model Routing Center provider ID.')
      .optional(),
    model: z
      .string()
      .trim()
      .min(1)
      .max(512)
      .refine(noControl('model'), 'Model cannot contain control characters.')
      .optional(),
    effort: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .refine(noControl('effort'), 'Effort cannot contain control characters.')
      .optional(),
    cwd: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .refine(noControl('cwd'), 'Working directory cannot contain control characters.')
      .optional(),
    async: z.boolean().optional(),
    context: z.enum(['none', 'summary']).optional(),
    requiresTools: z.boolean().optional(),
    escalateOnFailure: z.boolean().optional(),
    reason: z
      .string()
      .trim()
      .max(320)
      .refine(noControl('reason'), 'Reason cannot contain control characters.')
      .optional(),
    prompt: z.string().trim().min(1).max(60_000),
    callerSessionId,
    botToken
  })
})

export const PelagoModelClearLedgerParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoModelFinopsSummaryParams = lazyZodSchema(() => {
  const { callerSessionId, botToken } = pelagoBotCallerFields()
  return z.strictObject({
    windowDays: z.number().int().min(1).max(90).optional(),
    /** Adds up everything since then, at most 90 days; goes before `windowDays`. */
    sinceMs: z.number().int().min(0).optional(),
    botId: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .refine(noControl('botId'), 'botId cannot contain control characters.')
      .optional(),
    deptId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .refine(noControl('deptId'), 'deptId cannot contain control characters.')
      .optional(),
    scope: z.enum(['all', 'company', 'engineering']).optional(),
    includeRecentRoutes: z.boolean().optional(),
    callerSessionId,
    botToken
  })
})

const MAX_LOCAL_DAY_SPAN_MS = 26 * 60 * 60 * 1000
const ISO_DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/

export const PelagoModelFinopsDailyParams = lazyZodSchema(() => {
  const { callerSessionId, botToken } = pelagoBotCallerFields()
  const dayRangeSchema = z
    .strictObject({
      dayKey: z.string().regex(ISO_DAY_KEY_RE, 'dayKey must be YYYY-MM-DD.'),
      startMs: z.number().int().min(0),
      endMs: z.number().int().min(1)
    })
    .refine(
      (range) => range.endMs > range.startMs && range.endMs - range.startMs <= MAX_LOCAL_DAY_SPAN_MS,
      'Each day range must span between 1ms and 26 hours.'
    )
  return z.strictObject({
    dayRanges: z.array(dayRangeSchema).min(1).max(14),
    scope: z.enum(['all', 'company', 'engineering']).optional(),
    callerSessionId,
    botToken
  })
})

export const PelagoModelBotSwitchParams = lazyZodSchema(() => {
  const { callerSessionId, botToken } = pelagoBotCallerFields()
  return z.strictObject({
    botId: z.string().min(1).optional(),
    tier: z.enum(PELAGO_ROUTABLE_TIERS).optional(),
    specialty: z.enum(PELAGO_MODEL_SPECIALTIES).optional(),
    agent: z.enum(BOT_AGENTS).optional(),
    providerId: z
      .string()
      .trim()
      .refine(isSafeModelFabricProviderId, 'Invalid Model Routing Center provider ID.')
      .optional(),
    model: z
      .string()
      .trim()
      .min(1)
      .max(512)
      .refine(noControl('model'), 'Model cannot contain control characters.')
      .optional(),
    effort: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .refine(noControl('effort'), 'Effort cannot contain control characters.')
      .optional(),
    scope: z.enum(['next-turn', 'session', 'default']).optional(),
    requiresTools: z.boolean().optional(),
    reason: z
      .string()
      .trim()
      .min(1)
      .max(320)
      .refine(noControl('reason'), 'Reason cannot contain control characters.'),
    callerSessionId,
    botToken
  })
})

export const PelagoModelBotRunsParams = lazyZodSchema(() => {
  const { callerSessionId, botToken } = pelagoBotCallerFields()
  return z.strictObject({
    botId: z.string().min(1).optional(),
    id: z.string().trim().min(1).max(160).optional(),
    status: z.enum(PELAGO_MODEL_SUBRUN_STATUSES).optional(),
    limit: z.number().int().min(1).max(50).optional(),
    callerSessionId,
    botToken
  })
})

export const PelagoModelBotStopParams = lazyZodSchema(() => {
  const { callerSessionId, botToken } = pelagoBotCallerFields()
  return z.strictObject({
    botId: z.string().min(1).optional(),
    id: z.string().trim().min(1).max(160),
    callerSessionId,
    botToken
  })
})
