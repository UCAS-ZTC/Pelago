// Pure multi-line API key batch parser and validator for Pelago Model Fabric key pools.
import {
  MODEL_FABRIC_MAX_KEY_LENGTH,
  MODEL_FABRIC_MAX_KEYS_PER_PROVIDER,
  validateRawApiKey
} from './model-fabric-schemas'
import { scrubUrlSecrets } from './model-fabric-url-normalization'

/** Redacts URL credentials and any submitted plaintext secrets from user-facing error text. */
export function scrubSubmittedSecrets(text: string, secrets: readonly string[]): string {
  let clean = scrubUrlSecrets(text)
  for (const raw of secrets) {
    const trimmed = raw.trim()
    if (trimmed.length >= 4 && clean.includes(trimmed)) {
      clean = clean.split(trimmed).join('[redacted]')
    }
  }
  return clean
}

/** Bounded raw character limit for batch paste input (~136 KB) to prevent renderer freeze/OOM. */
export const MAX_BATCH_API_KEYS_INPUT_CHARS =
  (MODEL_FABRIC_MAX_KEYS_PER_PROVIDER + 1) * (MODEL_FABRIC_MAX_KEY_LENGTH + 2)

export type BatchApiKeysParseResult = {
  keys: string[]
  duplicateCount: number
  overLimit: boolean
  tooLarge: boolean
  maxKeys: number
  invalidLine: { line: number; error: string } | null
}

/**
 * Classifies clipboard paste content for a key field:
 * - Single non-empty line (even with trailing newline) stays in masked single-key mode (trimmed).
 * - Multiple non-empty lines switch into batch mode (capped to `MAX_BATCH_API_KEYS_INPUT_CHARS`).
 */
export function classifyPastedKeyText(
  pasted: string
):
  | { mode: 'single'; text: string; truncated: boolean }
  | { mode: 'batch'; text: string; truncated: boolean } {
  const truncated = pasted.length > MAX_BATCH_API_KEYS_INPUT_CHARS
  const bounded = truncated ? pasted.slice(0, MAX_BATCH_API_KEYS_INPUT_CHARS) : pasted
  const nonEmpty: string[] = []
  let start = 0
  while (start <= bounded.length) {
    const nl = bounded.indexOf('\n', start)
    const end = nl === -1 ? bounded.length : nl
    const trimmed = bounded.slice(start, end).trim()
    if (trimmed.length > 0) {
      nonEmpty.push(trimmed)
      if (nonEmpty.length > 1) {
        return { mode: 'batch', text: bounded, truncated }
      }
    }
    if (nl === -1) {
      break
    }
    start = nl + 1
  }
  return { mode: 'single', text: nonEmpty[0] ?? '', truncated }
}

/**
 * Parses one or more newline-separated API keys, trimming whitespace, deduplicating exact matches,
 * validating each non-empty line via `validateRawApiKey`, and enforcing both raw input and key-count caps.
 */
export function parseBatchApiKeys(
  rawText: string,
  maxKeys = MODEL_FABRIC_MAX_KEYS_PER_PROVIDER
): BatchApiKeysParseResult {
  const safeMax = Math.max(0, Math.floor(maxKeys))
  if (!rawText) {
    return {
      keys: [],
      duplicateCount: 0,
      overLimit: false,
      tooLarge: false,
      maxKeys: safeMax,
      invalidLine: null
    }
  }
  if (rawText.length > MAX_BATCH_API_KEYS_INPUT_CHARS) {
    return {
      keys: [],
      duplicateCount: 0,
      overLimit: true,
      tooLarge: true,
      maxKeys: safeMax,
      invalidLine: null
    }
  }

  const seen = new Set<string>()
  const keys: string[] = []
  let duplicateCount = 0
  let overLimit = false
  let invalidLine: { line: number; error: string } | null = null
  let lineNum = 0
  let start = 0

  while (start <= rawText.length) {
    lineNum += 1
    const nl = rawText.indexOf('\n', start)
    const end = nl === -1 ? rawText.length : nl
    const rawLine =
      end > start && rawText.charCodeAt(end - 1) === 13
        ? rawText.slice(start, end - 1)
        : rawText.slice(start, end)
    const trimmed = rawLine.trim()
    if (trimmed.length > 0) {
      const err = validateRawApiKey(trimmed)
      if (err) {
        invalidLine = { line: lineNum, error: err }
        break
      }
      if (seen.has(trimmed)) {
        duplicateCount += 1
      } else {
        seen.add(trimmed)
        if (keys.length >= safeMax) {
          overLimit = true
          break
        }
        keys.push(trimmed)
      }
    }
    if (nl === -1) {
      break
    }
    start = nl + 1
  }

  return {
    keys,
    duplicateCount,
    overLimit,
    tooLarge: false,
    maxKeys: safeMax,
    invalidLine
  }
}
