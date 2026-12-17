// Inverted-index windowed LCS fuzzy token alignment with density & numeric integrity gates.
import type { PelagoAlignmentStatus } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  hasNegationIntegrity,
  hasNumericIntegrity,
  type GroundingToken
} from './pelago-grounding-tokenizer'
import type { AlignmentResult, SourceAlignmentIndex } from './pelago-word-aligner'
import {
  hasCleanLeadingNegationBoundary,
  hasCleanNumericUnitBoundary
} from './pelago-word-aligner-boundary'

export const FUZZY_ALIGNMENT_MIN_THRESHOLD = 0.75
export const FUZZY_ALIGNMENT_MIN_DENSITY = 1 / 3
const MAX_LCS_WINDOW_TOKENS = 240
const MAX_CANDIDATE_STARTS = 48
const MAX_POSTING_LIST_LEN = 400
const MAX_CLAIM_DP_CELLS = 600_000

/** Fast 2-row rolling LCS length check (O(n) memory) used to skip non-qualifying windows before backtracking. */
function computeWindowLcsLength(
  srcTokens: readonly GroundingToken[],
  winStart: number,
  winLen: number,
  extTokens: readonly GroundingToken[]
): number {
  const m = extTokens.length
  const n = winLen
  let prev = new Uint16Array(n + 1)
  let curr = new Uint16Array(n + 1)
  for (let i = 1; i <= m; i += 1) {
    const extNorm = extTokens[i - 1]!.norm
    curr[0] = 0
    for (let j = 1; j <= n; j += 1) {
      if (extNorm === srcTokens[winStart + j - 1]!.norm) {
        curr[j] = prev[j - 1]! + 1
      } else {
        const up = prev[j]!
        const left = curr[j - 1]!
        curr[j] = up >= left ? up : left
      }
    }
    const tmp = prev
    prev = curr
    curr = tmp
  }
  return prev[n]!
}

function computeWindowLcsBounds(
  srcTokens: readonly GroundingToken[],
  winStart: number,
  winLen: number,
  extTokens: readonly GroundingToken[]
): { lcsLen: number; firstMatched: number; lastMatched: number } {
  const m = extTokens.length
  const n = winLen
  const cols = n + 1
  const dp = new Uint16Array((m + 1) * cols)

  for (let i = 1; i <= m; i += 1) {
    const extNorm = extTokens[i - 1]!.norm
    const row = i * cols
    const prevRow = (i - 1) * cols
    for (let j = 1; j <= n; j += 1) {
      if (extNorm === srcTokens[winStart + j - 1]!.norm) {
        dp[row + j] = dp[prevRow + j - 1]! + 1
      } else {
        const up = dp[prevRow + j]!
        const left = dp[row + j - 1]!
        dp[row + j] = up >= left ? up : left
      }
    }
  }

  const lcsLen = dp[m * cols + n]!
  if (lcsLen === 0) {
    return { lcsLen: 0, firstMatched: -1, lastMatched: -1 }
  }

  let i = m
  let j = n
  let firstMatched = -1
  let lastMatched = -1
  while (i > 0 && j > 0) {
    if (extTokens[i - 1]!.norm === srcTokens[winStart + j - 1]!.norm) {
      const srcIdx = winStart + j - 1
      if (lastMatched === -1) {
        lastMatched = srcIdx
      }
      firstMatched = srcIdx
      i -= 1
      j -= 1
    } else if (dp[(i - 1) * cols + j]! >= dp[i * cols + (j - 1)]!) {
      i -= 1
    } else {
      j -= 1
    }
  }
  return { lcsLen, firstMatched, lastMatched }
}

function collectCandidateWindowStarts(
  index: SourceAlignmentIndex,
  extTokens: readonly GroundingToken[],
  maxSpanTokens: number,
  tokenCursor: number
): number[] {
  const bucketSize = Math.max(4, Math.floor(maxSpanTokens / 2))
  const bucketScore = new Map<number, number>()
  const seenNorms = new Set<string>()
  let indexedNormCount = 0

  for (const tok of extTokens) {
    if (seenNorms.has(tok.norm)) {
      continue
    }
    seenNorms.add(tok.norm)
    const positions = index.positionsByNorm.get(tok.norm)
    if (!positions || positions.length > MAX_POSTING_LIST_LEN) {
      continue
    }
    indexedNormCount += 1
    // Deduplicate (token, bucket) so one repeated token cannot crowd out real multi-token hits.
    const seenBuckets = new Set<number>()
    for (const pos of positions) {
      const bucket = Math.floor(pos / bucketSize)
      if (!seenBuckets.has(bucket)) {
        seenBuckets.add(bucket)
        bucketScore.set(bucket, (bucketScore.get(bucket) ?? 0) + 1)
      }
    }
  }

  if (indexedNormCount === 0) {
    const starts = new Set<number>()
    const anchor = Math.max(0, Math.min(tokenCursor, Math.max(0, index.tokens.length - 1)))
    starts.add(Math.max(0, anchor - extTokens.length))
    starts.add(anchor)
    starts.add(0)
    return [...starts].toSorted((a, b) => a - b)
  }

  const cursorBucket = Math.floor(tokenCursor / bucketSize)
  const minHits = indexedNormCount <= 1 ? 1 : Math.max(2, Math.ceil(indexedNormCount * 0.35))
  const rankedBuckets = [...bucketScore.entries()]
    .filter(([, score]) => score >= minHits)
    .toSorted((a, b) => {
      if (b[1] !== a[1]) {
        return b[1] - a[1]
      }
      const aAfter = a[0] >= cursorBucket ? 1 : 0
      const bAfter = b[0] >= cursorBucket ? 1 : 0
      if (bAfter !== aAfter) {
        return bAfter - aAfter
      }
      return Math.abs(a[0] - cursorBucket) - Math.abs(b[0] - cursorBucket)
    })
    .slice(0, MAX_CANDIDATE_STARTS)

  const leadBack = Math.max(extTokens.length, maxSpanTokens - extTokens.length)
  const starts = new Set<number>()
  for (const [bucket] of rankedBuckets) {
    starts.add(Math.max(0, bucket * bucketSize - leadBack))
  }
  return [...starts].toSorted((a, b) => a - b)
}

/** Tier 3 fuzzy alignment: bounded windowed LCS guarded by threshold >= 0.75, density >= 1/3, and numeric integrity. */
export function findFuzzyLcsMatch(
  index: SourceAlignmentIndex,
  extTokens: readonly GroundingToken[],
  extractionText: string,
  tokenCursor: number
): AlignmentResult | null {
  const m = extTokens.length
  if (m < 2 || m > MAX_LCS_WINDOW_TOKENS) {
    return null
  }
  const maxAllowedSpan = Math.min(
    MAX_LCS_WINDOW_TOKENS,
    Math.max(m, Math.floor(m / FUZZY_ALIGNMENT_MIN_DENSITY))
  )
  const candidateStarts = collectCandidateWindowStarts(
    index,
    extTokens,
    maxAllowedSpan,
    tokenCursor
  )
  if (candidateStarts.length === 0) {
    return null
  }

  let best: {
    score: number
    density: number
    firstIdx: number
    lastIdx: number
    afterCursor: boolean
  } | null = null

  const minLcsNeeded = Math.ceil(m * FUZZY_ALIGNMENT_MIN_THRESHOLD)
  let dpCellsSpent = 0

  for (const winStart of candidateStarts) {
    const winLen = Math.min(
      MAX_LCS_WINDOW_TOKENS,
      Math.min(maxAllowedSpan + m, index.tokens.length - winStart)
    )
    if (winLen < minLcsNeeded) {
      continue
    }
    const cellCost = m * winLen
    if (dpCellsSpent + cellCost > MAX_CLAIM_DP_CELLS) {
      break
    }
    dpCellsSpent += cellCost
    const quickLcs = computeWindowLcsLength(index.tokens, winStart, winLen, extTokens)
    if (quickLcs < minLcsNeeded) {
      continue
    }
    const { lcsLen, firstMatched, lastMatched } = computeWindowLcsBounds(
      index.tokens,
      winStart,
      winLen,
      extTokens
    )
    if (firstMatched === -1 || lastMatched === -1) {
      continue
    }
    const ratio = lcsLen / m
    if (ratio < FUZZY_ALIGNMENT_MIN_THRESHOLD) {
      continue
    }
    const spanTokenLen = lastMatched - firstMatched + 1
    const density = lcsLen / spanTokenLen
    if (density < FUZZY_ALIGNMENT_MIN_DENSITY) {
      continue
    }
    const charStart = index.tokens[firstMatched]!.start
    const charEnd = index.tokens[lastMatched]!.end
    const matchedText = index.sourceText.slice(charStart, charEnd)
    if (
      !hasCleanNumericUnitBoundary(index.sourceText, charStart, charEnd) ||
      !hasNumericIntegrity(extractionText, matchedText) ||
      !hasNegationIntegrity(extractionText, matchedText) ||
      !hasCleanLeadingNegationBoundary(index.sourceText, charStart, charEnd, extractionText)
    ) {
      continue
    }
    const afterCursor = firstMatched >= tokenCursor
    const better =
      !best ||
      ratio > best.score + 0.001 ||
      (Math.abs(ratio - best.score) <= 0.001 &&
        (density > best.density + 0.01 ||
          (Math.abs(density - best.density) <= 0.01 && afterCursor && !best.afterCursor)))
    if (better) {
      best = { score: ratio, density, firstIdx: firstMatched, lastIdx: lastMatched, afterCursor }
    }
  }

  if (!best) {
    return null
  }
  const charStart = index.tokens[best.firstIdx]!.start
  const charEnd = index.tokens[best.lastIdx]!.end
  const matchedText = index.sourceText.slice(charStart, charEnd)
  const status: PelagoAlignmentStatus =
    best.score === 1 && best.lastIdx - best.firstIdx + 1 > m ? 'greater' : 'fuzzy'
  return {
    charStart,
    charEnd,
    matchedText,
    alignmentStatus: status,
    confidence: Number((status === 'greater' ? 0.92 : best.score * 0.9).toFixed(3)),
    nextTokenCursor: best.lastIdx + 1
  }
}
