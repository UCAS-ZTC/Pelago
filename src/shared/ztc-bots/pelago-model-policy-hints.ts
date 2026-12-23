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
  /TypeError:|ReferenceError:|SyntaxError:|RangeError:|stack trace|traceback|\b(?:debug(?:ging)?|root\s+cause|race\s+condition|deadlock|memory\s+leak|segfault|crash(?:es|ing)?)\b|报错|异常堆栈|堆栈信息|堆栈跟踪|排障|排查.{0,12}(?:原因|故障|问题|报错|崩溃|异常|bug)|定位.{0,12}(?:根因|故障|崩溃|异常|bug)|根因分析|崩溃|闪退|死锁|内存泄漏|竞态条件|修(?:复)?\s*bug/i
const CODE_SIGNAL_RE =
  /```|diff --git|\b(?:refactor(?:ing)?|architecture\s+(?:design|review)|system\s+design|security\s+audit|migration\s+plan|concurrency\s+(?:control|design)|distributed\s+system)\b|重构|架构(?:设计|评审|方案|改造)|系统设计|性能优化|安全审计|并发(?:控制|算法|设计)|状态机(?:设计|改造)|数据迁移方案|核心模块改造/i
const DEEP_REASONING_RE =
  /\b(?:in-depth\s+(?:analysis|research|report)|trade-?off\s+analysis|comparative\s+study|comprehensive\s+(?:audit|review)|mathematical\s+proof|rigorous\s+derivation)\b|深度(?:调研|分析|研报|复盘)|全面(?:审计|复盘|对比分析)|可行性(?:分析|研究)|权衡分析|严谨推导|数学证明/i
const ECONOMY_SIGNAL_RE =
  /\b(?:translate|summarize|summary|tl;dr|tldr|polish|proofread|rephrase|bullet\s+points|daily\s+brief(?:ing)?|quick\s+summary|format\s+as)\b|翻译|润色|精简|改写|摘要|总结一下|简要总结|提炼要点|列要点|转成表格|格式化一下|写个日报|简报汇总|每日简报/i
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
