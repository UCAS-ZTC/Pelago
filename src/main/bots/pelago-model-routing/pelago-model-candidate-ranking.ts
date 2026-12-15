// Pure catalog candidate matching and health/specialty/cost ranking for Pelago model routing.
import { formatCompactModelLabel } from '../../../shared/agent-session/journal/pelago-message-attribution'
import type { BotAgent } from '../../../shared/bot-types'
import { isBotToolsOffAgent } from '../../../shared/bots/pelago-bot-agent-capabilities'
import {
  compareRoutableTiers,
  isCatalogEntryHealthyForRouting,
  modelRouteProviderScope,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
export { modelRouteProviderScope }
import type {
  PelagoModelCatalogEntry,
  PelagoModelRef,
  PelagoModelSpecialty,
  PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'

/** `undefined` = unrestricted; `[]` = disjoint intersection allowing zero agents. */
export function isAgentAllowedByPolicy(
  policy: EffectivePelagoModelPolicy,
  agent: BotAgent
): boolean {
  return !policy.allowedAgents || policy.allowedAgents.includes(agent)
}

export function entrySupportsAgent(entry: PelagoModelCatalogEntry, agent: BotAgent): boolean {
  return (
    entry.agent === agent || Boolean(entry.providerId && entry.compatibleAgents?.includes(agent))
  )
}

export function entryMatchesRef(entry: PelagoModelCatalogEntry, ref: PelagoModelRef): boolean {
  const refProvider = ref.providerId?.trim() || undefined
  if ((entry.providerId ?? undefined) !== refProvider || !entrySupportsAgent(entry, ref.agent)) {
    return false
  }
  return !ref.model || entry.modelId.toLowerCase() === ref.model.trim().toLowerCase()
}

export function rankCandidates(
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

export function filterEligibleCatalogEntries(args: {
  entries: readonly PelagoModelCatalogEntry[]
  policy: EffectivePelagoModelPolicy
  effectiveCeiling: PelagoRoutableTier
  requiresTools: boolean
  allowHttpDirect?: boolean
  preferredAgent?: BotAgent
  normalizedExcludes?: ReadonlySet<string>
  excludeAgents?: ReadonlySet<BotAgent>
  excludeProviders?: ReadonlySet<string>
}): PelagoModelCatalogEntry[] {
  const { entries, policy, effectiveCeiling, requiresTools } = args
  return entries.flatMap((entry) => {
    if (args.normalizedExcludes?.has(entry.key.toLowerCase())) {
      return []
    }
    if (args.excludeProviders?.has(modelRouteProviderScope(entry.agent, entry.providerId))) {
      return []
    }
    if (entry.tier === 'excluded' || compareRoutableTiers(entry.tier, effectiveCeiling) > 0) {
      return []
    }
    const candidates =
      entry.providerId && entry.compatibleAgents?.length ? entry.compatibleAgents : [entry.agent]
    const allowed = candidates.filter(
      (a) =>
        !(a === 'pelago-direct' && !entry.providerId && args.allowHttpDirect === false) &&
        isAgentAllowedByPolicy(policy, a) &&
        !args.excludeAgents?.has(a) &&
        !(requiresTools && isBotToolsOffAgent(a))
    )
    if (allowed.length === 0) {
      return []
    }
    const boundAgent =
      args.preferredAgent === 'pelago-direct' && allowed.includes('pelago-direct')
        ? 'pelago-direct'
        : allowed.includes(entry.agent)
          ? entry.agent
          : allowed[0]!
    const bound: PelagoModelCatalogEntry =
      boundAgent === entry.agent &&
      (!entry.compatibleAgents || allowed.length === entry.compatibleAgents.length)
        ? entry
        : {
            ...entry,
            agent: boundAgent,
            compatibleAgents: allowed,
            botToolsOff: isBotToolsOffAgent(boundAgent)
          }
    return isCatalogEntryHealthyForRouting(bound, {
      requiresTools,
      allowHttpDirect: args.allowHttpDirect
    })
      ? [bound]
      : []
  })
}

export function findEntryForModelHint(
  entries: readonly PelagoModelCatalogEntry[],
  agent: BotAgent | undefined,
  model: string | undefined,
  targetTier: PelagoRoutableTier,
  specialty: PelagoModelSpecialty | undefined,
  providerId?: string
): PelagoModelCatalogEntry | undefined {
  const normProvider = providerId?.trim() || undefined
  const scoped = agent ? entries.filter((e) => entrySupportsAgent(e, agent)) : entries
  const filtered =
    normProvider !== undefined ? scoped.filter((e) => e.providerId === normProvider) : scoped
  const pool = rankCandidates(filtered, specialty).toSorted((a, b) =>
    normProvider === undefined ? (a.providerId ? 1 : 0) - (b.providerId ? 1 : 0) : 0
  )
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
    pool.find((e) => compactNeedle.length >= 4 && e.modelId.toLowerCase().includes(compactNeedle))
  )
}
