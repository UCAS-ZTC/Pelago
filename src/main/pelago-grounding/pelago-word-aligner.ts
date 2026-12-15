// Pure-TypeScript 4-tier deterministic WordAligner (exact -> boundary -> windowed LCS fuzzy -> ungrounded).
import type { PelagoAlignmentStatus } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  hasNegationIntegrity,
  hasNumericIntegrity,
  isAccountingNegativeParen,
  tokenizeForGrounding,
  type GroundingToken
} from './pelago-grounding-tokenizer'
import {
  FUZZY_ALIGNMENT_MIN_DENSITY,
  FUZZY_ALIGNMENT_MIN_THRESHOLD,
  findFuzzyLcsMatch
} from './pelago-word-aligner-fuzzy'

export { FUZZY_ALIGNMENT_MIN_DENSITY, FUZZY_ALIGNMENT_MIN_THRESHOLD }

const BOUNDARY_MIN_COVERAGE = 0.85
const MAX_RAW_SUBSTRING_PROBES = 32
const MAX_EXACT_TOKEN_PROBES = 2_000
const ASCII_WORD_CHAR = /^[A-Za-z0-9\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]$/
const DIGIT_CHAR = /^[0-9\uFF10-\uFF19]$/
const SIGN_CHAR = /^[-−－]$/
const CURRENCY_CHAR = /^[$¥€£\uFF04\uFFE5]$/
const OPEN_PAREN_CHAR = /^[(（]$/
const CLOSE_PAREN_CHAR = /^[)）]$/

export type AlignmentResult = {
  charStart: number | null
  charEnd: number | null
  matchedText: string | null
  alignmentStatus: PelagoAlignmentStatus
  confidence: number
  /** Next token index cursor hint for sequential disambiguation of repeated mentions. */
  nextTokenCursor: number
}

export type SourceAlignmentIndex = {
  sourceText: string
  tokens: GroundingToken[]
  /** Inverted index: normalized token -> sorted token positions in `tokens`. */
  positionsByNorm: Map<string, number[]>
}

export function buildSourceAlignmentIndex(sourceText: string): SourceAlignmentIndex {
  const tokens = tokenizeForGrounding(sourceText)
  const positionsByNorm = new Map<string, number[]>()
  for (let i = 0; i < tokens.length; i += 1) {
    const norm = tokens[i]!.norm
    const list = positionsByNorm.get(norm)
    if (list) {
      list.push(i)
    } else {
      positionsByNorm.set(norm, [i])
    }
  }
  return { sourceText, tokens, positionsByNorm }
}

function ungroundedResult(cursor: number): AlignmentResult {
  return {
    charStart: null,
    charEnd: null,
    matchedText: null,
    alignmentStatus: 'ungrounded',
    confidence: 0,
    nextTokenCursor: cursor
  }
}

function firstTokenAtOrAfterChar(tokens: readonly GroundingToken[], charOffset: number): number {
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

function isCleanRawSubstringBoundary(source: string, start: number, end: number): boolean {
  const first = source[start] ?? ''
  const last = source[end - 1] ?? ''
  const prev = start > 0 ? (source[start - 1] ?? '') : ''
  const next = end < source.length ? (source[end] ?? '') : ''

  if ((DIGIT_CHAR.test(first) || CURRENCY_CHAR.test(first)) && prev && next) {
    const openIdx = OPEN_PAREN_CHAR.test(prev)
      ? start - 1
      : DIGIT_CHAR.test(first) &&
          CURRENCY_CHAR.test(prev) &&
          start >= 2 &&
          OPEN_PAREN_CHAR.test(source[start - 2] ?? '')
        ? start - 2
        : -1
    const closeIdx = CLOSE_PAREN_CHAR.test(next)
      ? end
      : (next === '%' || next === '\uFF05') &&
          end + 1 < source.length &&
          CLOSE_PAREN_CHAR.test(source[end + 1] ?? '')
        ? end + 1
        : -1
    if (
      openIdx !== -1 &&
      closeIdx !== -1 &&
      isAccountingNegativeParen(source.slice(openIdx, closeIdx + 1))
    ) {
      return false
    }
  }

  if (ASCII_WORD_CHAR.test(first) && prev) {
    if (ASCII_WORD_CHAR.test(prev)) {
      return false
    }
    // Reject matching `"18.5"` inside `"-18.5"` or `".5"` inside `"1.5"`.
    if (DIGIT_CHAR.test(first)) {
      if (SIGN_CHAR.test(prev) && (start < 2 || !ASCII_WORD_CHAR.test(source[start - 2] ?? ''))) {
        return false
      }
      if (
        (prev === '.' || prev === '\uFF0E') &&
        start >= 2 &&
        DIGIT_CHAR.test(source[start - 2] ?? '')
      ) {
        return false
      }
    }
  }

  if (ASCII_WORD_CHAR.test(last) && next) {
    if (ASCII_WORD_CHAR.test(next)) {
      return false
    }
    // Reject truncating decimals (`"18"` inside `"18.5"`) or thousand groups (`"1,25"` inside `"1,250"`).
    if (DIGIT_CHAR.test(last)) {
      const nextAfter = end + 1 < source.length ? (source[end + 1] ?? '') : ''
      if ((next === '.' || next === '\uFF0E') && DIGIT_CHAR.test(nextAfter)) {
        return false
      }
      if (
        (next === ',' || next === '\uFF0C') &&
        /^\d{3}(?!\d)/.test(source.slice(end + 1, end + 5))
      ) {
        return false
      }
    }
  }
  return true
}

function findRawExactSubstring(
  index: SourceAlignmentIndex,
  extractionText: string,
  tokenCursor: number
): AlignmentResult | null {
  const trimmed = extractionText.trim()
  if (!trimmed) {
    return null
  }
  const cursorChar = index.tokens[tokenCursor]?.start ?? 0
  const searchRanges: [number, number][] =
    cursorChar > 0
      ? [
          [cursorChar, index.sourceText.length],
          [0, cursorChar + trimmed.length]
        ]
      : [[0, index.sourceText.length]]

  let probes = 0
  for (const [rangeStart, rangeLimit] of searchRanges) {
    let from = rangeStart
    while (from < rangeLimit && probes < MAX_RAW_SUBSTRING_PROBES) {
      const pos = index.sourceText.indexOf(trimmed, from)
      if (pos === -1 || pos >= rangeLimit) {
        break
      }
      probes += 1
      const end = pos + trimmed.length
      if (isCleanRawSubstringBoundary(index.sourceText, pos, end)) {
        const matchedText = index.sourceText.slice(pos, end)
        if (hasNumericIntegrity(trimmed, matchedText)) {
          return {
            charStart: pos,
            charEnd: end,
            matchedText,
            alignmentStatus: 'exact',
            confidence: 1,
            nextTokenCursor: firstTokenAtOrAfterChar(index.tokens, end)
          }
        }
      }
      from = pos + 1
    }
  }
  return null
}

function findExactTokenSequence(
  index: SourceAlignmentIndex,
  extTokens: readonly GroundingToken[],
  extractionText: string,
  tokenCursor: number
): AlignmentResult | null {
  const firstPositions = index.positionsByNorm.get(extTokens[0]!.norm)
  if (!firstPositions || firstPositions.length === 0) {
    return null
  }
  const m = extTokens.length
  const ordered = [
    ...firstPositions.filter((pos) => pos >= tokenCursor),
    ...firstPositions.filter((pos) => pos < tokenCursor)
  ]
  const limit = Math.min(ordered.length, MAX_EXACT_TOKEN_PROBES)
  for (let p = 0; p < limit; p += 1) {
    const startPos = ordered[p]!
    if (startPos + m > index.tokens.length) {
      continue
    }
    let ok = true
    for (let j = 1; j < m; j += 1) {
      if (index.tokens[startPos + j]!.norm !== extTokens[j]!.norm) {
        ok = false
        break
      }
    }
    if (ok) {
      const charStart = index.tokens[startPos]!.start
      const charEnd = index.tokens[startPos + m - 1]!.end
      const matchedText = index.sourceText.slice(charStart, charEnd)
      if (!hasNumericIntegrity(extractionText, matchedText)) {
        continue
      }
      return {
        charStart,
        charEnd,
        matchedText,
        alignmentStatus: 'exact',
        confidence: 1,
        nextTokenCursor: startPos + m
      }
    }
  }
  return null
}

/** Tier 2: checks sub-sequences trimmed by 1–2 leading/trailing tokens (`lesser`). */
function findBoundaryAdjustedMatch(
  index: SourceAlignmentIndex,
  extTokens: readonly GroundingToken[],
  extractionText: string,
  tokenCursor: number
): AlignmentResult | null {
  const m = extTokens.length
  if (m < 7) {
    return null
  }
  const maxTrim = Math.min(2, m - 3)
  for (let trimLeft = 0; trimLeft <= maxTrim; trimLeft += 1) {
    for (let trimRight = 0; trimRight <= maxTrim - trimLeft; trimRight += 1) {
      if (trimLeft === 0 && trimRight === 0) {
        continue
      }
      const subLen = m - trimLeft - trimRight
      if (subLen / m < BOUNDARY_MIN_COVERAGE) {
        continue
      }
      const sub = extTokens.slice(trimLeft, m - trimRight)
      const hit = findExactTokenSequence(index, sub, extractionText, tokenCursor)
      if (!hit || !hit.matchedText || !hasNegationIntegrity(extractionText, hit.matchedText)) {
        continue
      }
      return {
        ...hit,
        alignmentStatus: 'lesser',
        confidence: Number((0.9 * (subLen / m)).toFixed(3))
      }
    }
  }
  return null
}

/**
 * Aligns a single extracted claim against a pre-indexed source text using the 4-tier waterfall:
 * 1. Exact raw substring / NFKC token sequence (boundary-guarded + Numeric Integrity Gate)
 * 2. Boundary-trimmed exact match (`lesser`) + Numeric Integrity Gate
 * 3. Inverted-index windowed LCS (`fuzzy` / `greater`) + Density >= 1/3 + Threshold >= 0.75 + Numeric Integrity Gate
 * 4. `ungrounded`
 */
export function alignExtractionToSource(
  index: SourceAlignmentIndex,
  extractionText: string,
  tokenCursor = 0
): AlignmentResult {
  const trimmed = extractionText.trim()
  if (!trimmed || index.tokens.length === 0) {
    return ungroundedResult(tokenCursor)
  }

  const rawExact = findRawExactSubstring(index, trimmed, tokenCursor)
  if (rawExact) {
    return rawExact
  }

  const extTokens = tokenizeForGrounding(trimmed)
  if (extTokens.length === 0) {
    return ungroundedResult(tokenCursor)
  }

  const tokenExact = findExactTokenSequence(index, extTokens, trimmed, tokenCursor)
  if (tokenExact) {
    return tokenExact
  }

  const boundary = findBoundaryAdjustedMatch(index, extTokens, trimmed, tokenCursor)
  if (boundary) {
    return boundary
  }

  const fuzzy = findFuzzyLcsMatch(index, extTokens, trimmed, tokenCursor)
  if (fuzzy) {
    return fuzzy
  }

  return ungroundedResult(tokenCursor)
}
