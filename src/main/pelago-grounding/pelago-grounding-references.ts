// Referential anaphora (same day/store/entity/pronoun) and calendar-date tagging for deterministic grounding.
import type { GroundingQuantity } from './pelago-grounding-number-readers'
import type { GroundingToken } from './pelago-grounding-tokenizer'

export type ReferenceKind = 'time' | 'store' | 'entity' | 'pronoun'

export type ReferenceSpan = {
  kind: ReferenceKind
  raw: string
  start: number
  end: number
}

// All regexes stay ASCII-only (\uXXXX escapes) to keep headless runtime & orcad bundles clean.
const DATE_GAP_RE = /^[ \t]{0,2}$/
const EN_MD_GAP_RE = /^\.?[ \t]{1,2}$/
const EN_DM_GAP_RE = /^(?:st|nd|rd|th)?[ \t]{1,2}(?:of[ \t]{1,2})?$/i
const EN_YEAR_GAP_RE = /^(?:st|nd|rd|th)?,?[ \t]{1,2}$/i
const ISO_SEP_RE = /^[-/.\uff0f\uff0e]$/

function parseIntInRange(key: string, min: number, max: number): number | null {
  if (!/^\d{1,4}$/.test(key)) {
    return null
  }
  const value = Number(key)
  return value >= min && value <= max ? value : null
}

function isYearQuantity(q: GroundingQuantity): boolean {
  return parseIntInRange(q.key, 1900, 2099) !== null
}

function quantityRightEdge(q: GroundingQuantity): number {
  return q.unit && q.unit.end > q.end ? q.unit.end : q.end
}

/** Tags quantities that form a calendar date (e.g. `12-28`, `2026-12-28`, `Dec 28, 2026`, Chinese month/day). */
export function markCalendarDateQuantities(
  text: string,
  quantities: GroundingQuantity[]
): void {
  for (let i = 0; i < quantities.length; i += 1) {
    const q = quantities[i]!
    const next = quantities[i + 1]
    const next2 = quantities[i + 2]

    // Chinese M\u6708D\u65e5 / M\u6708D\u53f7, optionally preceded by YYYY\u5e74.
    if (
      q.unit?.keys.includes('monthofyear') &&
      parseIntInRange(q.key, 1, 12) !== null &&
      next?.unit?.keys.includes('date') &&
      parseIntInRange(next.key, 1, 31) !== null &&
      DATE_GAP_RE.test(text.slice(quantityRightEdge(q), next.start))
    ) {
      q.isDate = true
      next.isDate = true
      const prev = quantities[i - 1]
      if (
        prev &&
        isYearQuantity(prev) &&
        DATE_GAP_RE.test(text.slice(quantityRightEdge(prev), q.start))
      ) {
        prev.isDate = true
      }
      continue
    }

    // Chinese YYYY\u5e74 or YYYY\u5e74M\u6708.
    if (isYearQuantity(q) && q.unit?.keys.includes('year')) {
      q.isDate = true
      if (
        next?.unit?.keys.includes('monthofyear') &&
        parseIntInRange(next.key, 1, 12) !== null &&
        DATE_GAP_RE.test(text.slice(quantityRightEdge(q), next.start))
      ) {
        next.isDate = true
      }
      continue
    }

    // English Month Day[, Year] (e.g. `Dec 28`, `March 5, 2026`).
    if (
      q.key.startsWith('~month') &&
      next &&
      parseIntInRange(next.key, 1, 31) !== null &&
      EN_MD_GAP_RE.test(text.slice(q.end, next.start))
    ) {
      q.isDate = true
      next.isDate = true
      if (next2 && isYearQuantity(next2) && EN_YEAR_GAP_RE.test(text.slice(next.end, next2.start))) {
        next2.isDate = true
      }
      continue
    }

    // English Day [of] Month [Year] (e.g. `28 Dec 2026`).
    if (
      parseIntInRange(q.key, 1, 31) !== null &&
      next?.key.startsWith('~month') &&
      EN_DM_GAP_RE.test(text.slice(q.end, next.start))
    ) {
      q.isDate = true
      next.isDate = true
      if (next2 && isYearQuantity(next2) && EN_YEAR_GAP_RE.test(text.slice(next.end, next2.start))) {
        next2.isDate = true
      }
      continue
    }

    // Numeric YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD.
    if (
      isYearQuantity(q) &&
      next &&
      next2 &&
      parseIntInRange(next.key, 1, 12) !== null &&
      parseIntInRange(next2.key, 1, 31) !== null
    ) {
      const sep1 = text.slice(q.end, next.start)
      const sep2 = text.slice(next.end, next2.start)
      if (ISO_SEP_RE.test(sep1) && sep1 === sep2) {
        q.isDate = true
        next.isDate = true
        next2.isDate = true
      }
    }
  }
}

/** True when a claim states any calendar date, month, or day of month. */
export function hasDateMention(quantities: readonly GroundingQuantity[]): boolean {
  return quantities.some(
    (q) =>
      q.isDate === true ||
      q.key.startsWith('~month') ||
      Boolean(q.unit?.keys.includes('monthofyear')) ||
      Boolean(q.unit?.keys.includes('date'))
  )
}

const SOURCE_TIME_CUE_RE =
  /[\u6628\u4eca\u660e\u524d][\u5929\u65e5]|[\u672c\u4e0a\u4e0b\u53bb\u4eca][\u5468\u9031\u6708\u5e74]|[\u5b63\u5e74]\u5ea6|[\u65e5\u5468\u9031\u6708\u5b63\u5e74][\u62a5\u5831]|(?<![A-Za-z])(?:today|yesterday|tomorrow|daily|weekly|monthly|quarterly|q[1-4]|(?:this|last|next)[ \t]+(?:day|week|month|year|quarter))(?![A-Za-z])/i

const SOURCE_STORE_CUE_RE =
  /[\u5e97\u94fa\u8216\u9986\u9928\u5385\u5ef3\u574a\u5427]|\u5546[\u573a\u5834]|\u8d85\u5e02|\u67dc[\u53f0\u6aaf]|\u95e8\u5e02|\u9580\u5e02|(?<![A-Za-z])(?:store|shop|caf[e\u00e9]|coffee[ \t]+(?:shop|house|bar)|branch|outlet|boutique|bakery|mart|market|bar|restaurant|kiosk|flagship)s?(?![A-Za-z])/i

function sourceHasTimeContext(
  sourceText: string,
  sourceQuantities?: readonly GroundingQuantity[]
): boolean {
  if (
    sourceQuantities?.some(
      (q) =>
        q.isDate ||
        q.key.startsWith('~month') ||
        q.key.startsWith('~day') ||
        q.unit?.keys.includes('monthofyear') ||
        q.unit?.keys.includes('date') ||
        q.unit?.keys.includes('year')
    )
  ) {
    return true
  }
  return SOURCE_TIME_CUE_RE.test(sourceText)
}

const CLAIM_TIME_RE =
  /(?:[\u5728\u4e8e\u65bc])?(?:[\u5f53\u7576\u90a3\u8be5\u8a72\u540c\u8fd9\u9019][\u5929\u65e5]|[\u8fd9\u9019\u540c]\u4e00\u5929|[\u5f53\u7576\u8be5\u8a72\u90a3][\u6708\u5e74]|[\u5f53\u7576\u8be5\u8a72][\u5468\u9031\u671f\u65f6\u6642]|\u672c\u671f)[\u5185\u5167]?|(?<![A-Za-z])(?:(?:on|at|in|during)[ \t]+)?(?:the[ \t]+same[ \t]+day|same[ \t]+day|that[ \t]+(?:day|date|month|year|week|quarter|period)|at[ \t]+that[ \t]+time)(?![A-Za-z])/gi

const CLAIM_STORE_RE =
  /[\u672c\u8be5\u8a72\u6b64]\u5e97|[\u8fd9\u9019\u90a3]\u5bb6\u5e97|[\u8be5\u8a72\u672c]?[\u95e8\u9580][\u5e97\u5e02]|\u5e97[\u94fa\u92ea]|(?<![A-Za-z])(?:the|this|that|our)[ \t]+(?:store|shop|branch|caf[e\u00e9]|coffee[ \t]+shop|outlet)(?![A-Za-z])/gi

const ENTITY_PAIRS: readonly (readonly [claimRe: RegExp, sourceCueRe: RegExp])[] = [
  [
    /[\u8be5\u8a72\u672c]\u516c\u53f8|(?<![A-Za-z])(?:the|this|that|our)[ \t]+(?:company|firm|business)(?![A-Za-z])/gi,
    /\u516c\u53f8|\u96c6[\u56e2\u5718]|\u4f01[\u4e1a\u696d]|(?<![A-Za-z])(?:company|corp|inc|ltd|firm|business|group)(?![A-Za-z])/i
  ],
  [
    /[\u8be5\u8a72\u672c][\u90e8\u95e8\u9580]{2}|(?<![A-Za-z])(?:the|this|that)[ \t]+department(?![A-Za-z])/gi,
    /\u90e8|\u4e2d\u5fc3|(?<![A-Za-z])(?:department|dept|division|center|centre)(?![A-Za-z])/i
  ],
  [
    /[\u8be5\u8a72\u672c][\u56e2\u5718][\u961f\u968a]|(?<![A-Za-z])(?:the|this|that)[ \t]+team(?![A-Za-z])/gi,
    /[\u56e2\u5718][\u961f\u968a]|\u7ec4|\u7d44|\u90e8|(?<![A-Za-z])(?:team|group|squad)(?![A-Za-z])/i
  ],
  [
    /[\u8be5\u8a72\u672c][\u9879\u9805]\u76ee|(?<![A-Za-z])(?:the|this|that)[ \t]+project(?![A-Za-z])/gi,
    /[\u9879\u9805]\u76ee|\u5de5\u7a0b|\u8ba1\u5212|\u8a08\u5283|\u65b9\u6848|(?<![A-Za-z])(?:project|initiative|plan|pilot)(?![A-Za-z])/i
  ],
  [
    /[\u8be5\u8a72\u672c][\u4ea7\u7522]\u54c1|(?<![A-Za-z])(?:the|this|that)[ \t]+product(?![A-Za-z])/gi,
    /[\u4ea7\u7522]\u54c1|\u5546\u54c1|\u670d[\u52a1\u52d9]|(?<![A-Za-z])(?:product|service|model|device|item)(?![A-Za-z])/i
  ],
  [
    /[\u8be5\u8a72\u672c][\u7cfb\u7cfb][\u7edf\u7d71]|(?<![A-Za-z])(?:the|this|that)[ \t]+system(?![A-Za-z])/gi,
    /\u7cfb[\u7edf\u7d71]|\u5e73[\u53f0\u81fa]|(?<![A-Za-z])(?:system|platform|service)(?![A-Za-z])/i
  ]
]

const CLAIM_PRONOUN_RE =
  /[\u5b83\u4ed6\u5979][\u4eec\u5011]?|\u5176(?![\u4e2d\u4ed6\u5b83\u4f59\u9918\u5b9e\u5be6\u6b21])|(?<![A-Za-z0-9_'\u2019])(?:it|its|they|them|their|he|him|his|she|her)(?![A-Za-z0-9_])/gi

function collectMatches(
  text: string,
  pattern: RegExp,
  kind: ReferenceKind,
  out: ReferenceSpan[]
): void {
  pattern.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    out.push({ kind, raw: match[0], start: match.index, end: match.index + match[0].length })
  }
}

/** Finds non-overlapping referential spans in `claimText` that fit the context present in `sourceText`. */
export function extractValidClaimReferences(
  claimText: string,
  sourceText: string,
  sourceQuantities?: readonly GroundingQuantity[]
): ReferenceSpan[] {
  const candidates: ReferenceSpan[] = []
  if (sourceHasTimeContext(sourceText, sourceQuantities)) {
    collectMatches(claimText, CLAIM_TIME_RE, 'time', candidates)
  }
  if (SOURCE_STORE_CUE_RE.test(sourceText)) {
    collectMatches(claimText, CLAIM_STORE_RE, 'store', candidates)
  }
  for (const [claimRe, sourceCueRe] of ENTITY_PAIRS) {
    if (sourceCueRe.test(sourceText)) {
      collectMatches(claimText, claimRe, 'entity', candidates)
    }
  }
  collectMatches(claimText, CLAIM_PRONOUN_RE, 'pronoun', candidates)
  const kept: ReferenceSpan[] = []
  for (const ref of candidates.toSorted((a, b) => a.start - b.start || b.end - a.end)) {
    if (ref.start >= (kept.at(-1)?.end ?? 0)) {
      kept.push(ref)
    }
  }
  return kept
}

export function isCoveredByReferences(
  token: Pick<GroundingToken, 'start' | 'end'>,
  refs: readonly ReferenceSpan[]
): boolean {
  return refs.some((ref) => token.start >= ref.start && token.end <= ref.end)
}

/** Removes tokens inside valid referential spans and maps each surviving token back to its original index. */
export function stripValidReferenceTokens(
  tokens: readonly GroundingToken[],
  refs: readonly ReferenceSpan[]
): { coreTokens: GroundingToken[]; coreToOriginal: number[] } {
  if (refs.length === 0) {
    return { coreTokens: [...tokens], coreToOriginal: tokens.map((_, i) => i) }
  }
  const coreTokens: GroundingToken[] = []
  const coreToOriginal: number[] = []
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!
    if (!isCoveredByReferences(token, refs)) {
      coreTokens.push(token)
      coreToOriginal.push(i)
    }
  }
  return { coreTokens, coreToOriginal }
}

const PURE_FILLER_CORE_RE =
  /^(?:the|a|an|in|on|at|of|to|for|by|with|from|is|are|was|were|be|been|being|and|or|but|as|[\u7684\u5730\u5f97\u4e86\u7740\u8fc7\u904e\u5728\u4e8e\u65bc\u5171\u603b\u7e3d\u4e3a\u70ba\u662f\u6709])$/i

/** True when `coreTokens` still carries enough factual content to align safely without matching bare fragments. */
export function hasEnoughCoreTokens(coreTokens: readonly GroundingToken[]): boolean {
  if (coreTokens.length < 2) {
    return false
  }
  let substantiveWords = 0
  let quantities = 0
  for (const token of coreTokens) {
    if (token.norm.startsWith('#')) {
      quantities += 1
    } else if (!token.norm.startsWith('@') && !token.isSymbol && !PURE_FILLER_CORE_RE.test(token.norm)) {
      substantiveWords += 1
    }
  }
  return substantiveWords >= 2 || (quantities >= 1 && substantiveWords >= 1)
}
