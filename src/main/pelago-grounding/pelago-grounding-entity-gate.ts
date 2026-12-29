// Entity & object consistency gate: rejects fuzzy matches that substitute a different person name, store, or object.
import type { PelagoNumberDifference } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PolarityTerm } from './pelago-grounding-polarity'
import type { GroundingQuantity } from './pelago-grounding-number-readers'
import { isCoveredByReferences, type ReferenceSpan } from './pelago-grounding-references'
import type { GroundingToken } from './pelago-grounding-tokenizer'

export type MatchedTokenPair = readonly [claimIdx: number, sourceIdx: number]

const CLAUSE_BREAK_RE = /[\u3002\uff01\uff1f\uff1b\uff0c\uff1a!?;,:\n]|\.(?=\s|$)/
const MAX_CLAUSE_SCAN_TOKENS = 24
const NEGATIVE_PREFIX_RE = /^(?:un|dis|in|im|il|ir|non-?)([a-z]{4,})$/i

const EN_FUNCTION_WORDS = new Set(
  [
    'a', 'an', 'the', 'in', 'on', 'at', 'of', 'to', 'for', 'by', 'with', 'from', 'as', 'into',
    'during', 'about', 'around', 'through', 'via', 'per', 'is', 'are', 'was', 'were', 'be',
    'been', 'being', 'has', 'have', 'had', 'do', 'does', 'did', 'will', 'would', 'shall',
    'should', 'may', 'might', 'can', 'could', 'must', 'that', 'this', 'these', 'those', 'and',
    'or', 'but', 'also', 'still', 'just', 'only', 'very', 'quite', 'rather', 'more', 'further',
    'additional', 'extra', 'other', 'another', 'there', 'here', 'then', 'than', 'so', 'such',
    'both', 'each', 'every', 'any', 'some', 'total', 'overall', 'average', 'approx',
    'approximately', 'roughly', 'nearly', 'mr', 'mrs', 'ms', 'miss', 'dr', 'prof',
    'mr.', 'mrs.', 'ms.', 'dr.', 'prof.'
  ]
)

const ZH_FUNCTION_CHARS = new Set([
  '\u7684', '\u5730', '\u5f97', '\u4e86', '\u7740', '\u8457', '\u8fc7', '\u904e', '\u5728',
  '\u4e8e', '\u65bc', '\u5e76', '\u4e26', '\u4e14', '\u4f46', '\u800c', '\u53ca', '\u4e0e',
  '\u8207', '\u548c', '\u6216', '\u4e5f', '\u8fd8', '\u9084', '\u4ecd', '\u7136', '\u5df2',
  '\u7ecf', '\u7d93', '\u5c06', '\u5c07', '\u4f1a', '\u6703', '\u53ef', '\u80fd', '\u8981',
  '\u9700', '\u88ab', '\u628a', '\u4e3a', '\u70ba', '\u662f', '\u6709', '\u5171', '\u603b',
  '\u7e3d', '\u8ba1', '\u8a08', '\u7ea6', '\u7d04', '\u8fbe', '\u9054', '\u5230', '\u81f3',
  '\u8f83', '\u8f03', '\u6bd4', '\u5411', '\u5bf9', '\u5c0d', '\u4ece', '\u5f9e', '\u6309',
  '\u636e', '\u64da', '\u56e0', '\u7531', '\u73b0', '\u73fe', '\u5f88', '\u66f4', '\u6700',
  '\u90fd', '\u5747', '\u5404', '\u6240', '\u5176', '\u6b64', '\u8be5', '\u8a72', '\u672c',
  '\u8fd9', '\u9019', '\u90a3', '\u4e4b', '\u4ee5', '\u6b63', '\u5c31'
])

/** Everyday paraphrase synonyms that carry the same meaning and must not be flagged as different objects. */
const SYNONYM_PAIRS: readonly (readonly [string, string])[] = [
  ['\u4e0d\u65ad', '\u6301\u7eed'],
  ['\u4e0d\u65b7', '\u6301\u7e8c'],
  ['\u533a\u522b', '\u5dee\u5f02'],
  ['\u5340\u5225', '\u5dee\u7570'],
  ['\u961f\u4f0d', '\u4eba\u5458'],
  ['\u968a\u4f0d', '\u4eba\u54e1'],
  ['\u56e2\u961f', '\u961f\u4f0d'],
  ['\u4eba\u5458', '\u5458\u5de5']
]

function isCoveredByPolarity(
  token: Pick<GroundingToken, 'start' | 'end'>,
  terms: readonly PolarityTerm[]
): boolean {
  return terms.some((term) => token.start < term.end && token.end > term.start)
}

function isCoveredByQuantity(
  token: Pick<GroundingToken, 'start' | 'end'>,
  quantities: readonly GroundingQuantity[]
): boolean {
  return quantities.some((q) => {
    const start = q.unit ? Math.min(q.start, q.unit.start) : q.start
    const end = q.unit ? Math.max(q.end, q.unit.end) : q.end
    return token.start < end && token.end > start
  })
}

function isFunctionToken(token: GroundingToken): boolean {
  if (token.isSymbol || token.norm.startsWith('#') || token.norm.startsWith('@') || token.norm.startsWith('!')) {
    return true
  }
  return EN_FUNCTION_WORDS.has(token.norm) || ZH_FUNCTION_CHARS.has(token.norm)
}

function isSameEnglishLemma(a: string, b: string): boolean {
  if (a === b) {
    return true
  }
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.length < 3 || !/^[a-z]+$/.test(short) || !/^[a-z]+$/.test(long)) {
    return false
  }
  return (
    long === `${short}s` ||
    long === `${short}es` ||
    long === `${short}d` ||
    long === `${short}ed` ||
    long === `${short}ing` ||
    (short.endsWith('y') && (long === `${short.slice(0, -1)}ies` || long === `${short.slice(0, -1)}ied`)) ||
    (short.endsWith('e') && long === `${short.slice(0, -1)}ing`)
  )
}

function isPrefixedNegationPair(claimNorm: string, sourceNorms: readonly string[]): boolean {
  const match = NEGATIVE_PREFIX_RE.exec(claimNorm)
  if (match && sourceNorms.includes(match[1]!.toLowerCase())) {
    return true
  }
  return sourceNorms.some((src) => {
    const srcMatch = NEGATIVE_PREFIX_RE.exec(src)
    return Boolean(srcMatch && srcMatch[1]!.toLowerCase() === claimNorm)
  })
}

function areSynonyms(claimText: string, sourceText: string): boolean {
  return SYNONYM_PAIRS.some(
    ([a, b]) => (claimText === a && sourceText === b) || (claimText === b && sourceText === a)
  )
}

function sliceGapRaw(text: string, tokens: readonly GroundingToken[]): string {
  const first = tokens[0]!
  const last = tokens.at(-1)!
  return text.slice(first.start, last.end).trim()
}

function findClauseBounds(
  sourceText: string,
  tokens: readonly GroundingToken[],
  firstMatched: number,
  lastMatched: number
): { start: number; end: number } {
  const hasBreakBetween = (leftIdx: number): boolean =>
    CLAUSE_BREAK_RE.test(sourceText.slice(tokens[leftIdx]!.end, tokens[leftIdx + 1]!.start))
  let start = firstMatched
  while (start > 0 && firstMatched - start < MAX_CLAUSE_SCAN_TOKENS && !hasBreakBetween(start - 1)) {
    start -= 1
  }
  let end = lastMatched
  while (
    end < tokens.length - 1 &&
    end - lastMatched < MAX_CLAUSE_SCAN_TOKENS &&
    !hasBreakBetween(end)
  ) {
    end += 1
  }
  return { start, end }
}

function filterGapTokens(
  tokens: readonly GroundingToken[],
  from: number,
  to: number,
  polarity: readonly PolarityTerm[],
  extraSkip: (token: GroundingToken) => boolean
): GroundingToken[] {
  const kept: GroundingToken[] = []
  for (let i = from; i < to; i += 1) {
    const token = tokens[i]!
    if (isFunctionToken(token) || isCoveredByPolarity(token, polarity) || extraSkip(token)) {
      continue
    }
    kept.push(token)
  }
  return kept
}

/**
 * Checks every aligned leading, interior, and trailing gap within the matched source clause.
 * When both sides carry distinct substantive words (person name, store, object), refuses the match.
 */
export function findEntityDifference(args: {
  claimText: string
  claimTokens: readonly GroundingToken[]
  claimQuantities: readonly GroundingQuantity[]
  claimPolarity: readonly PolarityTerm[]
  claimRefs: readonly ReferenceSpan[]
  sourceText: string
  sourceTokens: readonly GroundingToken[]
  sourceQuantities: readonly GroundingQuantity[]
  sourcePolarity: readonly PolarityTerm[]
  matchedPairs: readonly MatchedTokenPair[]
}): PelagoNumberDifference | null {
  const {
    claimText,
    claimTokens,
    claimQuantities,
    claimPolarity,
    claimRefs,
    sourceText,
    sourceTokens,
    sourceQuantities,
    sourcePolarity,
    matchedPairs
  } = args
  if (matchedPairs.length === 0) {
    return null
  }
  const firstPair = matchedPairs[0]!
  const lastPair = matchedPairs.at(-1)!
  const clause = findClauseBounds(sourceText, sourceTokens, firstPair[1], lastPair[1])
  const clauseSourceNorms = new Set<string>()
  for (let i = clause.start; i <= clause.end; i += 1) {
    clauseSourceNorms.add(sourceTokens[i]!.norm)
  }

  const gaps: [number, number, number, number][] = [
    [0, firstPair[0], clause.start, firstPair[1]]
  ]
  for (let i = 0; i < matchedPairs.length - 1; i += 1) {
    gaps.push([
      matchedPairs[i]![0] + 1,
      matchedPairs[i + 1]![0],
      matchedPairs[i]![1] + 1,
      matchedPairs[i + 1]![1]
    ])
  }
  gaps.push([lastPair[0] + 1, claimTokens.length, lastPair[1] + 1, clause.end + 1])

  for (const [cFrom, cTo, sFrom, sTo] of gaps) {
    if (cFrom >= cTo || sFrom >= sTo) {
      continue
    }
    const claimSub = filterGapTokens(
      claimTokens,
      cFrom,
      cTo,
      claimPolarity,
      (tok) =>
        isCoveredByReferences(tok, claimRefs) ||
        isCoveredByQuantity(tok, claimQuantities) ||
        clauseSourceNorms.has(tok.norm)
    )
    if (claimSub.length === 0) {
      continue
    }
    const sourceSub = filterGapTokens(
      sourceTokens,
      sFrom,
      sTo,
      sourcePolarity,
      (tok) => isCoveredByQuantity(tok, sourceQuantities)
    )
    if (sourceSub.length === 0) {
      continue
    }
    const sourceNorms = sourceSub.map((t) => t.norm)
    const remainingClaim = claimSub.filter(
      (tok) =>
        !sourceNorms.some((sn) => isSameEnglishLemma(tok.norm, sn)) &&
        !isPrefixedNegationPair(tok.norm, sourceNorms)
    )
    if (remainingClaim.length === 0) {
      continue
    }
    const claimPhrase = sliceGapRaw(claimText, remainingClaim)
    const sourcePhrase = sliceGapRaw(sourceText, sourceSub)
    if (claimPhrase === sourcePhrase || areSynonyms(claimPhrase, sourcePhrase)) {
      continue
    }
    return { kind: 'wording', claimNumber: claimPhrase, sourceNumber: sourcePhrase }
  }
  return null
}
