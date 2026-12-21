// Schemas & RPC parameter contracts for Pelago customizable model tiers, specialties, billing, and 3-layer routing policy.
import * as z from 'zod'
import { BOT_AGENTS, type BotAgent } from '../bots/bot-agent-ids'
import { isSafeModelFabricProviderId } from '../model-fabric/model-fabric-identifiers'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'

export const PELAGO_MODEL_TIERS = ['economy', 'balanced', 'frontier', 'excluded'] as const
export type PelagoModelTier = (typeof PELAGO_MODEL_TIERS)[number]

export const PELAGO_ROUTABLE_TIERS = ['economy', 'balanced', 'frontier'] as const
export type PelagoRoutableTier = (typeof PELAGO_ROUTABLE_TIERS)[number]

export const PELAGO_MODEL_SPECIALTIES = [
  'coding',
  'debugging',
  'reasoning',
  'writing',
  'long_context',
  'vision',
  'speed',
  'tool_use'
] as const
export type PelagoModelSpecialty = (typeof PELAGO_MODEL_SPECIALTIES)[number]

export const PELAGO_BILLING_KINDS = ['subscription', 'api', 'local'] as const
export type PelagoBillingKind = (typeof PELAGO_BILLING_KINDS)[number]

export const PELAGO_TASK_KINDS = [
  'report_upward',
  'tidy_up',
  'look_around',
  'group_triage',
  'delegation_code',
  'delegation_general',
  'direct_chat'
] as const
export type PelagoTaskKind = (typeof PELAGO_TASK_KINDS)[number]

export const PELAGO_ROUTING_MODES = ['fixed', 'policy', 'autonomous'] as const
export type PelagoRoutingMode = (typeof PELAGO_ROUTING_MODES)[number]

export const PELAGO_MAX_MODEL_NOTE_LENGTH = 120
export const PELAGO_MAX_MODEL_PATTERN_LENGTH = 512
export const PELAGO_MAX_OVERRIDES = 500
export const PELAGO_MAX_CHAIN_LENGTH = 8

const CONTROL_CHAR_RE = /\p{Cc}/u
const CONTROL_CHARS_GLOBAL_RE = /\p{Cc}/gu

export function sanitizeModelNote(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') {
    return undefined
  }
  const cleaned = raw.replace(CONTROL_CHARS_GLOBAL_RE, ' ').trim()
  if (!cleaned) {
    return undefined
  }
  return cleaned.length <= PELAGO_MAX_MODEL_NOTE_LENGTH
    ? cleaned
    : sliceAtCodeUnitLimit(cleaned, PELAGO_MAX_MODEL_NOTE_LENGTH).trim() || undefined
}

export function isValidModelOverridePattern(raw: string, matchKind: 'exact' | 'glob'): boolean {
  const trimmed = raw.trim()
  if (
    trimmed.length < 4 ||
    trimmed.length > PELAGO_MAX_MODEL_PATTERN_LENGTH ||
    CONTROL_CHAR_RE.test(trimmed)
  ) {
    return false
  }
  const sep = trimmed.indexOf('::')
  if (sep === -1 || trimmed.includes('::', sep + 2)) {
    return false
  }
  const agentPart = trimmed.slice(0, sep)
  const modelPart = trimmed.slice(sep + 2)
  if (!modelPart || modelPart !== modelPart.trim()) {
    return false
  }
  const atIdx = agentPart.indexOf('@')
  const baseAgent = atIdx === -1 ? agentPart : agentPart.slice(0, atIdx)
  const scopedProvider = atIdx === -1 ? undefined : agentPart.slice(atIdx + 1)
  const validProvider =
    scopedProvider === undefined ||
    isSafeModelFabricProviderId(scopedProvider) ||
    (matchKind === 'glob' && scopedProvider === '*')
  const validAgent =
    validProvider &&
    ((BOT_AGENTS as readonly string[]).includes(baseAgent) ||
      (matchKind === 'glob' && baseAgent === '*'))
  if (!validAgent) {
    return false
  }
  if (matchKind === 'exact' && (modelPart.includes('*') || modelPart.includes('?'))) {
    return false
  }
  return true
}

export const PelagoModelPricingSchema = lazyZodSchema(() =>
  z.strictObject({
    inputPer1MUsd: z.number().finite().min(0).max(10_000),
    outputPer1MUsd: z.number().finite().min(0).max(10_000),
    cacheReadPer1MUsd: z.number().finite().min(0).max(10_000).optional()
  })
)
export type PelagoModelPricing = z.infer<typeof PelagoModelPricingSchema>

export const PelagoModelClassificationOverrideSchema = lazyZodSchema(() =>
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
        .refine((v) => !CONTROL_CHAR_RE.test(v), 'Note cannot contain control characters.')
        .nullable()
        .optional(),
      updatedAt: z.number().finite().nonnegative()
    })
    .refine(
      (entry) => isValidModelOverridePattern(entry.pattern, entry.matchKind),
      'Pattern must be "<agent>::<modelId>" (exact) or "<agent|*> :: <glob>" (glob).'
    )
)
export type PelagoModelClassificationOverride = z.infer<
  typeof PelagoModelClassificationOverrideSchema
>

export const PelagoModelOverridesFileSchema = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    overrides: z.array(PelagoModelClassificationOverrideSchema).max(PELAGO_MAX_OVERRIDES)
  })
)
export type PelagoModelOverridesFile = z.infer<typeof PelagoModelOverridesFileSchema>

export const PelagoModelRefSchema = lazyZodSchema(() =>
  z.strictObject({
    agent: z.enum(BOT_AGENTS),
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
      .refine((v) => !CONTROL_CHAR_RE.test(v))
      .optional(),
    effort: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .refine((v) => !CONTROL_CHAR_RE.test(v))
      .optional()
  })
)
export type PelagoModelRef = z.infer<typeof PelagoModelRefSchema>

export const PelagoTaskRuleSchema = lazyZodSchema(() =>
  z.strictObject({
    tier: z.enum(PELAGO_ROUTABLE_TIERS),
    specialty: z.enum(PELAGO_MODEL_SPECIALTIES).optional()
  })
)
export type PelagoTaskRule = z.infer<typeof PelagoTaskRuleSchema>

export const PelagoModelBudgetSchema = lazyZodSchema(() =>
  z
    .strictObject({
      dailySoftUsd: z.number().finite().positive().max(100_000).optional(),
      dailyHardUsd: z.number().finite().positive().max(100_000).optional(),
      weeklySoftUsd: z.number().finite().positive().max(1_000_000).optional(),
      weeklyHardUsd: z.number().finite().positive().max(1_000_000).optional(),
      dailySoftQuotaUnits: z.number().finite().positive().max(1_000_000).optional(),
      dailyHardQuotaUnits: z.number().finite().positive().max(1_000_000).optional()
    })
    .refine(
      (b) =>
        b.dailySoftUsd === undefined ||
        b.dailyHardUsd === undefined ||
        b.dailySoftUsd <= b.dailyHardUsd,
      'dailySoftUsd must be <= dailyHardUsd.'
    )
    .refine(
      (b) =>
        b.weeklySoftUsd === undefined ||
        b.weeklyHardUsd === undefined ||
        b.weeklySoftUsd <= b.weeklyHardUsd,
      'weeklySoftUsd must be <= weeklyHardUsd.'
    )
    .refine(
      (b) =>
        b.dailyHardUsd === undefined ||
        b.weeklyHardUsd === undefined ||
        b.dailyHardUsd <= b.weeklyHardUsd,
      'dailyHardUsd must be <= weeklyHardUsd.'
    )
    .refine(
      (b) =>
        b.dailySoftQuotaUnits === undefined ||
        b.dailyHardQuotaUnits === undefined ||
        b.dailySoftQuotaUnits <= b.dailyHardQuotaUnits,
      'dailySoftQuotaUnits must be <= dailyHardQuotaUnits.'
    )
)
export type PelagoModelBudget = z.infer<typeof PelagoModelBudgetSchema>

export const PelagoModelPolicySchema = lazyZodSchema(() =>
  z.strictObject({
    inheritParent: z.boolean().optional(),
    routingMode: z.enum(PELAGO_ROUTING_MODES).optional(),
    tierChains: z
      .partialRecord(
        z.enum(PELAGO_ROUTABLE_TIERS),
        z.array(PelagoModelRefSchema).max(PELAGO_MAX_CHAIN_LENGTH)
      )
      .optional(),
    specialtyChains: z
      .partialRecord(
        z.enum(PELAGO_MODEL_SPECIALTIES),
        z.array(PelagoModelRefSchema).max(PELAGO_MAX_CHAIN_LENGTH)
      )
      .optional(),
    allowedAgents: z.array(z.enum(BOT_AGENTS)).max(BOT_AGENTS.length).optional(),
    maxTier: z.enum(PELAGO_ROUTABLE_TIERS).optional(),
    externalMaxTier: z.enum(PELAGO_ROUTABLE_TIERS).optional(),
    quotaFailover: z.boolean().optional(),
    escalateOnFailure: z.boolean().optional(),
    smartCheckpoint: z.boolean().optional(),
    taskRules: z.partialRecord(z.enum(PELAGO_TASK_KINDS), PelagoTaskRuleSchema).optional(),
    budget: PelagoModelBudgetSchema.optional()
  })
)
export type PelagoModelPolicy = z.infer<typeof PelagoModelPolicySchema>

export type PelagoModelHealthStatus =
  | 'healthy'
  | 'warning'
  | 'rate_limited'
  | 'unauthenticated'
  | 'not_installed'
  | 'unknown'

export type PelagoModelCatalogEntry = {
  key: string
  agent: BotAgent
  compatibleAgents?: BotAgent[]
  providerId?: string
  modelId: string
  displayName: string
  tier: PelagoModelTier
  specialties: PelagoModelSpecialty[]
  billingKind: PelagoBillingKind
  quotaWeight: number
  pricing?: PelagoModelPricing
  pricingSource: 'user' | 'measured' | 'estimated' | 'free'
  note?: string
  source: 'user' | 'pattern' | 'default'
  matchedPattern?: string
  isNewDiscovery: boolean
  isCustomOnly: boolean
  defaultTier: PelagoModelTier
  defaultSpecialties: PelagoModelSpecialty[]
  defaultBillingKind: PelagoBillingKind
  defaultQuotaWeight: number
  botToolsOff: boolean
  installed: boolean
  health: PelagoModelHealthStatus
  usedPercent?: number
  resetsAt?: number
}
