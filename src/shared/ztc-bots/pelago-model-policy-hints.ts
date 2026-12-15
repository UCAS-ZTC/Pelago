// Cross-provider auto-discovery recommender & zero-latency L2 local task hint detector for Pelago Model Policy.
import type { BotAgent } from '../bot-types'
import {
  PELAGO_MODEL_SPECIALTIES,
  PELAGO_ROUTABLE_TIERS,
  type PelagoModelCatalogEntry,
  type PelagoModelPolicy,
  type PelagoModelRef,
  type PelagoModelSpecialty,
  type PelagoRoutableTier
} from './pelago-model-registry-schema'

const TIER_RANK: Record<PelagoRoutableTier, number> = {
  economy: 0,
  balanced: 1,
  frontier: 2
}

/** Canonical provider scope key separating native harness quotas from Model Fabric providers. */
export function modelRouteProviderScope(agent: BotAgent, providerId?: string): string {
  return providerId ? `mf:${providerId}` : `native:${agent}`
}

export function isCatalogEntryHealthyForRouting(
  entry: Pick<
    PelagoModelCatalogEntry,
    'tier' | 'installed' | 'health' | 'usedPercent' | 'botToolsOff' | 'providerId'
  > & { agent?: BotAgent },
  options: { requiresTools?: boolean; allowWarning?: boolean; allowHttpDirect?: boolean } = {}
): boolean {
  const requiresTools = options.requiresTools !== false
  // Built-in `pelago-direct` is an in-process full-tool agent whenever backed by a Model Fabric provider.
  const isBuiltInDirect = entry.agent === 'pelago-direct' && Boolean(entry.providerId)
  const httpDirectOk =
    (options.allowHttpDirect ?? !requiresTools) &&
    Boolean(entry.providerId) &&
    (!requiresTools || isBuiltInDirect)
  if (
    entry.tier === 'excluded' ||
    (!entry.installed && !httpDirectOk && !isBuiltInDirect) ||
    (requiresTools && entry.botToolsOff)
  ) {
    return false
  }
  if (
    entry.health === 'unauthenticated' ||
    entry.health === 'rate_limited' ||
    (entry.health === 'not_installed' && !httpDirectOk && !isBuiltInDirect)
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
      const bucketA = Math.floor((a.usedPercent ?? 50) / 15)
      const bucketB = Math.floor((b.usedPercent ?? 50) / 15)
      if (bucketA !== bucketB) {
        return bucketA - bucketB
      }
      return a.quotaWeight - b.quotaWeight || a.key.localeCompare(b.key)
    })

  const pickCrossProvider = (candidates: readonly PelagoModelCatalogEntry[]): PelagoModelRef[] => {
    const out: PelagoModelRef[] = []
    const used = new Set<string>()
    const toRef = (c: PelagoModelCatalogEntry): PelagoModelRef => ({
      agent: c.agent,
      ...(c.providerId ? { providerId: c.providerId } : {}),
      model: c.modelId
    })
    for (const c of candidates) {
      if (out.length >= maxPerChain) {
        break
      }
      const scope = modelRouteProviderScope(c.agent, c.providerId)
      if (!used.has(scope)) {
        used.add(scope)
        out.push(toRef(c))
      }
    }
    for (const c of candidates) {
      if (out.length >= maxPerChain) {
        break
      }
      const cModel = c.modelId.toLowerCase()
      const dup = out.some(
        (i) =>
          i.agent === c.agent &&
          (i.providerId ?? undefined) === (c.providerId || undefined) &&
          i.model?.toLowerCase() === cModel
      )
      if (!dup) {
        out.push(toRef(c))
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
  return input.hasImages
    ? { specialty: 'vision', reason: 'image attachment detected' }
    : input.hasPdf || text.length > 24_000
      ? { specialty: 'long_context', reason: 'long document / PDF detected' }
      : DEBUG_SIGNAL_RE.test(text)
        ? { specialty: 'debugging', reason: 'error / stack-trace signal' }
        : CODE_SIGNAL_RE.test(text)
          ? { specialty: 'coding', reason: 'code signal' }
          : null
}
