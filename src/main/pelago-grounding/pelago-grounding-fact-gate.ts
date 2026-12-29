// The fact gate: a passage grounds a claim only when numbers, units, negations and opposites are the same in both.
import type { PelagoNumberDifference } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { findEntityDifference, type MatchedTokenPair } from './pelago-grounding-entity-gate'
import { findQuantityDifference } from './pelago-grounding-number-gate'
import {
  extractPolarityTerms,
  findPolarityDifference,
  polarityTermsAround,
  withPrefixedNegations,
  type PolarityTerm
} from './pelago-grounding-polarity'
import { extractGroundingQuantities, type GroundingQuantity } from './pelago-grounding-quantities'
import type { ReferenceSpan } from './pelago-grounding-references'
import type { GroundingToken } from './pelago-grounding-tokenizer'

export type GroundingFacts = {
  quantities: readonly GroundingQuantity[]
  polarity: readonly PolarityTerm[]
}

/** State of the gate for one claim; keeps the difference seen in the closest refused passage. */
export type FactGate = GroundingFacts & {
  claimText: string
  claimTokens?: readonly GroundingToken[]
  claimRefs?: readonly ReferenceSpan[]
  difference: PelagoNumberDifference | null
  differenceRatio: number
  differenceFromEntity?: boolean
}

export function readFacts(text: string): GroundingFacts {
  return { quantities: extractGroundingQuantities(text), polarity: extractPolarityTerms(text) }
}

export function openFactGate(claimText: string): FactGate {
  return { claimText, ...readFacts(claimText), difference: null, differenceRatio: 0 }
}

type GatedSource = GroundingFacts & {
  sourceText: string
  tokens?: readonly GroundingToken[]
}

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
  match: { ratio: number; isQuote: boolean; matchedPairs?: readonly MatchedTokenPair[] }
): boolean {
  const coreDifference =
    findQuantityDifference(
      { text: gate.claimText, quantities: gate.quantities },
      source,
      start,
      end
    ) ??
    (match.isQuote
      ? findCutPolarity(gate, source, start, end)
      : findWordingDifference(gate, source, start, end))
  const entityDifference =
    coreDifference || match.isQuote || !match.matchedPairs || !gate.claimTokens || !source.tokens
      ? null
      : findEntityDifference({
          claimText: gate.claimText,
          claimTokens: gate.claimTokens,
          claimQuantities: gate.quantities,
          claimPolarity: gate.polarity,
          claimRefs: gate.claimRefs ?? [],
          sourceText: source.sourceText,
          sourceTokens: source.tokens,
          sourceQuantities: source.quantities,
          sourcePolarity: source.polarity,
          matchedPairs: match.matchedPairs
        })
  const difference = coreDifference ?? entityDifference
  const fromEntity = coreDifference === null && entityDifference !== null
  if (
    difference &&
    (match.ratio > gate.differenceRatio ||
      (!fromEntity && gate.differenceFromEntity && match.ratio >= gate.differenceRatio))
  ) {
    gate.difference = difference
    gate.differenceRatio = match.ratio
    gate.differenceFromEntity = fromEntity
  }
  return difference === null
}
