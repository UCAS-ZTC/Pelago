// The number gate: a claim is grounded only by a source span with the same numbers, in the same order.
import type { PelagoNumberDifference } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { GroundingQuantity } from './pelago-grounding-quantities'
import { multisetContains } from './pelago-grounding-tokenizer'

const NEARBY_CHARS = 6

/** The same spelling is the same number even when the words around it make one side read differently. */
function sameQuantity(a: GroundingQuantity, b: GroundingQuantity): boolean {
  return a.key === b.key || a.raw === b.raw
}

/** Index of the first quantity that ends after `offset`. */
function firstQuantityEndingAfter(
  quantities: readonly GroundingQuantity[],
  offset: number
): number {
  let low = 0
  let high = quantities.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (quantities[middle]!.end <= offset) {
      low = middle + 1
    } else {
      high = middle
    }
  }
  return low
}

/**
 * Compares the claim's quantities with every source quantity the span touches. A quantity the span only
 * touches counts in full, so a claim of `5` never passes on `50` or on `5` of a larger unit.
 */
export function findNumberDifference(
  claim: readonly GroundingQuantity[],
  source: readonly GroundingQuantity[],
  spanStart: number,
  spanEnd: number
): PelagoNumberDifference | null {
  const from = firstQuantityEndingAfter(source, spanStart)
  let to = from
  while (to < source.length && source[to]!.start < spanEnd) {
    to += 1
  }
  let head = 0
  while (
    head < claim.length &&
    from + head < to &&
    sameQuantity(claim[head]!, source[from + head]!)
  ) {
    head += 1
  }
  if (head === claim.length && from + head === to) {
    return null
  }
  let tail = 0
  while (
    tail < claim.length - head &&
    tail < to - from - head &&
    sameQuantity(claim[claim.length - 1 - tail]!, source[to - 1 - tail]!)
  ) {
    tail += 1
  }
  const claimed = head < claim.length - tail ? claim[head]! : null
  let found = from + head < to - tail ? source[from + head]! : null
  if (claimed && !found) {
    // The source number often stands right beside the matched words; name it.
    const after = source[to]
    const before = source[from - 1]
    found =
      after && after.start - spanEnd <= NEARBY_CHARS && !sameQuantity(after, claimed)
        ? after
        : before && spanStart - before.end <= NEARBY_CHARS && !sameQuantity(before, claimed)
          ? before
          : null
  }
  return { claimNumber: claimed?.raw ?? null, sourceNumber: found?.raw ?? null }
}

const ZH_NON_UNIT_WORDS_REGEX =
  /\u4e8b\u534a\u529f\u500d|\u5143\u65e6|\u5143\u7d20|\u5355\u5143|\u516c\u5143|\u5143\u5e74|\u591a\u5143|\u4e00\u5143\u5316/g
const HONORIFIC_MS_REGEX = /(?<![A-Za-z0-9])Ms\.(?![A-Za-z0-9])/g
// Scale words and percent signs belong to the value of a quantity, so only the other units are listed here.
const UNIT_MARKER_REGEX =
  /\u00b0[cf]|[$\u00a5\u20ac\u00a3]|\u7f8e\u5143|\u6b27\u5143|[\u5143\u500d]|(?<![a-z0-9])(?:usd|eur|cny|rmb|gbp|jpy|tb|gb|mb|kb|ms|kg|lb)(?![a-z0-9])/g
const NON_CRITICAL_UNITS: ReadonlySet<string> = new Set(['\u00b0c', '\u00b0f', 'ms', 'kg', 'lb'])

function extractUnitMarkers(text: string): string[] {
  return (
    text
      .normalize('NFKC')
      .replace(ZH_NON_UNIT_WORDS_REGEX, ' ')
      .replace(HONORIFIC_MS_REGEX, ' ')
      .toLowerCase()
      .match(UNIT_MARKER_REGEX) ?? []
  )
}

/** Next to a number, the claim's units must be in the source, and no currency or data unit may be dropped. */
export function hasUnitIntegrity(extractionText: string, matchedSourceText: string): boolean {
  const claimed = extractUnitMarkers(extractionText)
  const source = extractUnitMarkers(matchedSourceText)
  const isCritical = (unit: string): boolean => !NON_CRITICAL_UNITS.has(unit)
  return (
    multisetContains(source, claimed) &&
    multisetContains(claimed.filter(isCritical), source.filter(isCritical))
  )
}

/** State of the number gate for one claim; keeps the difference seen in the closest rejected passage. */
export type NumberGate = {
  claimText: string
  claimQuantities: readonly GroundingQuantity[]
  difference: PelagoNumberDifference | null
  differenceRatio: number
}

/** True when the span carries the claim's numbers and units; otherwise remembers which number differs. */
export function passesNumberGate(
  gate: NumberGate,
  source: { sourceText: string; quantities: readonly GroundingQuantity[] },
  spanStart: number,
  spanEnd: number,
  matchRatio: number
): boolean {
  const { claimQuantities, claimText } = gate
  const difference = findNumberDifference(claimQuantities, source.quantities, spanStart, spanEnd)
  if (difference) {
    if (matchRatio > gate.differenceRatio) {
      gate.difference = difference
      gate.differenceRatio = matchRatio
    }
    return false
  }
  return (
    claimQuantities.length === 0 ||
    hasUnitIntegrity(claimText, source.sourceText.slice(spanStart, spanEnd))
  )
}
