// Longest-common-subsequence windows over grounding tokens.
import type { MatchedTokenPair } from './pelago-grounding-entity-gate'
import { QUANTITY_NORM_PREFIX, type GroundingToken } from './pelago-grounding-tokenizer'

export type LcsWindow = {
  tokens: readonly GroundingToken[]
  start: number
  length: number
  /** Treats any two quantities as equal, to find the passage whose number the claim changed. */
  anyNumber: boolean
}

export type LcsBounds = {
  lcsLen: number
  firstMatched: number
  lastMatched: number
  pairs: readonly MatchedTokenPair[]
}

function sameToken(claimNorm: string, sourceNorm: string, anyNumber: boolean): boolean {
  return (
    claimNorm === sourceNorm ||
    (anyNumber &&
      ((claimNorm.startsWith(QUANTITY_NORM_PREFIX) && sourceNorm.startsWith(QUANTITY_NORM_PREFIX)) ||
        (claimNorm.startsWith('@') && sourceNorm.startsWith('@'))))
  )
}

/** Fast 2-row rolling LCS length check (O(n) memory) used to skip non-qualifying windows before backtracking. */
export function computeWindowLcsLength(
  window: LcsWindow,
  extTokens: readonly GroundingToken[]
): number {
  const m = extTokens.length
  const n = window.length
  let prev = new Uint16Array(n + 1)
  let curr = new Uint16Array(n + 1)
  for (let i = 1; i <= m; i += 1) {
    const extNorm = extTokens[i - 1]!.norm
    curr[0] = 0
    for (let j = 1; j <= n; j += 1) {
      if (sameToken(extNorm, window.tokens[window.start + j - 1]!.norm, window.anyNumber)) {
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

/**
 * Token bounds of the best match, read back from its earliest and its latest possible end. Both are needed:
 * among similar rows the latest end can reach into the next row and pick up that row's number.
 */
export function computeWindowLcsBounds(
  window: LcsWindow,
  extTokens: readonly GroundingToken[]
): LcsBounds[] {
  const m = extTokens.length
  const n = window.length
  const cols = n + 1
  const dp = new Uint16Array((m + 1) * cols)
  const isMatch = (i: number, j: number): boolean =>
    sameToken(extTokens[i - 1]!.norm, window.tokens[window.start + j - 1]!.norm, window.anyNumber)

  for (let i = 1; i <= m; i += 1) {
    const row = i * cols
    const prevRow = (i - 1) * cols
    for (let j = 1; j <= n; j += 1) {
      if (isMatch(i, j)) {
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
    return []
  }
  const readBack = (end: number): LcsBounds => {
    let i = m
    let j = end
    let firstMatched = -1
    let lastMatched = -1
    const reversedPairs: MatchedTokenPair[] = []
    while (i > 0 && j > 0) {
      if (isMatch(i, j)) {
        const srcIdx = window.start + j - 1
        if (lastMatched === -1) {
          lastMatched = srcIdx
        }
        firstMatched = srcIdx
        reversedPairs.push([i - 1, srcIdx])
        i -= 1
        j -= 1
      } else if (dp[(i - 1) * cols + j]! >= dp[i * cols + (j - 1)]!) {
        i -= 1
      } else {
        j -= 1
      }
    }
    reversedPairs.reverse()
    return { lcsLen, firstMatched, lastMatched, pairs: reversedPairs }
  }

  let earliestEnd = n
  while (earliestEnd > 1 && dp[m * cols + earliestEnd - 1] === lcsLen) {
    earliestEnd -= 1
  }
  const latest = readBack(n)
  const earliest = readBack(earliestEnd)
  return latest.firstMatched === earliest.firstMatched &&
    latest.lastMatched === earliest.lastMatched
    ? [latest]
    : [latest, earliest]
}
