// Pure 3-layer model policy inheritance (Company -> Department hierarchy -> Bot) & re-exported routing helpers.
import type { BotAgent } from '../bot-types'
import type {
  PelagoModelBudget,
  PelagoModelPolicy,
  PelagoModelRef,
  PelagoModelSpecialty,
  PelagoRoutableTier,
  PelagoRoutingMode,
  PelagoTaskKind,
  PelagoTaskRule
} from './pelago-model-registry-schema'

export {
  inferLocalTaskHint,
  isCatalogEntryHealthyForRouting,
  modelRouteProviderScope,
  recommendModelPolicyFromCatalog,
  type LocalTaskHint
} from './pelago-model-policy-hints'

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
      escalateOnFailure: false,
      smartCheckpoint: false
    },
    FAIL_CLOSED_LOCK,
    { value: true, enumerable: false }
  )
)

export function isFailClosedLocked(policy: object | null | undefined): boolean {
  return Boolean(policy && (policy as Record<symbol, unknown>)[FAIL_CLOSED_LOCK] === true)
}

/** Attaches the non-enumerable fail-closed lock so child `inheritParent: false` cannot escape. */
export function lockModelPolicyFailClosed(policy: PelagoModelPolicy): PelagoModelPolicy {
  return Object.defineProperty({ ...policy }, FAIL_CLOSED_LOCK, {
    value: true,
    enumerable: false
  })
}

function withFailClosedLock(effective: EffectivePelagoModelPolicy): EffectivePelagoModelPolicy {
  return Object.defineProperty({ ...effective }, FAIL_CLOSED_LOCK, {
    value: true,
    enumerable: false
  })
}

function minDefined(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) {
    return b
  }
  if (b === undefined) {
    return a
  }
  return Math.min(a, b)
}

/** Merges parent & child budgets monotonically so a child can tighten, never raise, a parent cap. */
function mergeBudgetsTightening(
  base: PelagoModelBudget | undefined,
  layer: PelagoModelBudget | undefined
): PelagoModelBudget | undefined {
  if (!base && !layer) {
    return undefined
  }
  const merged: PelagoModelBudget = {}
  const dailySoftUsd = minDefined(base?.dailySoftUsd, layer?.dailySoftUsd)
  const dailyHardUsd = minDefined(base?.dailyHardUsd, layer?.dailyHardUsd)
  const weeklySoftUsd = minDefined(base?.weeklySoftUsd, layer?.weeklySoftUsd)
  const weeklyHardUsd = minDefined(base?.weeklyHardUsd, layer?.weeklyHardUsd)
  const dailySoftQuotaUnits = minDefined(base?.dailySoftQuotaUnits, layer?.dailySoftQuotaUnits)
  const dailyHardQuotaUnits = minDefined(base?.dailyHardQuotaUnits, layer?.dailyHardQuotaUnits)
  if (dailySoftUsd !== undefined) {
    merged.dailySoftUsd = dailySoftUsd
  }
  if (dailyHardUsd !== undefined) {
    merged.dailyHardUsd = dailyHardUsd
  }
  if (weeklySoftUsd !== undefined) {
    merged.weeklySoftUsd = weeklySoftUsd
  }
  if (weeklyHardUsd !== undefined) {
    merged.weeklyHardUsd = weeklyHardUsd
  }
  if (dailySoftQuotaUnits !== undefined) {
    merged.dailySoftQuotaUnits = dailySoftQuotaUnits
  }
  if (dailyHardQuotaUnits !== undefined) {
    merged.dailyHardQuotaUnits = dailyHardQuotaUnits
  }
  return Object.keys(merged).length > 0 ? merged : undefined
}

function mergeTwoPolicies(
  base: EffectivePelagoModelPolicy,
  layer: PelagoModelPolicy | null | undefined,
  isCompanyRoot = false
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
      escalateOnFailure: layer.escalateOnFailure ?? true,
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
        ? isCompanyRoot
          ? clampTier(layer.externalMaxTier, layer.maxTier ?? base.maxTier)
          : clampTier(layer.externalMaxTier, base.externalMaxTier)
        : clampTier(base.externalMaxTier, layer.maxTier ?? base.maxTier),
    quotaFailover: locked ? false : (layer.quotaFailover ?? base.quotaFailover),
    escalateOnFailure: locked ? false : (layer.escalateOnFailure ?? base.escalateOnFailure),
    smartCheckpoint: layer.smartCheckpoint ?? base.smartCheckpoint,
    taskRules: { ...base.taskRules, ...layer.taskRules },
    ...(mergeBudgetsTightening(base.budget, layer.budget)
      ? { budget: mergeBudgetsTightening(base.budget, layer.budget) }
      : {})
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
  escalateOnFailure: true,
  smartCheckpoint: true,
  taskRules: { ...DEFAULT_PELAGO_TASK_RULES }
}

/** Merges Company -> Ancestor Departments (root first) -> Bot into one effective routing policy. */
export function resolveEffectiveModelPolicy(input: {
  company?: PelagoModelPolicy | null
  departmentChain?: readonly (PelagoModelPolicy | null | undefined)[]
  bot?: PelagoModelPolicy | null
}): EffectivePelagoModelPolicy {
  let acc = mergeTwoPolicies(BASE_PELAGO_MODEL_POLICY, input.company, true)
  for (const deptPolicy of input.departmentChain ?? []) {
    acc = mergeTwoPolicies(acc, deptPolicy)
  }
  return mergeTwoPolicies(acc, input.bot)
}
