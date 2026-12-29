// CJK-aware Unicode & NFKC tokenizer preserving exact raw UTF-16 code-unit offsets (CRLF-safe).

import {
  canonicalizeAsciiNumber,
  extractCanonicalNumbers,
  isAccountingNegativeParen,
  NEGATIVE_CURRENCY_EXACT_RE
} from './pelago-grounding-ascii-number'
import type { GroundingQuantity } from './pelago-grounding-quantities'

export { extractCanonicalNumbers, isAccountingNegativeParen }

export type GroundingToken = {
  /** Exact slice from the original raw text. */
  raw: string
  /** Lowercased NFKC-normalized token used for deterministic matching. */
  norm: string
  /** Inclusive UTF-16 code-unit start offset in the raw string. */
  start: number
  /** Exclusive UTF-16 code-unit end offset in the raw string. */
  end: number
  /** True for punctuation/symbol tokens kept for boundary fidelity. */
  isSymbol: boolean
}

export type LineColumn = {
  line: number
  col: number
}

// Matches:
// 1. Genuine financial accounting-negative parentheses (currency like ($2.4)/(¥100), decimal/thousands like (18.5)/(1,200),
//    or >=3-digit non-year integer like (500) — never years (1900)-(2099), footnotes (1)-(99), or percentages (12.5%)/(100%))
// 2. Latin/Unicode words (excluding Han/Hiragana/Katakana/Hangul matched per-char) without gluing CJK commas
// 3. Individual CJK/Hiragana/Katakana/Hangul characters (character-level Chinese alignment)
// 4. Semantic currency/unit symbols (%, $, ¥, €, £, ℃, °C, °F, ‰)
const TOKEN_PATTERN =
  /[(\uff08]\s*(?:[$\u00a5\u20ac\u00a3\uFF04\uFFE5]\s*(?:[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[.\uFF0E][0-9\uFF10-\uFF19]+)|[0-9\uFF10-\uFF19]{1,3}(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))+(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[0-9\uFF10-\uFF19]+[.\uFF0E][0-9\uFF10-\uFF19]+|[.\uFF0E][0-9\uFF10-\uFF19]+|(?:(?!(?:19|20)[0-9\uFF10-\uFF19]{2}\s*[)\uff09])[0-9\uFF10-\uFF19]{3,}))\s*[)\uff09]|(?<![A-Za-z0-9\uFF10-\uFF19])[-\u2212\uff0d][$\u00a5\u20ac\u00a3\uFF04\uFFE5]\s*(?:[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[.\uFF0E][0-9\uFF10-\uFF19]+)|(?<![A-Za-z0-9\uFF10-\uFF19])[-\u2212\uff0d](?:[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|[.\uFF0E][0-9\uFF10-\uFF19]+)|[0-9\uFF10-\uFF19]+(?:[,\uFF0C][0-9\uFF10-\uFF19]{3}(?![0-9\uFF10-\uFF19]))*(?:[.\uFF0E][0-9\uFF10-\uFF19]+)?|(?<![A-Za-z0-9\uFF10-\uFF19])[.\uFF0E][0-9\uFF10-\uFF19]+|(?:(?!\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul})[\p{L}\p{N}])+(?:[._\-\uFF0E](?:(?!\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul})[\p{L}\p{N}])+)*|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|\u00b0[CcFf]|[%$\u00a5\u20ac\u00a3\u2103\u2030\uFF05\uFF04\uFFE5]/gu

const SYMBOL_ONLY_PATTERN = /^(?:[%$\u00a5\u20ac\u00a3\u2103\u2030]+|\u00b0[cf])$/

/** Normalizes a token for comparison (NFKC fullwidth->halfwidth + lowercase + canonical signed numbers). */
export function normalizeGroundingToken(raw: string): string {
  const nfkc = raw
    .normalize('NFKC')
    .replace(/[\u2212\uFF0D]/g, '-')
    .toLowerCase()
  if (isAccountingNegativeParen(nfkc)) {
    const inner = nfkc
      .slice(1, -1)
      .trim()
      .replace(/^[$\u00a5\u20ac\u00a3]\s*/, '')
      .replace(/%$/, '')
      .trim()
    const numeric = `-${inner.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')}`
    if (/^-(?:\d+(?:\.\d+)?|\.\d+)$/.test(numeric)) {
      return canonicalizeAsciiNumber(numeric)
    }
  }
  const negCurMatch = NEGATIVE_CURRENCY_EXACT_RE.exec(nfkc)
  if (negCurMatch) {
    const numeric = `-${negCurMatch[1]!.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')}`
    if (/^-(?:\d+(?:\.\d+)?|\.\d+)$/.test(numeric)) {
      return canonicalizeAsciiNumber(numeric)
    }
  }
  const numeric = nfkc.replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
  if (/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(numeric)) {
    return canonicalizeAsciiNumber(numeric)
  }
  return nfkc
}

/**
 * Tokenizes raw text without modifying CRLF/whitespace so every token's [start, end]
 * maps verbatim onto raw UTF-16 offsets (matching disk files and Monaco editor offsets).
 */
export function tokenizeForGrounding(
  text: string,
  quantities: readonly GroundingQuantity[] = []
): GroundingToken[] {
  const tokens: GroundingToken[] = []
  TOKEN_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_PATTERN.exec(text)) !== null) {
    const raw = match[0]
    const norm = normalizeGroundingToken(raw)
    if (!norm) {
      continue
    }
    tokens.push({
      raw,
      norm,
      start: match.index,
      end: match.index + raw.length,
      isSymbol: SYMBOL_ONLY_PATTERN.test(norm)
    })
  }
  return mergeQuantities(tokens, quantities)
}

/** Shared prefix of quantity tokens; the tokenizer never emits a raw `#`. */
export const QUANTITY_NORM_PREFIX = '#'

function isLatinWord(token: GroundingToken): boolean {
  return token.raw.length > 1 && /\p{L}/u.test(token.raw)
}

/** Replaces the tokens of each quantity by one token named after its value, so `5`, `\uFF15` and `\u4e94` are equal. */
function mergeQuantities(
  tokens: readonly GroundingToken[],
  quantities: readonly GroundingQuantity[]
): GroundingToken[] {
  if (quantities.length === 0) {
    return [...tokens]
  }
  const merged: GroundingToken[] = []
  let next = 0
  const pushQuantity = (quantity: GroundingQuantity): void => {
    const { raw, start, end } = quantity
    merged.push({ raw, norm: `${QUANTITY_NORM_PREFIX}${quantity.key}`, start, end, isSymbol: false })
  }
  for (const token of tokens) {
    while (next < quantities.length && quantities[next]!.end <= token.start) {
      pushQuantity(quantities[next]!)
      next += 1
    }
    const quantity = quantities[next]
    if (!quantity || quantity.start >= token.end) {
      merged.push(token)
    } else if (isLatinWord(token) && (quantity.start > token.start || quantity.end < token.end)) {
      // `Q3` and `v1.2.3` stay whole words; the number gate still compares the digits in them.
      merged.push(token)
      while (next < quantities.length && quantities[next]!.end <= token.end) {
        next += 1
      }
    }
  }
  for (; next < quantities.length; next += 1) {
    pushQuantity(quantities[next]!)
  }
  return merged
}

const ZH_NON_NEGATING_COMPOUNDS_REGEX =
  /\u4e0d\u53ef\u5426\u8ba4|\u4e0d\u53ef\u9006|\u4e0d\u52a8\u4ea7|\u4e0d\u9508\u94a2|\u65e0\u4eba\u673a|\u4e0d\u540c|\u4e0d\u9519|\u4e0d\u65ad|\u4e0d\u5c11|\u4e0d\u51e1|\u4e0d\u4fd7|\u4e0d\u83f2|\u4e0d\u96be|\u4e0d\u4e4f|\u4e0d\u7981|\u4e0d\u4ec5|\u65e0\u8bba|\u65e0\u7ebf|\u65e0\u635f|\u65e0\u7591|\u65e0\u5173|\u65e0\u7f1d|\u65e0\u9650|\u672a\u6765|\u672a\u5fc5|\u672a\u77e5|\u975e\u5e38|\u975e\u6d32|\u662f\u5426|\u5426\u5219/g
const NEGATION_MARKER_REGEX =
  /\u6ca1\u6709|\u5e76\u975e|\u7edd\u4e0d|\u5426\u8ba4|\u5426\u5b9a|\u5426\u51b3|\u7981\u6b62|\u4e25\u7981|\u7f3a\u4e4f|[\u4e0d\u672a\u65e0\u975e\u5426]|(?<![a-z0-9'])(?:not|no|never|without|neither|nor|none|nothing|fail|failed|fails|failing|deny|denied|denies|unable|zero|cannot|can't|don't|didn't|doesn't|won't|isn't|aren't|wasn't|weren't|shouldn't|wouldn't|couldn't|haven't|hasn't|hadn't)(?![a-z0-9'])/g

/** Extracts English & CJK negation/polarity markers in canonical form. */
export function extractNegationMarkers(text: string): string[] {
  const normalized = text
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u02BC\uFF07]/g, "'")
    .replace(ZH_NON_NEGATING_COMPOUNDS_REGEX, ' ')
    .toLowerCase()
  const matches = normalized.match(NEGATION_MARKER_REGEX)
  return matches ? [...matches] : []
}

/** Verifies symmetric negation/polarity parity so dropping OR inserting a negation never passes grounding. */
export function hasNegationIntegrity(extractionText: string, matchedSourceText: string): boolean {
  const claimed = extractNegationMarkers(extractionText)
  const source = extractNegationMarkers(matchedSourceText)
  if (claimed.length !== source.length) {
    return false
  }
  return multisetContains(source, claimed) && multisetContains(claimed, source)
}

export function multisetContains(
  sourceItems: readonly string[],
  claimedItems: readonly string[]
): boolean {
  if (claimedItems.length === 0) {
    return true
  }
  if (sourceItems.length < claimedItems.length) {
    return false
  }
  const counts = new Map<string, number>()
  for (const item of sourceItems) {
    counts.set(item, (counts.get(item) ?? 0) + 1)
  }
  for (const item of claimedItems) {
    const remaining = counts.get(item) ?? 0
    if (remaining <= 0) {
      return false
    }
    counts.set(item, remaining - 1)
  }
  return true
}

/** Precomputes 0-based UTF-16 start offset of every line (counts `\n`, CRLF- and LF-safe). */
export function computeLineStarts(text: string): number[] {
  const starts: number[] = [0]
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1)
    }
  }
  return starts
}

/** Binary-searches a precomputed `lineStarts` table for 1-based `{ line, col }` at `offset`. */
export function offsetToLineColumn(lineStarts: readonly number[], offset: number): LineColumn {
  const clamped = Math.max(0, offset)
  let lo = 0
  let hi = lineStarts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if ((lineStarts[mid] ?? 0) <= clamped) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }
  const lineStart = lineStarts[lo] ?? 0
  return {
    line: lo + 1,
    col: clamped - lineStart + 1
  }
}
