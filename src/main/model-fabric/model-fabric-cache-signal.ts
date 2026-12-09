// Sidecar prompt-cache TTL signal & privacy-safe SHA-256 prefix fingerprinting (zero prompt text).
import { createHash } from 'node:crypto'
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import { isJsonRecord, isNonNegativeInt, type ModelFabricIrUsage } from './model-fabric-ir-types'

export const CACHE_WORTH_MIN_TOKENS = 1024
export const CACHE_TTL_5M_MS = 5 * 60 * 1_000
export const CACHE_TTL_1H_MS = 60 * 60 * 1_000
const MAX_HASH_SAMPLE_CHARS = 32_768

/** Sidecar signal preserving Anthropic 5m vs 1h cache creation tiers without widening `ModelFabricIrUsage`. */
export type ModelFabricCacheSignal = {
  ephemeral5mTokens: number
  ephemeral1hTokens: number
}

export function emptyCacheSignal(): ModelFabricCacheSignal {
  return { ephemeral5mTokens: 0, ephemeral1hTokens: 0 }
}

/** Extracts Anthropic `cache_creation.ephemeral_{5m,1h}_input_tokens` from a raw usage object. */
export function extractAnthropicCacheSignal(rawUsage: unknown): ModelFabricCacheSignal | null {
  if (!isJsonRecord(rawUsage)) {
    return null
  }
  const total = isNonNegativeInt(rawUsage.cache_creation_input_tokens)
    ? Math.round(rawUsage.cache_creation_input_tokens)
    : 0
  const nested = isJsonRecord(rawUsage.cache_creation) ? rawUsage.cache_creation : null
  const e5 =
    nested && isNonNegativeInt(nested.ephemeral_5m_input_tokens)
      ? Math.round(nested.ephemeral_5m_input_tokens)
      : 0
  const e1 =
    nested && isNonNegativeInt(nested.ephemeral_1h_input_tokens)
      ? Math.round(nested.ephemeral_1h_input_tokens)
      : 0
  if (total === 0 && e5 === 0 && e1 === 0) {
    return null
  }
  if (e5 > 0 || e1 > 0) {
    const remainder = Math.max(0, total - e5 - e1)
    return { ephemeral5mTokens: e5 + remainder, ephemeral1hTokens: e1 }
  }
  return { ephemeral5mTokens: total, ephemeral1hTokens: 0 }
}

export function mergeCacheSignalMax(
  target: ModelFabricCacheSignal,
  sample: ModelFabricCacheSignal | null
): void {
  if (!sample) {
    return
  }
  target.ephemeral5mTokens = Math.max(target.ephemeral5mTokens, sample.ephemeral5mTokens)
  target.ephemeral1hTokens = Math.max(target.ephemeral1hTokens, sample.ephemeral1hTokens)
}

function isOfficialDeepSeekApi(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname.toLowerCase() === 'api.deepseek.com'
  } catch {
    return false
  }
}

/** Resolves measured/expected cache TTL in ms, or `null` when the request is too small/uncached to pin. */
export function resolveMeasuredCacheTtlMs(params: {
  protocol: ModelFabricProtocol
  baseUrl: string
  usage?: ModelFabricIrUsage | null
  cacheSignal?: ModelFabricCacheSignal | null
  approxInputTokens: number
}): number | null {
  const { protocol, baseUrl, usage, cacheSignal, approxInputTokens } = params
  const cacheRead = usage?.cacheReadTokens ?? 0
  const cacheCreate = usage?.cacheCreationTokens ?? 0
  const has1hAnthropic =
    protocol === 'anthropic-messages' && (cacheSignal?.ephemeral1hTokens ?? 0) > 0
  if (has1hAnthropic) {
    return CACHE_TTL_1H_MS
  }
  if (
    isOfficialDeepSeekApi(baseUrl) &&
    (cacheRead > 0 || cacheCreate > 0 || approxInputTokens >= CACHE_WORTH_MIN_TOKENS)
  ) {
    return CACHE_TTL_1H_MS
  }
  if (cacheRead > 0 || cacheCreate > 0) {
    return CACHE_TTL_5M_MS
  }
  // Implicit first-turn prefix stickiness for providers with automatic prompt caching.
  if (
    (protocol === 'openai-chat' || protocol === 'openai-responses' || protocol === 'gemini') &&
    approxInputTokens >= CACHE_WORTH_MIN_TOKENS
  ) {
    return CACHE_TTL_5M_MS
  }
  return null
}

/** Computes a rough input token estimate from request payload size (safe lower-cost pacing heuristic). */
export function estimateApproxInputTokens(bodyByteLength: number): number {
  return bodyByteLength > 0 ? Math.max(1, Math.ceil(bodyByteLength / 4)) : 0
}

/** Computes a 24-hex SHA-256 fingerprint over stable prompt prefix (system, tools, first turn). Zero text kept. */
export function computePromptPrefixHash(
  parsedBody: Record<string, unknown> | null,
  protocol: ModelFabricProtocol
): string | null {
  if (!parsedBody) {
    return null
  }
  const basis: unknown[] = [protocol]
  if (parsedBody.system !== undefined) {
    basis.push(parsedBody.system)
  }
  if (parsedBody.instructions !== undefined) {
    basis.push(parsedBody.instructions)
  }
  if (parsedBody.systemInstruction !== undefined) {
    basis.push(parsedBody.systemInstruction)
  }
  if (parsedBody.tools !== undefined) {
    basis.push(parsedBody.tools)
  }
  const turns = Array.isArray(parsedBody.messages)
    ? parsedBody.messages
    : Array.isArray(parsedBody.input)
      ? parsedBody.input
      : Array.isArray(parsedBody.contents)
        ? parsedBody.contents
        : []
  if (turns.length > 0) {
    basis.push(turns[0])
  }
  if (basis.length <= 1) {
    return null
  }
  let serialized: string
  try {
    serialized = JSON.stringify(basis)
  } catch {
    return null
  }
  if (!serialized || serialized.length < 4) {
    return null
  }
  const bounded =
    serialized.length > MAX_HASH_SAMPLE_CHARS
      ? serialized.slice(0, MAX_HASH_SAMPLE_CHARS)
      : serialized
  return createHash('sha256').update(bounded, 'utf8').digest('hex').slice(0, 24)
}
