// Deterministic output similarity / semantic consistency scorer for Model-Swap Eval (0-LLM-cost).
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  evaluatePolarityConsistency,
  type PolarityPenaltyResult
} from './pelago-pipeline-eval-polarity'

const NEUTRAL_POLARITY: PolarityPenaltyResult = { reversed: false, multiplier: 1, maxCap: 1 }

const META_ONLY_KEYS = new Set(['summary', 'text', 'artifactId', 'dryRun', 'simulated'])
const CJK_CHAR_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/
const TOKEN_SPLIT_RE = /[a-z0-9]+(?:[._-][a-z0-9]+)*|[\u3400-\u9FFF\uF900-\uFAFF]+/g

function tokenizeText(raw: string): string[] {
  const lower = raw.toLowerCase().trim()
  if (!lower) {
    return []
  }
  const tokens: string[] = []
  const matches = lower.match(TOKEN_SPLIT_RE) ?? []
  for (const part of matches) {
    if (CJK_CHAR_RE.test(part)) {
      if (part.length === 1) {
        tokens.push(part)
      } else {
        for (let i = 0; i < part.length - 1; i += 1) {
          tokens.push(part.slice(i, i + 2))
        }
      }
    } else if (part.length >= 2 || /\d/.test(part)) {
      tokens.push(part)
    }
  }
  return tokens
}

function tokenOverlapScore(
  aText: string,
  bText: string
): { score: number; rawLexical: number; polarity: PolarityPenaltyResult } {
  const aTrim = aText.trim()
  const bTrim = bText.trim()
  if (!aTrim && !bTrim) {
    return { score: 1, rawLexical: 1, polarity: NEUTRAL_POLARITY }
  }
  if (!aTrim || !bTrim) {
    return { score: 0, rawLexical: 0, polarity: NEUTRAL_POLARITY }
  }
  const aTokens = tokenizeText(aTrim)
  const bTokens = tokenizeText(bTrim)
  if (aTokens.length === 0 && bTokens.length === 0) {
    const rawLexical = aTrim.toLowerCase() === bTrim.toLowerCase() ? 1 : 0
    return { score: rawLexical, rawLexical, polarity: NEUTRAL_POLARITY }
  }
  if (aTokens.length === 0 || bTokens.length === 0) {
    return { score: 0, rawLexical: 0, polarity: evaluatePolarityConsistency(aTrim, bTrim, 0) }
  }
  const aCounts = new Map<string, number>()
  for (const tok of aTokens) {
    aCounts.set(tok, (aCounts.get(tok) ?? 0) + 1)
  }
  let multisetOverlap = 0
  const bCounts = new Map<string, number>()
  for (const tok of bTokens) {
    bCounts.set(tok, (bCounts.get(tok) ?? 0) + 1)
  }
  for (const [tok, countA] of aCounts) {
    const countB = bCounts.get(tok) ?? 0
    if (countB > 0) {
      multisetOverlap += Math.min(countA, countB)
    }
  }
  const f1 = (2 * multisetOverlap) / (aTokens.length + bTokens.length)
  let setIntersect = 0
  for (const tok of aCounts.keys()) {
    if (bCounts.has(tok)) {
      setIntersect += 1
    }
  }
  const setUnion = aCounts.size + bCounts.size - setIntersect
  const jaccard = setUnion > 0 ? setIntersect / setUnion : 0
  const rawLexical = 0.6 * f1 + 0.4 * jaccard
  const polarity = evaluatePolarityConsistency(aTrim, bTrim, rawLexical)
  const score = polarity.reversed
    ? Math.min(polarity.maxCap, rawLexical * polarity.multiplier)
    : rawLexical
  return { score, rawLexical, polarity }
}

function extractPrimaryText(output: Record<string, unknown> | null): string {
  if (!output) {
    return ''
  }
  if (typeof output.summary === 'string' && output.summary.trim()) {
    return output.summary
  }
  if (typeof output.text === 'string' && output.text.trim()) {
    return output.text
  }
  try {
    return JSON.stringify(output)
  } catch {
    return ''
  }
}

function compareStructuredValue(a: unknown, b: unknown): number {
  if (a === b) {
    return 1
  }
  if (a === null || b === null || a === undefined || b === undefined) {
    return 0
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') {
    return String(a).toLowerCase() === String(b).toLowerCase() ? 1 : 0
  }
  if (typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)) {
    if ((a > 0 && b < 0) || (a < 0 && b > 0)) {
      return 0
    }
    const scale = Math.max(Math.abs(a), Math.abs(b), 1e-9)
    const diff = Math.abs(a - b) / scale
    return diff <= 0.05 ? 1 : Math.max(0, 1 - diff)
  }
  if (typeof a === 'string' && typeof b === 'string') {
    if (a.trim().toLowerCase() === b.trim().toLowerCase()) {
      return 1
    }
    return tokenOverlapScore(a, b).score
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length === 0 && b.length === 0) {
      return 1
    }
    if (a.length === 0 || b.length === 0) {
      return 0
    }
    return tokenOverlapScore(JSON.stringify(a), JSON.stringify(b)).score
  }
  if (typeof a === 'object' && typeof b === 'object') {
    return tokenOverlapScore(JSON.stringify(a), JSON.stringify(b)).score
  }
  return 0
}

function compareStructuredJson(
  baseOut: Record<string, unknown>,
  candOut: Record<string, unknown>
): number | null {
  const baseKeys = Object.keys(baseOut).filter((k) => !META_ONLY_KEYS.has(k))
  const candKeys = Object.keys(candOut).filter((k) => !META_ONLY_KEYS.has(k))
  if (baseKeys.length === 0 && candKeys.length === 0) {
    return null
  }
  if (baseKeys.length === 0 || candKeys.length === 0) {
    return 0
  }
  const candKeySet = new Set(candKeys)
  let matchedKeys = 0
  let valueScoreSum = 0
  for (const key of baseKeys) {
    if (candKeySet.has(key)) {
      matchedKeys += 1
      valueScoreSum += compareStructuredValue(baseOut[key], candOut[key])
    }
  }
  const keyF1 = (2 * matchedKeys) / (baseKeys.length + candKeys.length)
  const avgValScore = baseKeys.length > 0 ? valueScoreSum / baseKeys.length : 0
  return 0.45 * keyF1 + 0.55 * avgValScore
}

export function compareSingleOutputRecord(
  baseOut: Record<string, unknown> | null,
  candOut: Record<string, unknown> | null
): number {
  const baseText = extractPrimaryText(baseOut)
  const candText = extractPrimaryText(candOut)
  if (!baseText.trim() && !candText.trim()) {
    return 1
  }
  if (!candText.trim()) {
    return 0
  }
  const { score: textScore, polarity } = tokenOverlapScore(baseText, candText)
  const structScore =
    baseOut && candOut ? compareStructuredJson(baseOut, candOut) : null
  if (structScore === null) {
    return Number(textScore.toFixed(4))
  }
  const combined = 0.5 * textScore + 0.5 * structScore
  const finalScore = polarity.reversed
    ? Math.min(polarity.maxCap, combined * polarity.multiplier)
    : combined
  return Number(finalScore.toFixed(4))
}

function collectLastAgentOutputs(
  steps: readonly PelagoPipelineStepExecution[]
): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>()
  for (const step of steps) {
    if (step.nodeKind !== 'agent_step' || step.status !== 'completed' || !step.output) {
      continue
    }
    out.set(step.nodeId, step.output)
  }
  return out
}

/** Computes output consistency in [0, 1] across paired agent steps (or final run outputs). */
export function computeEvalOutputSimilarity(
  baseRun: PelagoPipelineRun,
  baseSteps: readonly PelagoPipelineStepExecution[],
  candRun: PelagoPipelineRun,
  candSteps: readonly PelagoPipelineStepExecution[]
): number | null {
  const baseByNode = collectLastAgentOutputs(baseSteps)
  const candByNode = collectLastAgentOutputs(candSteps)
  if (baseByNode.size > 0) {
    const scores: number[] = []
    for (const [nodeId, baseOut] of baseByNode) {
      const candOut = candByNode.get(nodeId) ?? null
      scores.push(compareSingleOutputRecord(baseOut, candOut))
    }
    return Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(4))
  }
  if (baseRun.output || candRun.output) {
    return compareSingleOutputRecord(baseRun.output, candRun.output)
  }
  return null
}
