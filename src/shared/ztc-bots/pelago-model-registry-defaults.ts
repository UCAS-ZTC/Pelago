// Layer 0 built-in default model classification table, keyword heuristics, and safe non-ReDoS glob resolver.
import type { BotAgent } from '../bot-types'
import {
  sanitizeModelNote,
  type PelagoBillingKind,
  type PelagoModelClassificationOverride,
  type PelagoModelPricing,
  type PelagoModelSpecialty,
  type PelagoModelTier
} from './pelago-model-registry-schema'

const SUBSCRIPTION_AGENTS = new Set<string>([
  'claude',
  'codex',
  'antigravity',
  'cursor',
  'copilot',
  'codebuddy',
  'grok',
  'kiro',
  'windsurf',
  'trae',
  'devin',
  'aug',
  'amp',
  'droid'
])

export type BuiltinClassification = {
  tier: PelagoModelTier
  specialties: PelagoModelSpecialty[]
  billingKind: PelagoBillingKind
  quotaWeight: number
  pricing?: PelagoModelPricing
  pricingSource: 'estimated' | 'free'
  matchedBuiltin: boolean
}

export type ResolvedModelClassification = {
  key: string
  tier: PelagoModelTier
  specialties: PelagoModelSpecialty[]
  billingKind: PelagoBillingKind
  quotaWeight: number
  pricing?: PelagoModelPricing
  pricingSource: 'user' | 'estimated' | 'free'
  note?: string
  source: 'user' | 'pattern' | 'default'
  matchedPattern?: string
  isNewDiscovery: boolean
  defaults: BuiltinClassification
}

export function formatModelRegistryKey(
  agent: BotAgent,
  modelId: string,
  providerId?: string
): string {
  const scope = providerId ? `${agent}@${providerId}` : agent
  return `${scope}::${modelId.trim()}`
}

export function defaultBillingKindForAgent(agent: BotAgent, modelId: string): PelagoBillingKind {
  const lower = modelId.toLowerCase()
  if (
    lower.startsWith('ollama/') ||
    lower.startsWith('lmstudio/') ||
    lower.startsWith('local/') ||
    lower.includes('/ollama/') ||
    lower.includes(':local')
  ) {
    return 'local'
  }
  return SUBSCRIPTION_AGENTS.has(agent) ? 'subscription' : 'api'
}

export function defaultQuotaWeightForTier(
  tier: PelagoModelTier,
  billingKind: PelagoBillingKind
): number {
  if (billingKind === 'local') {
    return 0
  }
  switch (tier) {
    case 'economy':
      return 0.5
    case 'balanced':
      return 1
    case 'frontier':
      return 5
    case 'excluded':
      return 1
  }
}

export function defaultEstimatedPricing(
  tier: PelagoModelTier,
  billingKind: PelagoBillingKind
): { pricing?: PelagoModelPricing; pricingSource: 'estimated' | 'free' } {
  if (billingKind === 'local') {
    return {
      pricing: { inputPer1MUsd: 0, outputPer1MUsd: 0, cacheReadPer1MUsd: 0 },
      pricingSource: 'free'
    }
  }
  switch (tier) {
    case 'economy':
      return {
        pricing: { inputPer1MUsd: 0.4, outputPer1MUsd: 1.6, cacheReadPer1MUsd: 0.08 },
        pricingSource: 'estimated'
      }
    case 'frontier':
      return {
        pricing: { inputPer1MUsd: 10, outputPer1MUsd: 35, cacheReadPer1MUsd: 1.5 },
        pricingSource: 'estimated'
      }
    case 'balanced':
    case 'excluded':
      return {
        pricing: { inputPer1MUsd: 3, outputPer1MUsd: 12, cacheReadPer1MUsd: 0.3 },
        pricingSource: 'estimated'
      }
  }
}

import { matchModelGlob, selectMatchingModelOverride } from './pelago-model-override-matching'
export { matchModelGlob } from './pelago-model-override-matching'
import { BUILTIN_EXACT_RULES, BUILTIN_HEURISTIC_RULES } from './pelago-model-registry-table'

export function lookupBuiltinModelPricing(
  agent: BotAgent,
  modelId: string
): PelagoModelPricing | undefined {
  const lowerKey = formatModelRegistryKey(agent, modelId).toLowerCase()
  const exact = BUILTIN_EXACT_RULES[lowerKey]
  const matched =
    exact ?? BUILTIN_HEURISTIC_RULES.find((rule) => matchModelGlob(rule.pattern, lowerKey))
  if (!matched) {
    return undefined
  }
  if (matched.billingKind === 'local') {
    return { inputPer1MUsd: 0, outputPer1MUsd: 0, cacheReadPer1MUsd: 0 }
  }
  return matched.pricing
}

export function classifyModelBuiltin(agent: BotAgent, modelId: string): BuiltinClassification {
  const key = formatModelRegistryKey(agent, modelId)
  const lowerKey = key.toLowerCase()
  const inferredBilling = defaultBillingKindForAgent(agent, modelId)
  const exact = BUILTIN_EXACT_RULES[lowerKey]
  const matched =
    exact ?? BUILTIN_HEURISTIC_RULES.find((rule) => matchModelGlob(rule.pattern, lowerKey))
  if (matched) {
    const billingKind = matched.billingKind ?? inferredBilling
    const est = defaultEstimatedPricing(matched.tier, billingKind)
    return {
      tier: matched.tier,
      specialties: [...matched.specialties],
      billingKind,
      quotaWeight: matched.quotaWeight ?? defaultQuotaWeightForTier(matched.tier, billingKind),
      pricing: billingKind === 'local' ? est.pricing : (matched.pricing ?? est.pricing),
      pricingSource: billingKind === 'local' ? 'free' : 'estimated',
      matchedBuiltin: true
    }
  }
  const est = defaultEstimatedPricing('balanced', inferredBilling)
  return {
    tier: 'balanced',
    specialties: ['tool_use'],
    billingKind: inferredBilling,
    quotaWeight: defaultQuotaWeightForTier('balanced', inferredBilling),
    pricing: est.pricing,
    pricingSource: est.pricingSource,
    matchedBuiltin: false
  }
}

export type ModelClassificationDefaultOverrides = {
  tier?: PelagoModelTier
  specialties?: readonly PelagoModelSpecialty[]
  billingKind?: PelagoBillingKind
  pricing?: PelagoModelPricing
  pricingSource?: 'user' | 'estimated' | 'free'
}

/**
 * Precedence: exact scoped (`agent@provider::model`) > scoped `@` glob > exact unscoped (`agent::model`)
 * > unscoped glob > provider/built-in defaults. Partial overrides preserve caller `defaultOverrides`.
 */
export function resolveModelClassification(
  agent: BotAgent,
  modelId: string,
  overrides: readonly PelagoModelClassificationOverride[],
  providerId?: string,
  defaultOverrides?: ModelClassificationDefaultOverrides
): ResolvedModelClassification {
  const key = formatModelRegistryKey(agent, modelId, providerId)
  const lowerKey = key.toLowerCase()
  const baseLowerKey = formatModelRegistryKey(agent, modelId).toLowerCase()
  const builtin = classifyModelBuiltin(agent, modelId)
  const baseTier = defaultOverrides?.tier ?? builtin.tier
  const baseBilling = defaultOverrides?.billingKind ?? builtin.billingKind
  const baseSpecialties =
    defaultOverrides?.specialties && defaultOverrides.specialties.length > 0
      ? [...defaultOverrides.specialties]
      : builtin.specialties
  const baseQuotaWeight =
    defaultOverrides?.tier !== undefined || defaultOverrides?.billingKind !== undefined
      ? defaultQuotaWeightForTier(baseTier, baseBilling)
      : builtin.quotaWeight
  const basePricing =
    baseBilling === 'local'
      ? { inputPer1MUsd: 0, outputPer1MUsd: 0, cacheReadPer1MUsd: 0 }
      : (defaultOverrides?.pricing ?? builtin.pricing)
  const basePricingSource: 'user' | 'estimated' | 'free' =
    baseBilling === 'local' ? 'free' : (defaultOverrides?.pricingSource ?? builtin.pricingSource)
  const defaults: BuiltinClassification = {
    ...builtin,
    tier: baseTier,
    specialties: baseSpecialties,
    billingKind: baseBilling,
    quotaWeight: baseQuotaWeight,
    pricing: basePricing,
    pricingSource: basePricingSource === 'free' ? 'free' : 'estimated'
  }

  const applied = selectMatchingModelOverride(overrides, lowerKey, baseLowerKey, providerId)
  if (!applied) {
    return {
      key,
      tier: baseTier,
      specialties: baseSpecialties,
      billingKind: baseBilling,
      quotaWeight: baseQuotaWeight,
      pricing: basePricing,
      pricingSource: basePricingSource,
      source: 'default',
      isNewDiscovery: !builtin.matchedBuiltin && !providerId,
      defaults
    }
  }
  const { entry: matched, isExact } = applied
  const tier = matched.tier ?? baseTier
  const billingKind = matched.billingKind ?? baseBilling
  const specialties = matched.specialties ? [...new Set(matched.specialties)] : baseSpecialties
  const quotaWeight =
    matched.quotaWeight ??
    (matched.tier !== undefined || matched.billingKind !== undefined
      ? defaultQuotaWeightForTier(tier, billingKind)
      : baseQuotaWeight)
  const pricing =
    matched.pricingOverride === null ? basePricing : (matched.pricingOverride ?? basePricing)
  const pricingSource: 'user' | 'estimated' | 'free' = matched.pricingOverride
    ? 'user'
    : billingKind === 'local'
      ? 'free'
      : basePricingSource
  const note = matched.note ? sanitizeModelNote(matched.note) : undefined
  return {
    key,
    tier,
    specialties,
    billingKind,
    quotaWeight,
    pricing,
    pricingSource,
    ...(note ? { note } : {}),
    source: isExact ? 'user' : 'pattern',
    matchedPattern: matched.pattern,
    isNewDiscovery: false,
    defaults
  }
}
