// Pure Pelago model router: enforces externalMaxTier, maxTier, allowedAgents (including empty disjoint []),
// excluded tier, botToolsOff, health ranking, hallucinated-model fallback, and per-session switch throttle.
import type { BotAgent } from '../../../shared/bot-types'
import { isBotToolsOffAgent } from '../../../shared/bots/pelago-bot-agent-capabilities'
import { formatCompactModelLabel } from '../../../shared/agent-session/journal/pelago-message-attribution'
import {
  clampTier,
  compareRoutableTiers,
  isCatalogEntryHealthyForRouting,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoModelCatalogEntry,
  PelagoModelRef,
  PelagoModelSpecialty,
  PelagoRoutableTier,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { InvalidArgumentError } from '../../runtime/rpc/core'

export const MAX_AUTO_SWITCHES_PER_WINDOW = 2
const AUTO_SWITCH_WINDOW_MS = 10 * 60 * 1000
const MAX_TRACKED_SWITCH_SESSIONS = 1024

const sessionSwitchTimestamps = new Map<string, number[]>()

/** Checks whether an autonomous switch is within the 2-per-10-min limit without consuming a slot. */
export function canAutoSwitch(
  sessionId: string,
  now = Date.now()
): { allowed: true; remaining: number } | { allowed: false; retryAfterMs: number } {
  const recent = (sessionSwitchTimestamps.get(sessionId) ?? []).filter(
    (ts) => now - ts < AUTO_SWITCH_WINDOW_MS
  )
  if (recent.length >= MAX_AUTO_SWITCHES_PER_WINDOW) {
    sessionSwitchTimestamps.set(sessionId, recent)
    return {
      allowed: false,
      retryAfterMs: Math.max(1000, AUTO_SWITCH_WINDOW_MS - (now - recent[0]))
    }
  }
  return { allowed: true, remaining: MAX_AUTO_SWITCHES_PER_WINDOW - recent.length }
}

/** Records a succeeded autonomous session switch in the 10-minute sliding window. */
export function recordAutoSwitch(sessionId: string, now = Date.now()): void {
  const recent = (sessionSwitchTimestamps.get(sessionId) ?? []).filter(
    (ts) => now - ts < AUTO_SWITCH_WINDOW_MS
  )
  recent.push(now)
  sessionSwitchTimestamps.delete(sessionId)
  if (sessionSwitchTimestamps.size >= MAX_TRACKED_SWITCH_SESSIONS) {
    const oldest = sessionSwitchTimestamps.keys().next().value
    if (oldest !== undefined) {
      sessionSwitchTimestamps.delete(oldest)
    }
  }
  sessionSwitchTimestamps.set(sessionId, recent)
}

/** Combined check + record helper (kept for convenience & invariant tests). */
export function checkAndRecordAutoSwitch(
  sessionId: string,
  now = Date.now()
): { allowed: true; remaining: number } | { allowed: false; retryAfterMs: number } {
  const check = canAutoSwitch(sessionId, now)
  if (!check.allowed) {
    return check
  }
  recordAutoSwitch(sessionId, now)
  return { allowed: true, remaining: Math.max(0, check.remaining - 1) }
}

export function resetAutoSwitchCounterForTest(sessionId?: string): void {
  if (sessionId) {
    sessionSwitchTimestamps.delete(sessionId)
  } else {
    sessionSwitchTimestamps.clear()
  }
}

export type ModelRouteRequest = {
  tier?: PelagoRoutableTier
  specialty?: PelagoModelSpecialty
  agent?: BotAgent
  model?: string
  effort?: string
  taskKind?: PelagoTaskKind
  requiresTools?: boolean
  actsForOwner: boolean
  excludeKeys?: ReadonlySet<string>
  excludeAgents?: ReadonlySet<BotAgent>
  budgetHardLocked?: boolean
  fallbackAgent: BotAgent
  fallbackModel?: string
}

export type ModelRouteResolution = {
  agent: BotAgent
  model?: string
  effort?: string
  tier: PelagoRoutableTier
  specialty?: PelagoModelSpecialty
  fallbackUsed: boolean
  cappedByExternal: boolean
  cappedByBudget: boolean
  permissionStepDownRequired: boolean
  note?: string
  warning?: string
}

/** `undefined` = unrestricted; `[]` = disjoint intersection allowing zero agents. */
export function isAgentAllowedByPolicy(
  policy: EffectivePelagoModelPolicy,
  agent: BotAgent
): boolean {
  return !policy.allowedAgents || policy.allowedAgents.includes(agent)
}

function entryMatchesRef(entry: PelagoModelCatalogEntry, ref: PelagoModelRef): boolean {
  if (entry.agent !== ref.agent) {
    return false
  }
  return !ref.model || entry.modelId.toLowerCase() === ref.model.toLowerCase()
}

function rankCandidates(
  pool: readonly PelagoModelCatalogEntry[],
  specialty?: PelagoModelSpecialty
): PelagoModelCatalogEntry[] {
  const healthScore = (h: PelagoModelCatalogEntry['health']) =>
    h === 'healthy' ? 0 : h === 'unknown' ? 1 : h === 'warning' ? 2 : 3
  return [...pool].toSorted((a, b) => {
    if (specialty) {
      const aSpec = a.specialties.includes(specialty) ? 0 : 1
      const bSpec = b.specialties.includes(specialty) ? 0 : 1
      if (aSpec !== bSpec) {
        return aSpec - bSpec
      }
    }
    if (a.installed !== b.installed) {
      return a.installed ? -1 : 1
    }
    const hs = healthScore(a.health) - healthScore(b.health)
    if (hs !== 0) {
      return hs
    }
    return a.quotaWeight - b.quotaWeight
  })
}

function findEntryForModelHint(
  entries: readonly PelagoModelCatalogEntry[],
  agent: BotAgent | undefined,
  model: string | undefined,
  targetTier: PelagoRoutableTier,
  specialty: PelagoModelSpecialty | undefined
): PelagoModelCatalogEntry | undefined {
  const pool = agent ? entries.filter((e) => e.agent === agent) : entries
  if (pool.length === 0) {
    return undefined
  }
  if (!model) {
    const withinTier = pool.filter(
      (e) => e.tier !== 'excluded' && compareRoutableTiers(e.tier, targetTier) <= 0
    )
    const exactTier = withinTier.filter((e) => e.tier === targetTier)
    return rankCandidates(exactTier.length > 0 ? exactTier : withinTier, specialty)[0]
  }
  const needle = model.trim().toLowerCase()
  const compactNeedle = formatCompactModelLabel(needle).toLowerCase()
  return (
    pool.find((e) => e.modelId.toLowerCase() === needle) ??
    pool.find((e) => formatCompactModelLabel(e.modelId).toLowerCase() === compactNeedle) ??
    pool.find((e) => e.modelId.toLowerCase().startsWith(needle)) ??
    pool.find(
      (e) => compactNeedle.length >= 4 && e.modelId.toLowerCase().includes(compactNeedle)
    )
  )
}

/** Resolves the best healthy authorized model for a request, enforcing all Pelago cost & security bounds. */
export function resolveModelRoute(
  request: ModelRouteRequest,
  policy: EffectivePelagoModelPolicy,
  entries: readonly PelagoModelCatalogEntry[]
): ModelRouteResolution {
  const requiresTools = request.requiresTools !== false
  const taskRule = request.taskKind ? policy.taskRules[request.taskKind] : undefined
  const rawTier: PelagoRoutableTier = request.tier ?? taskRule?.tier ?? 'balanced'
  const specialty = request.specialty ?? taskRule?.specialty

  const ownerCeiling = policy.maxTier
  const externalCeiling = request.actsForOwner
    ? ownerCeiling
    : clampTier(policy.externalMaxTier, ownerCeiling)
  const effectiveCeiling: PelagoRoutableTier = request.budgetHardLocked
    ? 'economy'
    : externalCeiling
  const cappedByExternal =
    !request.actsForOwner && compareRoutableTiers(rawTier, externalCeiling) > 0
  const cappedByBudget = Boolean(request.budgetHardLocked && rawTier !== 'economy')
  const targetTier = clampTier(rawTier, effectiveCeiling)

  const normalizedExcludes = request.excludeKeys
    ? new Set([...request.excludeKeys].map((k) => k.toLowerCase()))
    : undefined

  const eligible = entries.filter((entry) => {
    if (!isAgentAllowedByPolicy(policy, entry.agent)) {
      return false
    }
    if (normalizedExcludes?.has(entry.key.toLowerCase())) {
      return false
    }
    if (request.excludeAgents?.has(entry.agent)) {
      return false
    }
    if (entry.tier === 'excluded' || compareRoutableTiers(entry.tier, effectiveCeiling) > 0) {
      return false
    }
    return isCatalogEntryHealthyForRouting(entry, { requiresTools })
  })

  // D4 invariant: autonomous cross-provider runs step down full-access -> ask outside an explicit allowlist.
  const permissionNeedsStepDown = (chosenAgent: BotAgent): boolean =>
    chosenAgent !== request.fallbackAgent &&
    (!policy.allowedAgents || !policy.allowedAgents.includes(chosenAgent))

  let warning: string | undefined

  // 1. Explicit agent/model request (must be authorized, healthy, and within ceiling).
  if (request.agent || request.model) {
    const matched = findEntryForModelHint(eligible, request.agent, request.model, targetTier, specialty)
    if (matched) {
      const exactMatch =
        (!request.agent || matched.agent === request.agent) &&
        (!request.model || matched.modelId.toLowerCase() === request.model.toLowerCase())
      return {
        agent: matched.agent,
        model: matched.modelId,
        ...(request.effort ? { effort: request.effort } : {}),
        tier: matched.tier as PelagoRoutableTier,
        ...(specialty ? { specialty } : {}),
        fallbackUsed: !exactMatch,
        cappedByExternal,
        cappedByBudget,
        permissionStepDownRequired: permissionNeedsStepDown(matched.agent),
        ...(matched.note ? { note: matched.note } : {}),
        ...(!exactMatch && request.model
          ? {
              warning: `Resolved model alias "${request.model}" to "${matched.agent}::${matched.modelId}".`
            }
          : {})
      }
    }
    warning = `Requested ${request.agent ?? 'any'}${request.model ? `::${request.model}` : ''} is unavailable, excluded, or exceeds tier ceiling (${effectiveCeiling}); falling back to ${targetTier} chain.`
  }

  const tierOrder: PelagoRoutableTier[] =
    targetTier === 'frontier'
      ? ['frontier', 'balanced', 'economy']
      : targetTier === 'balanced'
        ? ['balanced', 'economy']
        : ['economy']

  // 2. Specialty priority chain bounded by `targetTier` (never upgrades `--tier economy --specialty coding` to frontier!).
  if (specialty) {
    const specChain = policy.specialtyChains[specialty] ?? []
    for (const ref of specChain) {
      const hit = eligible.find(
        (e) =>
          entryMatchesRef(e, ref) &&
          e.tier !== 'excluded' &&
          compareRoutableTiers(e.tier, targetTier) <= 0
      )
      if (hit) {
        return {
          agent: hit.agent,
          model: hit.modelId,
          effort: request.effort ?? ref.effort,
          tier: hit.tier as PelagoRoutableTier,
          specialty,
          fallbackUsed: Boolean(warning),
          cappedByExternal,
          cappedByBudget,
          permissionStepDownRequired: permissionNeedsStepDown(hit.agent),
          ...(hit.note ? { note: hit.note } : {}),
          ...(warning ? { warning } : {})
        }
      }
    }
  }

  // 3. Tier priority chain (primary -> cross-provider fallback, strictly <= candidateTier) & ranked catalog pool.
  for (const candidateTier of tierOrder) {
    const chain = policy.tierChains[candidateTier] ?? []
    for (const ref of chain) {
      const hit = eligible.find(
        (e) =>
          entryMatchesRef(e, ref) &&
          e.tier !== 'excluded' &&
          compareRoutableTiers(e.tier, candidateTier) <= 0
      )
      if (hit) {
        return {
          agent: hit.agent,
          model: hit.modelId,
          effort: request.effort ?? ref.effort,
          tier: hit.tier as PelagoRoutableTier,
          ...(specialty ? { specialty } : {}),
          fallbackUsed: Boolean(warning) || candidateTier !== targetTier,
          cappedByExternal,
          cappedByBudget,
          permissionStepDownRequired: permissionNeedsStepDown(hit.agent),
          ...(hit.note ? { note: hit.note } : {}),
          ...(warning ? { warning } : {})
        }
      }
    }
    const tierPool = rankCandidates(
      eligible.filter((e) => e.tier === candidateTier),
      specialty
    )
    const chosen = tierPool[0]
    if (chosen) {
      return {
        agent: chosen.agent,
        model: chosen.modelId,
        ...(request.effort ? { effort: request.effort } : {}),
        tier: chosen.tier as PelagoRoutableTier,
        ...(specialty ? { specialty } : {}),
        fallbackUsed: Boolean(warning) || candidateTier !== targetTier,
        cappedByExternal,
        cappedByBudget,
        permissionStepDownRequired: permissionNeedsStepDown(chosen.agent),
        ...(chosen.note ? { note: chosen.note } : {}),
        ...(warning ? { warning } : {})
      }
    }
  }

  // 4. Fail-closed fallback: only fall back to bot's default agent when catalog has no discovered entries for it
  //    AND the agent itself satisfies allowlist, excludeAgents, tools, and fallbackModel ceiling checks.
  const fallbackAgentOk =
    !request.excludeAgents?.has(request.fallbackAgent) &&
    isAgentAllowedByPolicy(policy, request.fallbackAgent) &&
    !(requiresTools && isBotToolsOffAgent(request.fallbackAgent))
  if (fallbackAgentOk && entries.length === 0) {
    return {
      agent: request.fallbackAgent,
      ...(request.fallbackModel &&
      !normalizedExcludes?.has(`${request.fallbackAgent}::${request.fallbackModel}`.toLowerCase())
        ? { model: request.fallbackModel }
        : {}),
      ...(request.effort ? { effort: request.effort } : {}),
      tier: targetTier,
      ...(specialty ? { specialty } : {}),
      fallbackUsed: true,
      cappedByExternal,
      cappedByBudget,
      permissionStepDownRequired: false,
      warning:
        warning ??
        `Model catalog is empty; falling back to default agent ${request.fallbackAgent}.`
    }
  }
  const bestRemaining = rankCandidates(eligible, specialty)[0]
  if (bestRemaining) {
    return {
      agent: bestRemaining.agent,
      model: bestRemaining.modelId,
      ...(request.effort ? { effort: request.effort } : {}),
      tier: bestRemaining.tier as PelagoRoutableTier,
      ...(specialty ? { specialty } : {}),
      fallbackUsed: true,
      cappedByExternal,
      cappedByBudget,
      permissionStepDownRequired: permissionNeedsStepDown(bestRemaining.agent),
      ...(bestRemaining.note ? { note: bestRemaining.note } : {}),
      warning:
        warning ??
        `No healthy model matched tier "${targetTier}"; selected ${bestRemaining.key}.`
    }
  }
  throw new InvalidArgumentError(
    `No authorized, healthy model is available within tier ceiling "${effectiveCeiling}"${request.budgetHardLocked ? ' (budget locked to economy)' : ''}. Check Shared Bot Hub -> Model Tiers & Routing.`
  )
}
