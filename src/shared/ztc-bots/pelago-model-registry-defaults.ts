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

export function formatModelRegistryKey(agent: BotAgent, modelId: string): string {
  return `${agent}::${modelId.trim()}`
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

/**
 * Iterative case-insensitive wildcard matcher supporting `*` and `?` with zero regex backtracking (non-ReDoS).
 */
export function matchModelGlob(pattern: string, candidate: string): boolean {
  const p = pattern.trim().toLowerCase()
  const s = candidate.trim().toLowerCase()
  let pi = 0
  let si = 0
  let starIdx = -1
  let matchIdx = 0
  while (si < s.length) {
    if (pi < p.length && (p[pi] === '?' || p[pi] === s[si])) {
      pi += 1
      si += 1
    } else if (pi < p.length && p[pi] === '*') {
      starIdx = pi
      matchIdx = si
      pi += 1
    } else if (starIdx !== -1) {
      pi = starIdx + 1
      matchIdx += 1
      si = matchIdx
    } else {
      return false
    }
  }
  while (pi < p.length && p[pi] === '*') {
    pi += 1
  }
  return pi === p.length
}

function globSpecificity(pattern: string): number {
  const trimmed = pattern.trim()
  const sep = trimmed.indexOf('::')
  const agentPart = sep === -1 ? '*' : trimmed.slice(0, sep)
  const modelPart = sep === -1 ? trimmed : trimmed.slice(sep + 2)
  let modelLiterals = 0
  for (const ch of modelPart) {
    if (ch !== '*' && ch !== '?') {
      modelLiterals += 1
    }
  }
  // Model-pattern literals dominate specificity; an explicit agent breaks ties over `*`.
  return modelLiterals * 10 + (agentPart !== '*' ? 1 : 0)
}

import { BUILTIN_EXACT_RULES, BUILTIN_HEURISTIC_RULES } from './pelago-model-registry-table'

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

/**
 * Precedence: exact user override > most-specific user glob rule > built-in exact > built-in heuristic > default `balanced` (`isNewDiscovery: true`).
 */
export function resolveModelClassification(
  agent: BotAgent,
  modelId: string,
  overrides: readonly PelagoModelClassificationOverride[]
): ResolvedModelClassification {
  const key = formatModelRegistryKey(agent, modelId)
  const lowerKey = key.toLowerCase()
  const defaults = classifyModelBuiltin(agent, modelId)

  const exactOverride = overrides.find(
    (entry) => entry.matchKind === 'exact' && entry.pattern.trim().toLowerCase() === lowerKey
  )
  const globOverride = exactOverride
    ? undefined
    : overrides
        .filter((entry) => entry.matchKind === 'glob' && matchModelGlob(entry.pattern, lowerKey))
        .toSorted((a, b) => {
          const diff = globSpecificity(b.pattern) - globSpecificity(a.pattern)
          return diff !== 0 ? diff : a.pattern.localeCompare(b.pattern)
        })[0]

  const applied = exactOverride ?? globOverride
  if (!applied) {
    return {
      key,
      tier: defaults.tier,
      specialties: defaults.specialties,
      billingKind: defaults.billingKind,
      quotaWeight: defaults.quotaWeight,
      pricing: defaults.pricing,
      pricingSource: defaults.pricingSource,
      source: 'default',
      isNewDiscovery: !defaults.matchedBuiltin,
      defaults
    }
  }
  const tier = applied.tier ?? defaults.tier
  const billingKind = applied.billingKind ?? defaults.billingKind
  const specialties = applied.specialties ? [...new Set(applied.specialties)] : defaults.specialties
  const quotaWeight =
    applied.quotaWeight ??
    (applied.tier !== undefined || applied.billingKind !== undefined
      ? defaultQuotaWeightForTier(tier, billingKind)
      : defaults.quotaWeight)
  const pricing =
    applied.pricingOverride === null
      ? defaults.pricing
      : (applied.pricingOverride ?? defaults.pricing)
  const pricingSource = applied.pricingOverride
    ? 'user'
    : billingKind === 'local'
      ? 'free'
      : 'estimated'
  const note = applied.note ? sanitizeModelNote(applied.note) : undefined
  return {
    key,
    tier,
    specialties,
    billingKind,
    quotaWeight,
    pricing,
    pricingSource,
    ...(note ? { note } : {}),
    source: exactOverride ? 'user' : 'pattern',
    matchedPattern: applied.pattern,
    isNewDiscovery: false,
    defaults
  }
}
