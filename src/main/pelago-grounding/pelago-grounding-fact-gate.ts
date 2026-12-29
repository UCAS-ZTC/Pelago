// The fact gate: a passage grounds a claim only when numbers, units, negations and opposites are the same in both.
import type { PelagoNumberDifference } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { findQuantityDifference } from './pelago-grounding-number-gate'
import {
  extractPolarityTerms,
  findPolarityDifference,
  polarityTermsAround,
  withPrefixedNegations,
  type PolarityTerm
} from './pelago-grounding-polarity'
import { extractGroundingQuantities, type GroundingQuantity } from './pelago-grounding-quantities'

export type GroundingFacts = {
  quantities: readonly GroundingQuantity[]
  polarity: readonly PolarityTerm[]
}

/** State of the gate for one claim; keeps the difference seen in the closest refused passage. */
export type FactGate = GroundingFacts & {
  claimText: string
  difference: PelagoNumberDifference | null
  differenceRatio: number
}

export function readFacts(text: string): GroundingFacts {
  return { quantities: extractGroundingQuantities(text), polarity: extractPolarityTerms(text) }
}

export function openFactGate(claimText: string): FactGate {
  return { claimText, ...readFacts(claimText), difference: null, differenceRatio: 0 }
}

type GatedSource = GroundingFacts & { sourceText: string }

/** An exact quote can only change its meaning by what it leaves out in front, behind, or in a cut word. */
function findCutPolarity(
  gate: FactGate,
  source: GatedSource,
  start: number,
  end: number
): PelagoNumberDifference | null {
  const { leading, inside } = polarityTermsAround(source.sourceText, source.polarity, start, end)
  const cut = leading.at(-1) ?? inside.find((term) => term.start < start || term.end > end)
  return cut
    ? (findPolarityDifference(gate.polarity, [...leading, ...inside]) ?? {
        kind: 'wording',
        claimNumber: null,
        sourceNumber: cut.raw
      })
    : null
}

function findWordingDifference(
  gate: FactGate,
  source: GatedSource,
  start: number,
  end: number
): PelagoNumberDifference | null {
  const spanText = source.sourceText.slice(start, end)
  const { leading, inside, nearby } = polarityTermsAround(
    source.sourceText,
    source.polarity,
    start,
    end
  )
  return findPolarityDifference(
    withPrefixedNegations(gate.polarity, gate.claimText, 0, spanText),
    withPrefixedNegations([...leading, ...inside], spanText, start, gate.claimText),
    nearby
  )
}

/** True when the span states the same facts; otherwise remembers the word or number that differs. */
export function passesFactGate(
  gate: FactGate,
  source: GatedSource,
  start: number,
  end: number,
  match: { ratio: number; isQuote: boolean }
): boolean {
  const difference =
    findQuantityDifference(
      { text: gate.claimText, quantities: gate.quantities },
      source,
      start,
      end
    ) ??
    (match.isQuote
      ? findCutPolarity(gate, source, start, end)
      : findWordingDifference(gate, source, start, end))
  if (difference && match.ratio > gate.differenceRatio) {
    gate.difference = difference
    gate.differenceRatio = match.ratio
  }
  return difference === null
}
