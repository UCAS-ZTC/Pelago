// Deterministic O(n) safe JSON repair for small/local model tool-call arguments (R3-4).
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'

const MAX_REPAIR_INPUT_CHARS = 256 * 1024

export type ParsedDirectToolArgs =
  | { ok: true; value: Record<string, unknown>; repaired?: boolean }
  | { ok: false; error: string }

function validatePlainObject(parsed: unknown): ParsedDirectToolArgs | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }
  if (hasForbiddenJsonKey(parsed)) {
    return { ok: false, error: 'Tool arguments contain forbidden prototype keys.' }
  }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(parsed)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
      continue
    }
    Object.defineProperty(out, k, {
      value: v,
      enumerable: true,
      writable: true,
      configurable: true
    })
  }
  return { ok: true, value: out }
}

function unwrapMarkdownCodeFence(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('```') || !trimmed.endsWith('```')) {
    return trimmed
  }
  const firstNewline = trimmed.indexOf('\n')
  if (firstNewline === -1) {
    return trimmed
  }
  const closingIdx = trimmed.lastIndexOf('```')
  if (closingIdx <= firstNewline) {
    return trimmed
  }
  return trimmed.slice(firstNewline + 1, closingIdx).trim()
}

/** Escapes literal unescaped control whitespace (`\n`, `\r`, `\t`) inside double-quoted JSON strings. */
function escapeRawControlCharsInJsonStrings(input: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!
    if (!inString) {
      if (ch === '"') {
        inString = true
      }
      out += ch
      continue
    }
    if (escaped) {
      out += ch
      escaped = false
      continue
    }
    if (ch === '\\') {
      out += ch
      escaped = true
      continue
    }
    if (ch === '"') {
      inString = false
      out += ch
      continue
    }
    if (ch === '\n') {
      out += '\\n'
    } else if (ch === '\r') {
      out += '\\r'
    } else if (ch === '\t') {
      out += '\\t'
    } else if (ch === '\b') {
      out += '\\b'
    } else if (ch === '\f') {
      out += '\\f'
    } else if (ch.charCodeAt(0) < 0x20) {
      out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
    } else {
      out += ch
    }
  }
  return out
}

/** Strips trailing commas immediately before `}` or `]` outside quoted strings (linear time). */
function stripTrailingCommasOutsideStrings(input: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!
    if (inString) {
      out += ch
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
      out += ch
      continue
    }
    if (ch === ',') {
      let j = i + 1
      while (j < input.length && /\s/.test(input[j]!)) {
        j += 1
      }
      if (j < input.length && (input[j] === '}' || input[j] === ']')) {
        continue
      }
    }
    out += ch
  }
  return out
}

/** Extracts all balanced top-level `{ ... }` spans (string-aware), returning the last valid object or first span. */
function extractBalancedTopLevelObject(input: string): string | null {
  const candidates: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!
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
      continue
    }
    if (ch === '{') {
      if (depth === 0) {
        start = i
      }
      depth += 1
    } else if (ch === '}' && depth > 0) {
      depth -= 1
      if (depth === 0 && start >= 0) {
        candidates.push(input.slice(start, i + 1))
        start = -1
      }
    }
  }
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const candidate = candidates[i]!
    const cleaned = stripTrailingCommasOutsideStrings(escapeRawControlCharsInJsonStrings(candidate))
    if (tryParseObject(cleaned)) {
      return candidate
    }
  }
  return candidates[0] ?? null
}

function tryParseObject(candidate: string): ParsedDirectToolArgs | null {
  try {
    const parsed: unknown = JSON.parse(candidate)
    if (typeof parsed === 'string') {
      // Handle single-level double-encoded JSON string (common in 7B-14B local models), repairing inner commas/newlines too.
      const inner = stripTrailingCommasOutsideStrings(
        escapeRawControlCharsInJsonStrings(parsed.trim())
      )
      if (inner.startsWith('{') && inner.endsWith('}')) {
        try {
          const decoded: unknown = JSON.parse(inner)
          const checked = validatePlainObject(decoded)
          if (checked) {
            return checked.ok ? { ...checked, repaired: true } : checked
          }
        } catch {
          return null
        }
      }
      return null
    }
    return validatePlainObject(parsed)
  } catch {
    return null
  }
}

/**
 * Parses LLM tool-call JSON arguments with deterministic linear-time repair for common lightweight
 * model formatting glitches (code fences, double-encoded strings, raw newlines/control chars,
 * trailing commas, `"null"` for 0-arg tools, stray wrapper text) while strictly enforcing object-only & prototype guards.
 */
export function parseAndRepairDirectToolArgsJson(raw: string): ParsedDirectToolArgs {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: true, value: {} }
  }
  if (trimmed === 'null' || trimmed === 'undefined') {
    return { ok: true, value: {}, repaired: true }
  }
  let strictError = 'Tool arguments must decode to a JSON object.'
  try {
    const parsed: unknown = JSON.parse(trimmed)
    const checked = validatePlainObject(parsed)
    if (checked) {
      return checked
    }
    if (typeof parsed === 'string' && parsed.length <= MAX_REPAIR_INPUT_CHARS) {
      const inner = parseAndRepairDirectToolArgsJson(parsed)
      if (inner.ok) {
        return { ...inner, repaired: true }
      }
      if (inner.error.includes('forbidden prototype keys')) {
        return inner
      }
    }
    return { ok: false, error: 'Tool arguments must decode to a JSON object.' }
  } catch (err) {
    strictError = err instanceof Error ? err.message : 'Invalid JSON arguments.'
  }

  if (trimmed.length > MAX_REPAIR_INPUT_CHARS) {
    return { ok: false, error: strictError }
  }

  const unfenced = unwrapMarkdownCodeFence(trimmed)
  const sanitized = stripTrailingCommasOutsideStrings(escapeRawControlCharsInJsonStrings(unfenced))
  const candidates = [unfenced, sanitized]
  const extracted = extractBalancedTopLevelObject(sanitized)
  if (extracted && extracted !== sanitized) {
    candidates.push(extracted)
  }
  if (unfenced !== trimmed) {
    const rawExtracted = extractBalancedTopLevelObject(
      stripTrailingCommasOutsideStrings(escapeRawControlCharsInJsonStrings(trimmed))
    )
    if (rawExtracted && !candidates.includes(rawExtracted)) {
      candidates.push(rawExtracted)
    }
  }

  for (const candidate of candidates) {
    const attempt = tryParseObject(candidate)
    if (attempt) {
      return attempt.ok ? { ...attempt, repaired: true } : attempt
    }
  }

  return { ok: false, error: strictError }
}
