// Pure calibration math, NaN/Infinity sanitization, and tokenizer family detection (incl. Ollama tags).
export const MAX_WIRE_RATIO = 3
export const MIN_ESTIMATE_FOR_WIRE_RATIO = 8_000
const OLLAMA_TAG_RE =
  /^(?:latest|local|preview|instruct|chat|base|v\d.*|\d+(?:\.\d+)?[bmk](?:[-_].*)?|(?:fp|bf|int|q)\d.*)$/i

export function safeNonNeg(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

export function safeWireRatio(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1
    ? Math.min(value, MAX_WIRE_RATIO)
    : 1
}

function matchTokenizerFamilySegment(seg: string): string {
  if (!seg) {
    return ''
  }
  for (const fam of ['claude', 'gemini', 'deepseek', 'qwen', 'glm']) {
    if (seg.includes(fam)) {
      return fam
    }
  }
  if (seg.includes('gpt-') || seg.includes('codex') || /^o[134](?:$|[-_.])/.test(seg)) {
    return 'openai'
  }
  return ''
}

/** Coarse tokenizer family so cross-family switches (incl. Ollama `model:tag` IDs) re-anchor safely. */
export function modelTokenizerFamily(model: string | null | undefined): string {
  const raw = (model ?? '').trim().toLowerCase()
  if (!raw) {
    return ''
  }
  const slashIdx = raw.lastIndexOf('/')
  const leaf = slashIdx !== -1 ? raw.slice(slashIdx + 1) : raw
  const parts = leaf.split(':').filter(Boolean)
  while (parts.length > 1 && OLLAMA_TAG_RE.test(parts.at(-1)!)) {
    parts.pop()
  }
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const hit = matchTokenizerFamilySegment(parts[i]!)
    if (hit) {
      return hit
    }
  }
  return matchTokenizerFamilySegment(raw)
}

export function isCrossModelFamily(
  prevModel: string | null | undefined,
  nextModel: string | null | undefined
): boolean {
  const prev = modelTokenizerFamily(prevModel)
  const next = modelTokenizerFamily(nextModel)
  return prev !== '' && next !== '' && prev !== next
}

export function wireToEstimateRatio(measuredTokens: number, estimatedTokens: number): number {
  const measured = safeNonNeg(measuredTokens)
  const estimated = safeNonNeg(estimatedTokens)
  if (!(measured > 0) || !(estimated >= MIN_ESTIMATE_FOR_WIRE_RATIO)) {
    return 1
  }
  const ratio = measured / estimated
  return Number.isFinite(ratio) && ratio > 1 ? Math.min(ratio, MAX_WIRE_RATIO) : 1
}

export function thrashReArmGrowthTokens(contextWindow: number): number {
  if (!Number.isFinite(contextWindow) || contextWindow <= 0) {
    return 0
  }
  return Math.min(50_000, Math.max(1, Math.floor(contextWindow * 0.1)))
}

export function thrashReArmThresholdTokens(contextWindow: number, suspendedAtTokens: number): number {
  const growth = thrashReArmGrowthTokens(contextWindow)
  if (growth <= 0 || !Number.isFinite(suspendedAtTokens) || suspendedAtTokens <= 0) {
    return 0
  }
  const minGrowth = Math.max(1, Math.floor(growth * 0.25))
  const ceiling = Math.floor(contextWindow * 0.95)
  return Math.min(suspendedAtTokens + growth, Math.max(suspendedAtTokens + minGrowth, ceiling))
}
