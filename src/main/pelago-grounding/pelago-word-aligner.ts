// Pure-TypeScript 4-tier deterministic WordAligner (exact -> boundary -> windowed LCS fuzzy -> ungrounded).
import type {
  PelagoAlignmentStatus,
  PelagoNumberDifference
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  openFactGate,
  passesFactGate,
  readFacts,
  type FactGate,
  type GroundingFacts
} from './pelago-grounding-fact-gate'
import {
  extractValidClaimReferences,
  hasEnoughCoreTokens,
  stripValidReferenceTokens
} from './pelago-grounding-references'
import {
  firstTokenAtOrAfterChar,
  tokenizeForGrounding,
  type GroundingToken
} from './pelago-grounding-tokenizer'
import {
  hasCleanNumericUnitBoundary,
  isCleanRawSubstringBoundary
} from './pelago-word-aligner-boundary'
import { findContradictingStatement } from './pelago-word-aligner-contradiction'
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
  /** Set when a close passage was rejected only because a number, unit or negation differs. */
  numberDifference?: PelagoNumberDifference
}

export type SourceAlignmentIndex = GroundingFacts & {
  sourceText: string
  tokens: GroundingToken[]
  /** Inverted index: normalized token -> sorted token positions in `tokens`. */
  positionsByNorm: Map<string, number[]>
}

export function buildSourceAlignmentIndex(sourceText: string): SourceAlignmentIndex {
  const facts = readFacts(sourceText)
  const tokens = tokenizeForGrounding(sourceText, facts)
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
  return { sourceText, tokens, ...facts, positionsByNorm }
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

function findRawExactSubstring(
  index: SourceAlignmentIndex,
  gate: FactGate,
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
        if (passesFactGate(gate, index, pos, end, { ratio: 1, isQuote: true })) {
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
  gate: FactGate,
  tokenCursor: number,
  coverage = 1,
  claimIndexMap?: readonly number[]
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
      const matchedPairs = claimIndexMap
        ? Array.from({ length: m }, (_, j) => [claimIndexMap[j]!, startPos + j] as const)
        : undefined
      if (
        !passesFactGate(gate, index, charStart, charEnd, {
          ratio: coverage,
          isQuote: coverage === 1 && !claimIndexMap,
          ...(matchedPairs ? { matchedPairs } : {})
        }) ||
        !hasCleanNumericUnitBoundary(index.sourceText, charStart, charEnd)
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
  gate: FactGate,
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
      const indexMap = Array.from({ length: subLen }, (_, j) => trimLeft + j)
      const hit = findExactTokenSequence(index, sub, gate, tokenCursor, subLen / m, indexMap)
      if (!hit) {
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

/** Tier 3b: aligns a claim whose referential words (`that day`, `the store`, `it`, or Chinese equivalents) refer to context in the source. */
function findReferenceAdjustedMatch(
  index: SourceAlignmentIndex,
  extTokens: readonly GroundingToken[],
  gate: FactGate,
  tokenCursor: number
): AlignmentResult | null {
  const refs = gate.claimRefs ?? []
  if (refs.length === 0) {
    return null
  }
  const { coreTokens, coreToOriginal } = stripValidReferenceTokens(extTokens, refs)
  if (coreTokens.length >= extTokens.length || !hasEnoughCoreTokens(coreTokens)) {
    return null
  }
  const exactCore = findExactTokenSequence(
    index,
    coreTokens,
    gate,
    tokenCursor,
    coreTokens.length / extTokens.length,
    coreToOriginal
  )
  if (exactCore) {
    return { ...exactCore, alignmentStatus: 'fuzzy', confidence: 0.85 }
  }
  return findFuzzyLcsMatch(index, coreTokens, gate, tokenCursor, false, coreToOriginal)
}

/**
 * Aligns a single extracted claim against a pre-indexed source text using the 4-tier waterfall:
 * 1. Exact raw substring / NFKC token sequence (boundary-guarded + fact gate)
 * 2. Boundary-trimmed exact match (`lesser`) + fact gate
 * 3. Inverted-index windowed LCS (`fuzzy` / `greater`) + Density >= 1/3 + Threshold >= 0.75 + fact gate
 * 4. `ungrounded`, with the differing number or word when a close passage failed only the fact gate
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

  const gate = openFactGate(trimmed)
  const extTokens = tokenizeForGrounding(trimmed, gate)
  gate.claimTokens = extTokens
  gate.claimRefs = extractValidClaimReferences(trimmed, index.sourceText, index.quantities)
  const hit =
    findRawExactSubstring(index, gate, tokenCursor) ??
    (extTokens.length === 0
      ? null
      : (findExactTokenSequence(index, extTokens, gate, tokenCursor) ??
        findBoundaryAdjustedMatch(index, extTokens, gate, tokenCursor) ??
        findFuzzyLcsMatch(index, extTokens, gate, tokenCursor) ??
        findReferenceAdjustedMatch(index, extTokens, gate, tokenCursor)))
  const contradiction =
    hit && (hit.alignmentStatus === 'lesser' || hit.alignmentStatus === 'fuzzy')
      ? findContradictingStatement(index, extTokens, gate, {
          charStart: hit.charStart!,
          charEnd: hit.charEnd!
        })
      : null
  if (contradiction) {
    return { ...ungroundedResult(tokenCursor), numberDifference: contradiction }
  }
  if (hit) {
    return hit
  }
  if (!gate.difference && gate.quantities.length > 0) {
    // A changed number can leave too few equal words in a short claim; look again for the passage it came from.
    findFuzzyLcsMatch(index, extTokens, gate, tokenCursor, true)
    if (!gate.difference && (gate.claimRefs?.length ?? 0) > 0) {
      const { coreTokens, coreToOriginal } = stripValidReferenceTokens(extTokens, gate.claimRefs!)
      if (coreTokens.length < extTokens.length && hasEnoughCoreTokens(coreTokens)) {
        findFuzzyLcsMatch(index, coreTokens, gate, tokenCursor, true, coreToOriginal)
      }
    }
  }
  return {
    ...ungroundedResult(tokenCursor),
    ...(gate.difference ? { numberDifference: gate.difference } : {})
  }
}
