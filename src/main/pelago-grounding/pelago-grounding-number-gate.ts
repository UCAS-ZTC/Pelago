// The number gate: a claim is grounded only by a source span with the same numbers, in the same order.
import type { PelagoNumberDifference } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { GroundingQuantity } from './pelago-grounding-quantities'
import { headerUnits, type QuantityUnit } from './pelago-grounding-units'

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

function quantityRange(
  source: readonly GroundingQuantity[],
  spanStart: number,
  spanEnd: number
): [from: number, to: number] {
  const from = firstQuantityEndingAfter(source, spanStart)
  let to = from
  while (to < source.length && source[to]!.start < spanEnd) {
    to += 1
  }
  return [from, to]
}

/**
 * Compares the claim's quantities with every source quantity the span touches. A quantity the span only
 * touches counts in full, so a claim of `5` never passes on `50` or on `5` of a larger unit.
 */
function findNumberDifference(
  claim: readonly GroundingQuantity[],
  source: readonly GroundingQuantity[],
  spanStart: number,
  spanEnd: number
): PelagoNumberDifference | null {
  const [from, to] = quantityRange(source, spanStart, spanEnd)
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

/** A number with its unit, as written. */
function withUnit(text: string, { start, end, unit }: GroundingQuantity): string {
  return unit && Math.abs(unit.start - end) <= 3
    ? text.slice(Math.min(start, unit.start), Math.max(end, unit.end))
    : text.slice(Math.min(start, unit?.start ?? start), end)
}

function agree(a: QuantityUnit, b: QuantityUnit): boolean {
  return a.keys.some((key) => b.keys.includes(key))
}

/** Compares the units of numbers that are already known to be equal, one by one. */
function findUnitDifference(
  claim: readonly GroundingQuantity[],
  claimText: string,
  source: readonly GroundingQuantity[],
  sourceText: string,
  spanStart: number,
  spanEnd: number
): PelagoNumberDifference | null {
  const [from] = quantityRange(source, spanStart, spanEnd)
  let header: string[] | null = null
  for (const [index, claimed] of claim.entries()) {
    const found = source[from + index]!
    const unit = claimed.unit
    if (unit && found.unit ? agree(unit, found.unit) : !unit && !found.unit) {
      continue
    }
    if (!unit || !found.unit) {
      if ((unit ?? found.unit)!.isOptional) {
        continue
      }
      // `Weight (kg): 5` states the unit of its 5 once, in front.
      if (unit) {
        header ??= headerUnits(sourceText.slice(spanStart, spanEnd))
        if (unit.keys.some((key) => header!.includes(key))) {
          continue
        }
      }
      // A quote may stop right after the number, but may not go on with a word the source does not have.
      if (
        found.unit &&
        found.unit.start >= spanEnd &&
        !/^[ \t]*\p{L}/u.test(claimText.slice(claimed.end))
      ) {
        continue
      }
    }
    return {
      kind: 'unit',
      claimNumber: withUnit(claimText, claimed),
      sourceNumber: withUnit(sourceText, found)
    }
  }
  return null
}

/** The first number, or unit of a number, on which claim and source span differ. */
export function findQuantityDifference(
  claim: { text: string; quantities: readonly GroundingQuantity[] },
  source: { sourceText: string; quantities: readonly GroundingQuantity[] },
  spanStart: number,
  spanEnd: number
): PelagoNumberDifference | null {
  return (
    findNumberDifference(claim.quantities, source.quantities, spanStart, spanEnd) ??
    findUnitDifference(
      claim.quantities,
      claim.text,
      source.quantities,
      source.sourceText,
      spanStart,
      spanEnd
    )
  )
}
