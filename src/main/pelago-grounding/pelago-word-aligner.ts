// Pure-TypeScript 4-tier deterministic WordAligner (exact -> boundary -> windowed LCS fuzzy -> ungrounded).
import type {
  PelagoAlignmentStatus,
  PelagoNumberDifference
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { passesNumberGate, type NumberGate } from './pelago-grounding-number-gate'
import { extractGroundingQuantities, type GroundingQuantity } from './pelago-grounding-quantities'
import {
  hasNegationIntegrity,
  tokenizeForGrounding,
  type GroundingToken
} from './pelago-grounding-tokenizer'
import {
  hasCleanLeadingNegationBoundary,
  hasCleanNumericUnitBoundary,
  isCleanRawSubstringBoundary
} from './pelago-word-aligner-boundary'
import {
  FUZZY_ALIGNMENT_MIN_DENSITY,
  FUZZY_ALIGNMENT_MIN_THRESHOLD,
  findFuzzyLcsMatch
} from './pelago-word-aligner-fuzzy'

export { FUZZY_ALIGNMENT_MIN_DENSITY, FUZZY_ALIGNMENT_MIN_THRESHOLD }

const BOUNDARY_MIN_COVERAGE = 0.85
const MAX_RAW_SUBSTRING_PROBES = 32
const MAX_EXACT_TOKEN_PROBES = 2_000

export type AlignmentResult = {
  charStart: number | null
  charEnd: number | null
  matchedText: string | null
  alignmentStatus: PelagoAlignmentStatus
  confidence: number
  /** Next token index cursor hint for sequential disambiguation of repeated mentions. */
  nextTokenCursor: number
  /** Set when a close passage was rejected only because its numbers differ from the claim's. */
  numberDifference?: PelagoNumberDifference
}

export type SourceAlignmentIndex = {
  sourceText: string
  tokens: GroundingToken[]
  /** Every quantity of the source, in order. */
  quantities: GroundingQuantity[]
  /** Inverted index: normalized token -> sorted token positions in `tokens`. */
  positionsByNorm: Map<string, number[]>
}

export function buildSourceAlignmentIndex(sourceText: string): SourceAlignmentIndex {
  const quantities = extractGroundingQuantities(sourceText)
  const tokens = tokenizeForGrounding(sourceText, quantities)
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
  return { sourceText, tokens, quantities, positionsByNorm }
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

function findRawExactSubstring(
  index: SourceAlignmentIndex,
  gate: NumberGate,
  tokenCursor: number
): AlignmentResult | null {
  const trimmed = gate.claimText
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
        if (
          passesNumberGate(gate, index, pos, end, 1) &&
          hasCleanLeadingNegationBoundary(index.sourceText, pos, end, trimmed)
        ) {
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
  gate: NumberGate,
  tokenCursor: number,
  coverage = 1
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
      if (
        !passesNumberGate(gate, index, charStart, charEnd, coverage) ||
        !hasCleanNumericUnitBoundary(index.sourceText, charStart, charEnd) ||
        !hasCleanLeadingNegationBoundary(index.sourceText, charStart, charEnd, gate.claimText)
      ) {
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
  gate: NumberGate,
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
      const hit = findExactTokenSequence(index, sub, gate, tokenCursor, subLen / m)
      if (!hit || !hit.matchedText || !hasNegationIntegrity(gate.claimText, hit.matchedText)) {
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
 * 1. Exact raw substring / NFKC token sequence (boundary-guarded + number gate)
 * 2. Boundary-trimmed exact match (`lesser`) + number gate
 * 3. Inverted-index windowed LCS (`fuzzy` / `greater`) + Density >= 1/3 + Threshold >= 0.75 + number gate
 * 4. `ungrounded`, with the differing number when a close passage failed only the number gate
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

  const claimQuantities = extractGroundingQuantities(trimmed)
  const gate: NumberGate = {
    claimText: trimmed,
    claimQuantities,
    difference: null,
    differenceRatio: 0
  }
  const extTokens = tokenizeForGrounding(trimmed, claimQuantities)
  const hit =
    findRawExactSubstring(index, gate, tokenCursor) ??
    (extTokens.length === 0
      ? null
      : (findExactTokenSequence(index, extTokens, gate, tokenCursor) ??
        findBoundaryAdjustedMatch(index, extTokens, gate, tokenCursor) ??
        findFuzzyLcsMatch(index, extTokens, gate, tokenCursor)))
  if (hit) {
    return hit
  }
  if (!gate.difference && claimQuantities.length > 0) {
    // A changed number can leave too few equal words in a short claim; look again for the passage it came from.
    findFuzzyLcsMatch(index, extTokens, gate, tokenCursor, true)
  }
  return {
    ...ungroundedResult(tokenCursor),
    ...(gate.difference ? { numberDifference: gate.difference } : {})
  }
}
