// CJK-aware Unicode & NFKC tokenizer preserving exact raw UTF-16 code-unit offsets (CRLF-safe).

import {
  canonicalizeAsciiNumber,
  extractCanonicalNumbers,
  isAccountingNegativeParen,
  NEGATIVE_CURRENCY_EXACT_RE
} from './pelago-grounding-ascii-number'
import type { GroundingFacts } from './pelago-grounding-fact-gate'
import type { PolarityTerm } from './pelago-grounding-polarity'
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
  { quantities, polarity }: GroundingFacts = { quantities: [], polarity: [] }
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
  return mergeFacts(tokens, factTokens(quantities, polarity))
}

/** Shared prefix of quantity tokens; the tokenizer never emits a raw `#`. */
export const QUANTITY_NORM_PREFIX = '#'

function isLatinWord(token: GroundingToken): boolean {
  return token.raw.length > 1 && /\p{L}/u.test(token.raw)
}

/** One token per number, per unit written after it and per negation, each named after its meaning. */
function factTokens(
  quantities: readonly GroundingQuantity[],
  polarity: readonly PolarityTerm[]
): GroundingToken[] {
  const numbers = quantities.flatMap(({ raw, key, start, end, unit }, index) => {
    const number = { raw, norm: `${QUANTITY_NORM_PREFIX}${key}`, start, end, isSymbol: false }
    const isOwnUnit = unit && unit.start >= end && unit !== quantities[index + 1]?.unit
    return isOwnUnit
      ? [
          number,
          { raw: unit.raw, norm: `@${unit.keys[0]}`, start: unit.start, end: unit.end, isSymbol: false }
        ]
      : [number]
  })
  // Words for up and down stay words: they tell a close paraphrase from a quote.
  const negations = polarity
    .filter((term) => term.isStrict && !term.keys[0]!.startsWith('direction:'))
    .map(({ raw, keys, start, end }) => ({ raw, norm: `!${keys[0]}`, start, end, isSymbol: false }))
  const merged: GroundingToken[] = []
  for (const token of [...numbers, ...negations].toSorted((a, b) => a.start - b.start)) {
    if (token.start >= (merged.at(-1)?.end ?? 0)) {
      merged.push(token)
    }
  }
  return merged
}

/** Puts the fact tokens in place of the words they stand for, so `5`, `\uFF15` and `\u4e94` are equal. */
function mergeFacts(
  tokens: readonly GroundingToken[],
  facts: readonly GroundingToken[]
): GroundingToken[] {
  if (facts.length === 0) {
    return [...tokens]
  }
  const merged: GroundingToken[] = []
  let next = 0
  for (const token of tokens) {
    while (next < facts.length && facts[next]!.end <= token.start) {
      merged.push(facts[next]!)
      next += 1
    }
    const fact = facts[next]
    if (!fact || fact.start >= token.end) {
      merged.push(token)
    } else if (isLatinWord(token) && (fact.start > token.start || fact.end < token.end)) {
      // `Q3` and `v1.2.3` stay whole words; the fact gate still compares the digits in them.
      merged.push(token)
      while (next < facts.length && facts[next]!.end <= token.end) {
        next += 1
      }
    }
  }
  for (; next < facts.length; next += 1) {
    merged.push(facts[next]!)
  }
  return merged
}

/** Index of the first token that starts at or after `charOffset`. */
export function firstTokenAtOrAfterChar(tokens: readonly GroundingToken[], charOffset: number): number {
  let lo = 0
  let hi = tokens.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (tokens[mid]!.start < charOffset) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  return lo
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
