// Parses structured extraction claims from raw LLM responses (fenced JSON, object envelope, or bare array).
import {
  PELAGO_ARTIFACT_MAX_SPANS,
  type PelagoClaimInput,
  type PelagoSpanAttributeValue
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const FORBIDDEN_ATTR_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function coerceAttributes(raw: unknown): Record<string, PelagoSpanAttributeValue> | undefined {
  if (!isPlainRecord(raw)) {
    return undefined
  }
  const out: Record<string, PelagoSpanAttributeValue> = {}
  let count = 0
  for (const [k, v] of Object.entries(raw)) {
    const key = k.trim().slice(0, 64)
    if (!key || FORBIDDEN_ATTR_KEYS.has(key)) {
      continue
    }
    let coerced: PelagoSpanAttributeValue | undefined
    if (typeof v === 'string') {
      coerced = v.slice(0, 1_000)
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      coerced = v
    } else if (typeof v === 'boolean' || v === null) {
      coerced = v
    }
    if (coerced !== undefined) {
      Object.defineProperty(out, key, {
        value: coerced,
        enumerable: true,
        writable: true,
        configurable: true
      })
      count += 1
    }
    if (count >= 20) {
      break
    }
  }
  return count > 0 ? out : undefined
}

function normalizeClaimObject(raw: unknown): PelagoClaimInput | null {
  if (!isPlainRecord(raw)) {
    return null
  }
  const rawClass =
    typeof raw.extractionClass === 'string'
      ? raw.extractionClass
      : typeof raw.extraction_class === 'string'
        ? raw.extraction_class
        : typeof raw.class === 'string'
          ? raw.class
          : typeof raw.type === 'string'
            ? raw.type
            : 'claim'
  const rawText =
    typeof raw.extractionText === 'string'
      ? raw.extractionText
      : typeof raw.extraction_text === 'string'
        ? raw.extraction_text
        : typeof raw.text === 'string'
          ? raw.text
          : typeof raw.quote === 'string'
            ? raw.quote
            : ''
  const extractionClass = rawClass.trim().slice(0, 64)
  const extractionText = rawText.trim().slice(0, 4_000)
  if (!extractionClass || !extractionText) {
    return null
  }
  const attributes = coerceAttributes(raw.attributes)
  return {
    extractionClass,
    extractionText,
    ...(attributes ? { attributes } : {})
  }
}

function tryParseJsonFragment(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/** Extracts the first balanced `{...}` or `[...]` block respecting string quotes and escapes. */
function extractBalancedJson(raw: string, openCh: '{' | '[', closeCh: '}' | ']'): string | null {
  const start = raw.indexOf(openCh)
  if (start === -1) {
    return null
  }
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === openCh) {
      depth += 1
    } else if (ch === closeCh) {
      depth -= 1
      if (depth === 0) {
        return raw.slice(start, i + 1)
      }
    }
  }
  return null
}

/** Parses LLM extraction output supporting fenced JSON, `{ extractions: [...] }`, or a bare array. */
export function parseRawExtractionClaims(rawModelText: string): {
  claims: PelagoClaimInput[]
  schemaValid: boolean
} {
  const trimmed = rawModelText.trim()
  if (!trimmed) {
    return { claims: [], schemaValid: false }
  }

  const candidates: string[] = []
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi
  let match: RegExpExecArray | null
  while ((match = fenceRegex.exec(trimmed)) !== null) {
    if (match[1]?.trim()) {
      candidates.push(match[1].trim())
    }
  }
  candidates.push(trimmed)

  const balancedObj = extractBalancedJson(trimmed, '{', '}')
  if (balancedObj) {
    candidates.push(balancedObj)
  }
  const balancedArr = extractBalancedJson(trimmed, '[', ']')
  if (balancedArr) {
    candidates.push(balancedArr)
  }

  for (const candidate of candidates) {
    const parsed = tryParseJsonFragment(candidate)
    if (!parsed) {
      continue
    }
    const items = Array.isArray(parsed)
      ? parsed
      : isPlainRecord(parsed) && Array.isArray(parsed.extractions)
        ? parsed.extractions
        : isPlainRecord(parsed) && Array.isArray(parsed.claims)
          ? parsed.claims
          : null
    if (!items) {
      continue
    }
    const claims: PelagoClaimInput[] = []
    for (const item of items) {
      const claim = normalizeClaimObject(item)
      if (claim) {
        claims.push(claim)
      }
      if (claims.length >= PELAGO_ARTIFACT_MAX_SPANS) {
        break
      }
    }
    // Non-empty array where every element failed claim schema validation is schema-invalid.
    if (items.length > 0 && claims.length === 0) {
      return { claims: [], schemaValid: false }
    }
    return { claims, schemaValid: true }
  }

  return { claims: [], schemaValid: false }
}
