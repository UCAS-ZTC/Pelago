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
  /** Explicit owner `/tier` override (only honored when caller is owner with allowSlashTier). */
  tier?: PelagoRoutableTier
  /** Zero-latency bilingual complexity inference (respects routingMode & policy ceilings). */
  inferredTier?: PelagoRoutableTier
  tierSource?: 'slash' | 'heuristic'
  specialty?: PelagoModelSpecialty
  reason?: string
}

const SLASH_TIER_RE = /(?:^|\s)\/tier\s+(economy|balanced|frontier)\b/i
const DEBUG_SIGNAL_RE =
  /TypeError:|ReferenceError:|SyntaxError:|RangeError:|stack trace|traceback|\b(?:debug(?:ging)?|root\s+cause|race\s+condition|deadlock|memory\s+leak|segfault|crash(?:es|ing)?)\b|\u62a5\u9519|\u5f02\u5e38\u5806\u6808|\u5806\u6808\u4fe1\u606f|\u5806\u6808\u8ddf\u8e2a|\u6392\u969c|\u6392\u67e5.{0,12}(?:\u539f\u56e0|\u6545\u969c|\u95ee\u9898|\u62a5\u9519|\u5d29\u6e83|\u5f02\u5e38|bug)|\u5b9a\u4f4d.{0,12}(?:\u6839\u56e0|\u6545\u969c|\u5d29\u6e83|\u5f02\u5e38|bug)|\u6839\u56e0\u5206\u6790|\u5d29\u6e83|\u95ea\u9000|\u6b7b\u9501|\u5185\u5b58\u6cc4\u6f0f|\u7ade\u6001\u6761\u4ef6|\u4fee(?:\u590d)?\s*bug/i
const CODE_SIGNAL_RE =
  /```|diff --git|\b(?:refactor(?:ing)?|architecture\s+(?:design|review)|system\s+design|security\s+audit|migration\s+plan|concurrency\s+(?:control|design)|distributed\s+system)\b|\u91cd\u6784|\u67b6\u6784(?:\u8bbe\u8ba1|\u8bc4\u5ba1|\u65b9\u6848|\u6539\u9020)|\u7cfb\u7edf\u8bbe\u8ba1|\u6027\u80fd\u4f18\u5316|\u5b89\u5168\u5ba1\u8ba1|\u5e76\u53d1(?:\u63a7\u5236|\u7b97\u6cd5|\u8bbe\u8ba1)|\u72b6\u6001\u673a(?:\u8bbe\u8ba1|\u6539\u9020)|\u6570\u636e\u8fc1\u79fb\u65b9\u6848|\u6838\u5fc3\u6a21\u5757\u6539\u9020/i
const DEEP_REASONING_RE =
  /\b(?:in-depth\s+(?:analysis|research|report)|trade-?off\s+analysis|comparative\s+study|comprehensive\s+(?:audit|review)|mathematical\s+proof|rigorous\s+derivation)\b|\u6df1\u5ea6(?:\u8c03\u7814|\u5206\u6790|\u7814\u62a5|\u590d\u76d8)|\u5168\u9762(?:\u5ba1\u8ba1|\u590d\u76d8|\u5bf9\u6bd4\u5206\u6790)|\u53ef\u884c\u6027(?:\u5206\u6790|\u7814\u7a76)|\u6743\u8861\u5206\u6790|\u4e25\u8c28\u63a8\u5bfc|\u6570\u5b66\u8bc1\u660e/i
const ECONOMY_SIGNAL_RE =
  /\b(?:translate|summarize|summary|tl;dr|tldr|polish|proofread|rephrase|bullet\s+points|daily\s+brief(?:ing)?|quick\s+summary|format\s+as)\b|\u7ffb\u8bd1|\u6da6\u8272|\u7cbe\u7b80|\u6539\u5199|\u6458\u8981|\u603b\u7ed3\u4e00\u4e0b|\u7b80\u8981\u603b\u7ed3|\u63d0\u70bc\u8981\u70b9|\u5217\u8981\u70b9|\u8f6c\u6210\u8868\u683c|\u683c\u5f0f\u5316\u4e00\u4e0b|\u5199\u4e2a\u65e5\u62a5|\u7b80\u62a5\u6c47\u603b|\u6bcf\u65e5\u7b80\u62a5/i
const ECONOMY_MAX_TEXT_CHARS = 2_400

/** Counts CJK vs non-CJK characters for O(1) streaming token estimation without per-chunk rounding bias. */
export function countBilingualChars(text: string): { cjk: number; other: number } {
  let cjk = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x30ff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1
    }
  }
  return { cjk, other: text.length - cjk }
}

/** Bilingual token estimator (CJK chars average ~1.5 chars/token, Latin/ASCII ~4 chars/token). */
export function estimateBilingualTokensFromCounts(cjk: number, other: number): number {
  if (cjk <= 0 && other <= 0) {
    return 0
  }
  return Math.max(1, Math.ceil(cjk / 1.5 + other / 4))
}

export function estimateBilingualTokens(text: string): number {
  if (!text) {
    return 0
  }
  const { cjk, other } = countBilingualChars(text)
  return estimateBilingualTokensFromCounts(cjk, other)
}

/** Zero-latency L2 bilingual heuristic detector (explicit `/tier`, attachments, EN/ZH task difficulty). */
export function inferLocalTaskHint(input: {
  text?: string
  hasImages?: boolean
  hasPdf?: boolean
}): LocalTaskHint | null {
  const text = input.text ?? ''
  const slash = SLASH_TIER_RE.exec(text)
  if (slash) {
    const tier = slash[1].toLowerCase() as PelagoRoutableTier
    return { tier, tierSource: 'slash', reason: `explicit /tier ${tier}` }
  }
  if (input.hasImages) {
    return { specialty: 'vision', reason: 'image attachment detected' }
  }
  if (input.hasPdf || text.length > 24_000) {
    return { specialty: 'long_context', reason: 'long document / PDF detected' }
  }
  if (DEBUG_SIGNAL_RE.test(text)) {
    return {
      specialty: 'debugging',
      inferredTier: 'frontier',
      tierSource: 'heuristic',
      reason: 'bilingual error / debugging signal'
    }
  }
  if (CODE_SIGNAL_RE.test(text)) {
    return {
      specialty: 'coding',
      inferredTier: 'frontier',
      tierSource: 'heuristic',
      reason: 'bilingual coding / architecture signal'
    }
  }
  if (DEEP_REASONING_RE.test(text)) {
    return {
      specialty: 'reasoning',
      inferredTier: 'frontier',
      tierSource: 'heuristic',
      reason: 'bilingual deep analysis / reasoning signal'
    }
  }
  if (text.length > 0 && text.length <= ECONOMY_MAX_TEXT_CHARS && ECONOMY_SIGNAL_RE.test(text)) {
    return {
      specialty: 'speed',
      inferredTier: 'economy',
      tierSource: 'heuristic',
      reason: 'bilingual routine summary / translation signal'
    }
  }
  return null
}
