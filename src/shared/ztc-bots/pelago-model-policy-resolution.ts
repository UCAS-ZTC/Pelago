// Pure 3-layer model policy inheritance (Company -> Department hierarchy -> Bot), L1/L2 local heuristics,
// health/whitelist filtering, and cross-provider auto-discovery recommender.
import type { BotAgent } from '../bot-types'
import {
  PELAGO_MODEL_SPECIALTIES,
  PELAGO_ROUTABLE_TIERS,
  type PelagoModelBudget,
  type PelagoModelCatalogEntry,
  type PelagoModelPolicy,
  type PelagoModelRef,
  type PelagoModelSpecialty,
  type PelagoRoutableTier,
  type PelagoRoutingMode,
  type PelagoTaskKind,
  type PelagoTaskRule
} from './pelago-model-registry-schema'

export const DEFAULT_PELAGO_TASK_RULES: Readonly<Partial<Record<PelagoTaskKind, PelagoTaskRule>>> =
  {
    report_upward: { tier: 'economy', specialty: 'speed' },
    tidy_up: { tier: 'economy', specialty: 'speed' },
    look_around: { tier: 'economy', specialty: 'speed' },
    group_triage: { tier: 'economy' },
    delegation_code: { tier: 'frontier', specialty: 'coding' },
    delegation_general: { tier: 'balanced' }
    // `direct_chat` intentionally omitted: stays sticky to protect KV prompt cache.
  }

export type EffectivePelagoModelPolicy = {
  routingMode: PelagoRoutingMode
  tierChains: Partial<Record<PelagoRoutableTier, PelagoModelRef[]>>
  specialtyChains: Partial<Record<PelagoModelSpecialty, PelagoModelRef[]>>
  allowedAgents?: BotAgent[]
  maxTier: PelagoRoutableTier
  externalMaxTier: PelagoRoutableTier
  quotaFailover: boolean
  escalateOnFailure: boolean
  smartCheckpoint: boolean
  taskRules: Partial<Record<PelagoTaskKind, PelagoTaskRule>>
  budget?: PelagoModelBudget
}

const TIER_RANK: Record<PelagoRoutableTier, number> = {
  economy: 0,
  balanced: 1,
  frontier: 2
}

export function compareRoutableTiers(a: PelagoRoutableTier, b: PelagoRoutableTier): number {
  return TIER_RANK[a] - TIER_RANK[b]
}

export function clampTier(
  requested: PelagoRoutableTier,
  ceiling: PelagoRoutableTier
): PelagoRoutableTier {
  return TIER_RANK[requested] <= TIER_RANK[ceiling] ? requested : ceiling
}

export function stepUpTier(current: PelagoRoutableTier): PelagoRoutableTier | null {
  if (current === 'economy') {
    return 'balanced'
  }
  if (current === 'balanced') {
    return 'frontier'
  }
  return null
}

const FAIL_CLOSED_LOCK = Symbol.for('pelago.modelPolicy.failClosedLock')

/** Fail-closed sentinel returned when a persisted policy file or DB row is corrupt/unreadable. */
export const CORRUPT_MODEL_POLICY_FAIL_CLOSED: PelagoModelPolicy = Object.freeze(
  Object.defineProperty(
    {
      routingMode: 'fixed' as const,
      maxTier: 'economy' as const,
      externalMaxTier: 'economy' as const,
      quotaFailover: false,
      escalateOnFailure: false
    },
    FAIL_CLOSED_LOCK,
    { value: true, enumerable: false }
  )
)

function isFailClosedLocked(policy: object | null | undefined): boolean {
  return Boolean(policy && (policy as Record<symbol, unknown>)[FAIL_CLOSED_LOCK] === true)
}

function withFailClosedLock(effective: EffectivePelagoModelPolicy): EffectivePelagoModelPolicy {
  return Object.defineProperty({ ...effective }, FAIL_CLOSED_LOCK, {
    value: true,
    enumerable: false
  })
}

function mergeTwoPolicies(
  base: EffectivePelagoModelPolicy,
  layer: PelagoModelPolicy | null | undefined
): EffectivePelagoModelPolicy {
  if (!layer) {
    return base
  }
  const locked = isFailClosedLocked(base) || isFailClosedLocked(layer)
  if (layer.inheritParent === false && !locked) {
    return {
      routingMode: layer.routingMode ?? 'autonomous',
      tierChains: { ...layer.tierChains },
      specialtyChains: { ...layer.specialtyChains },
      ...(layer.allowedAgents ? { allowedAgents: [...new Set(layer.allowedAgents)] } : {}),
      maxTier: layer.maxTier ?? 'frontier',
      externalMaxTier: layer.externalMaxTier ?? 'balanced',
      quotaFailover: layer.quotaFailover ?? true,
      escalateOnFailure: layer.escalateOnFailure ?? false,
      smartCheckpoint: layer.smartCheckpoint ?? true,
      taskRules: { ...DEFAULT_PELAGO_TASK_RULES, ...layer.taskRules },
      ...(layer.budget ? { budget: { ...layer.budget } } : {})
    }
  }
  // Security-conservative intersection if both parent and child declare `allowedAgents`.
  const allowedAgents =
    base.allowedAgents && layer.allowedAgents
      ? layer.allowedAgents.filter((a) => base.allowedAgents?.includes(a))
      : (layer.allowedAgents ?? base.allowedAgents)
  const merged: EffectivePelagoModelPolicy = {
    routingMode: locked ? 'fixed' : (layer.routingMode ?? base.routingMode),
    tierChains: { ...base.tierChains, ...layer.tierChains },
    specialtyChains: { ...base.specialtyChains, ...layer.specialtyChains },
    ...(allowedAgents ? { allowedAgents: [...new Set(allowedAgents)] } : {}),
    maxTier: locked
      ? 'economy'
      : layer.maxTier
        ? clampTier(layer.maxTier, base.maxTier)
        : base.maxTier,
    externalMaxTier: locked
      ? 'economy'
      : layer.externalMaxTier
        ? clampTier(layer.externalMaxTier, base.externalMaxTier)
        : base.externalMaxTier,
    quotaFailover: locked ? false : (layer.quotaFailover ?? base.quotaFailover),
    escalateOnFailure: locked ? false : (layer.escalateOnFailure ?? base.escalateOnFailure),
    smartCheckpoint: layer.smartCheckpoint ?? base.smartCheckpoint,
    taskRules: { ...base.taskRules, ...layer.taskRules },
    ...(base.budget || layer.budget ? { budget: { ...base.budget, ...layer.budget } } : {})
  }
  return locked ? withFailClosedLock(merged) : merged
}

export const BASE_PELAGO_MODEL_POLICY: EffectivePelagoModelPolicy = {
  routingMode: 'autonomous',
  tierChains: {},
  specialtyChains: {},
  maxTier: 'frontier',
  externalMaxTier: 'balanced',
  quotaFailover: true,
  escalateOnFailure: false,
  smartCheckpoint: true,
  taskRules: { ...DEFAULT_PELAGO_TASK_RULES }
}

/** Merges Company -> Ancestor Departments (root first) -> Bot into one effective routing policy. */
export function resolveEffectiveModelPolicy(input: {
  company?: PelagoModelPolicy | null
  departmentChain?: readonly (PelagoModelPolicy | null | undefined)[]
  bot?: PelagoModelPolicy | null
}): EffectivePelagoModelPolicy {
  let acc = mergeTwoPolicies(BASE_PELAGO_MODEL_POLICY, input.company)
  for (const deptPolicy of input.departmentChain ?? []) {
    acc = mergeTwoPolicies(acc, deptPolicy)
  }
  return mergeTwoPolicies(acc, input.bot)
}

export function isCatalogEntryHealthyForRouting(
  entry: Pick<
    PelagoModelCatalogEntry,
    'tier' | 'installed' | 'health' | 'usedPercent' | 'botToolsOff'
  >,
  options: { requiresTools?: boolean; allowWarning?: boolean } = {}
): boolean {
  if (entry.tier === 'excluded' || !entry.installed) {
    return false
  }
  if (options.requiresTools && entry.botToolsOff) {
    return false
  }
  if (
    entry.health === 'unauthenticated' ||
    entry.health === 'rate_limited' ||
    entry.health === 'not_installed'
  ) {
    return false
  }
  if (options.allowWarning === false && entry.health === 'warning') {
    return false
  }
  if (typeof entry.usedPercent === 'number' && entry.usedPercent >= 95) {
    return false
  }
  return true
}

/** Builds cross-provider primary -> fallback chains per tier & specialty from live discovered models. */
export function recommendModelPolicyFromCatalog(
  entries: readonly PelagoModelCatalogEntry[],
  maxPerChain = 3
): Pick<PelagoModelPolicy, 'tierChains' | 'specialtyChains'> {
  const usable = entries
    .filter((entry) => isCatalogEntryHealthyForRouting(entry, { requiresTools: true }))
    .toSorted((a, b) => {
      const healthScore = (h: PelagoModelCatalogEntry['health']) =>
        h === 'healthy' ? 0 : h === 'unknown' ? 1 : 2
      const hs = healthScore(a.health) - healthScore(b.health)
      if (hs !== 0) {
        return hs
      }
      const usageA = a.usedPercent ?? 50
      const usageB = b.usedPercent ?? 50
      if (Math.abs(usageA - usageB) >= 15) {
        return usageA - usageB
      }
      return a.quotaWeight - b.quotaWeight || a.key.localeCompare(b.key)
    })

  const pickCrossProvider = (candidates: readonly PelagoModelCatalogEntry[]): PelagoModelRef[] => {
    const out: PelagoModelRef[] = []
    const usedAgents = new Set<BotAgent>()
    for (const c of candidates) {
      if (out.length >= maxPerChain) {
        break
      }
      if (!usedAgents.has(c.agent)) {
        usedAgents.add(c.agent)
        out.push({ agent: c.agent, model: c.modelId })
      }
    }
    for (const c of candidates) {
      if (out.length >= maxPerChain) {
        break
      }
      if (!out.some((item) => item.agent === c.agent && item.model === c.modelId)) {
        out.push({ agent: c.agent, model: c.modelId })
      }
    }
    return out
  }

  const tierChains: Partial<Record<PelagoRoutableTier, PelagoModelRef[]>> = {}
  for (const tier of PELAGO_ROUTABLE_TIERS) {
    const chain = pickCrossProvider(usable.filter((entry) => entry.tier === tier))
    if (chain.length > 0) {
      tierChains[tier] = chain
    }
  }

  const specialtyChains: Partial<Record<PelagoModelSpecialty, PelagoModelRef[]>> = {}
  for (const spec of PELAGO_MODEL_SPECIALTIES) {
    const matching = usable
      .filter((entry) => entry.specialties.includes(spec))
      .toSorted((a, b) => {
        if (spec === 'speed') {
          return TIER_RANK[a.tier as PelagoRoutableTier] - TIER_RANK[b.tier as PelagoRoutableTier]
        }
        return TIER_RANK[b.tier as PelagoRoutableTier] - TIER_RANK[a.tier as PelagoRoutableTier]
      })
    const chain = pickCrossProvider(matching)
    if (chain.length > 0) {
      specialtyChains[spec] = chain
    }
  }

  return { tierChains, specialtyChains }
}

export type LocalTaskHint = {
  tier?: PelagoRoutableTier
  specialty?: PelagoModelSpecialty
  reason?: string
}

const SLASH_TIER_RE = /(?:^|\s)\/tier\s+(economy|balanced|frontier)\b/i
const DEBUG_SIGNAL_RE =
  /TypeError:|ReferenceError:|SyntaxError:|stack trace|traceback|\bdebug(?:ging)?\b/i
const CODE_SIGNAL_RE = /```|diff --git|\brefactor\b/i

/** Zero-latency L2 local heuristic detector (explicit `/tier`, image/PDF attachments, code cues). */
export function inferLocalTaskHint(input: {
  text?: string
  hasImages?: boolean
  hasPdf?: boolean
}): LocalTaskHint | null {
  const text = input.text ?? ''
  const slash = SLASH_TIER_RE.exec(text)
  if (slash) {
    const tier = slash[1].toLowerCase() as PelagoRoutableTier
    return { tier, reason: `explicit /tier ${tier}` }
  }
  if (input.hasImages) {
    return { specialty: 'vision', reason: 'image attachment detected' }
  }
  if (input.hasPdf || text.length > 24_000) {
    return { specialty: 'long_context', reason: 'long document / PDF detected' }
  }
  if (DEBUG_SIGNAL_RE.test(text)) {
    return { specialty: 'debugging', reason: 'error / stack-trace signal' }
  }
  if (CODE_SIGNAL_RE.test(text)) {
    return { specialty: 'coding', reason: 'code signal' }
  }
  return null
}
