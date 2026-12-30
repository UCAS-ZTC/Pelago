// Among similar statements a claim about one can match another: `B is done` fits `A is done` as well as `B is not done`.
import type { PelagoNumberDifference } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { passesFactGate, type FactGate } from './pelago-grounding-fact-gate'
import { isCoveredByReferences } from './pelago-grounding-references'
import { firstTokenAtOrAfterChar, type GroundingToken } from './pelago-grounding-tokenizer'
import type { SourceAlignmentIndex } from './pelago-word-aligner'
import { computeWindowLcsBounds, computeWindowLcsLength } from './pelago-word-aligner-lcs'

const STATEMENT_END_RE = /[\u3002\uff01\uff1f\uff1b!?;\n]|\.(?=\s)/
const MAX_STATEMENT_TOKENS = 120
const MAX_CHECKED_STATEMENTS = 12

/** Tokens of the statement around `at`, bounded by sentence ends. */
function statementAround(
  index: SourceAlignmentIndex,
  at: number
): { start: number; length: number } {
  const { tokens, sourceText } = index
  const isBreak = (left: number): boolean =>
    STATEMENT_END_RE.test(sourceText.slice(tokens[left]!.end, tokens[left + 1]!.start + 1))
  let start = at
  while (start > 0 && at - start < MAX_STATEMENT_TOKENS && !isBreak(start - 1)) {
    start -= 1
  }
  let end = at
  while (end < tokens.length - 1 && end - at < MAX_STATEMENT_TOKENS && !isBreak(end)) {
    end += 1
  }
  return { start, length: end - start + 1 }
}

/**
 * Looks for a statement that has a word of the claim which the accepted passage lacks, fits the claim at least
 * as well, and states other facts. Then the claim is about that statement, and wrong.
 */
export function findContradictingStatement(
  index: SourceAlignmentIndex,
  claimTokens: readonly GroundingToken[],
  gate: FactGate,
  accepted: { charStart: number; charEnd: number }
): PelagoNumberDifference | null {
  const { tokens, positionsByNorm } = index
  const isAccepted = (token: GroundingToken): boolean =>
    token.start < accepted.charEnd && token.end > accepted.charStart
  const first = firstTokenAtOrAfterChar(tokens, accepted.charStart)
  let length = 0
  const inAccepted = new Set<string>()
  while (first + length < tokens.length && isAccepted(tokens[first + length]!)) {
    inAccepted.add(tokens[first + length]!.norm)
    length += 1
  }
  const fit = computeWindowLcsLength(
    { tokens, start: first, length, anyNumber: false },
    claimTokens
  )
  const checked = new Set<number>()
  for (const token of claimTokens) {
    if (inAccepted.has(token.norm) || isCoveredByReferences(token, gate.claimRefs ?? [])) {
      continue
    }
    for (const position of (positionsByNorm.get(token.norm) ?? []).slice(0, MAX_CHECKED_STATEMENTS)) {
      const statement = statementAround(index, position)
      if (checked.has(statement.start) || isAccepted(tokens[position]!)) {
        continue
      }
      if (checked.size >= MAX_CHECKED_STATEMENTS) {
        return null
      }
      checked.add(statement.start)
      const own: FactGate = { ...gate, difference: null, differenceRatio: 0 }
      const bounds = computeWindowLcsBounds({ tokens, ...statement, anyNumber: false }, claimTokens)
      const agrees = bounds.some(
        ({ lcsLen, firstMatched, lastMatched }) =>
          lcsLen < fit ||
          passesFactGate(own, index, tokens[firstMatched]!.start, tokens[lastMatched]!.end, {
            ratio: lcsLen / claimTokens.length,
            isQuote: false
          })
      )
      if (!agrees && own.difference) {
        return own.difference
      }
    }
  }
  return null
}
