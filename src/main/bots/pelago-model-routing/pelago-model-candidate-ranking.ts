// Pure catalog candidate matching and health/specialty/cost ranking for Pelago model routing.
import { formatCompactModelLabel } from '../../../shared/agent-session/journal/pelago-message-attribution'
import type { BotAgent } from '../../../shared/bot-types'
import {
  compareRoutableTiers,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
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

export function entryMatchesRef(entry: PelagoModelCatalogEntry, ref: PelagoModelRef): boolean {
  if (
    entry.agent !== ref.agent ||
    (entry.providerId ?? undefined) !== (ref.providerId ?? undefined)
  ) {
    return false
  }
  return !ref.model || entry.modelId.toLowerCase() === ref.model.toLowerCase()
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

export function findEntryForModelHint(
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
    pool.find((e) => compactNeedle.length >= 4 && e.modelId.toLowerCase().includes(compactNeedle))
  )
}
