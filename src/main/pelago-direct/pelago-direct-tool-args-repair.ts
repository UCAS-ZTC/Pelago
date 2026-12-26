// Deterministic O(n) safe JSON repair with Windows backslash protection for small/local models (R3-4 / W1-02).
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'

const MAX_REPAIR_INPUT_CHARS = 256 * 1024
const WIN_DRIVE_PREFIX_RE = /^[A-Za-z]:\\/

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
    Object.defineProperty(out, k, { value: v, enumerable: true, writable: true, configurable: true })
  }
  return { ok: true, value: out }
}

function unwrapMarkdownCodeFence(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('```') || !trimmed.endsWith('```')) {
    return trimmed
  }
  const firstNewline = trimmed.indexOf('\n')
  const closingIdx = trimmed.lastIndexOf('```')
  return firstNewline === -1 || closingIdx <= firstNewline
    ? trimmed
    : trimmed.slice(firstNewline + 1, closingIdx).trim()
}

const isHexChar = (c: string): boolean =>
  (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')

function validJsonEscapeLen(s: string, slashIdx: number): number {
  if (slashIdx + 1 >= s.length) {
    return 0
  }
  const next = s[slashIdx + 1]!
  if ('"\\/bfnrt'.includes(next)) {
    return 1
  }
  if (
    next === 'u' &&
    slashIdx + 5 < s.length &&
    isHexChar(s[slashIdx + 2]!) &&
    isHexChar(s[slashIdx + 3]!) &&
    isHexChar(s[slashIdx + 4]!) &&
    isHexChar(s[slashIdx + 5]!)
  ) {
    return 5
  }
  return 0
}

function escapeControlChar(ch: string): string {
  if (ch === '\n') { return '\\n' }
  if (ch === '\r') { return '\\r' }
  if (ch === '\t') { return '\\t' }
  if (ch === '\b') { return '\\b' }
  if (ch === '\f') { return '\\f' }
  const code = ch.charCodeAt(0)
  return code < 0x20 ? `\\u${code.toString(16).padStart(4, '0')}` : ch
}

function sanitizeWindowsPathBody(rawBody: string): string {
  let out = ''
  for (let i = 0; i < rawBody.length; i += 1) {
    const ch = rawBody[i]!
    if (ch === '\\') {
      const next = rawBody[i + 1]
      if (next === '\\' || next === '"') {
        out += `\\${next}`
        i += 1
      } else {
        out += '\\\\'
      }
      continue
    }
    out += escapeControlChar(ch)
  }
  return out
}

/**
 * Escapes raw control characters AND preserves invalid backslashes (Windows `C:\Users\...`,
 * regex `\d`, `\s`) inside double-quoted JSON strings so repair never corrupts Windows paths.
 */
export function sanitizeRelaxedJsonStringLiterals(input: string): string {
  let out = ''
  let i = 0
  while (i < input.length) {
    if (input[i] !== '"') {
      out += input[i]!
      i += 1
      continue
    }
    let j = i + 1
    let hasInvalidEscape = false
    while (j < input.length) {
      const c = input[j]!
      if (c === '\\') {
        if (j + 1 < input.length && input[j + 1] === '"') {
          j += 2
          continue
        }
        const len = validJsonEscapeLen(input, j)
        if (len > 0) {
          j += 1 + len
          continue
        }
        hasInvalidEscape = true
        j += 1
        continue
      }
      if (c === '"') { break }
      j += 1
    }
    const rawBody = input.slice(i + 1, j)
    const closingQuote = j < input.length ? '"' : ''
    if (hasInvalidEscape && (WIN_DRIVE_PREFIX_RE.test(rawBody) || rawBody.startsWith('\\\\'))) {
      out += `"${sanitizeWindowsPathBody(rawBody)}${closingQuote}`
      i = j + closingQuote.length
      continue
    }
    out += '"'
    for (let k = 0; k < rawBody.length; k += 1) {
      const c = rawBody[k]!
      if (c === '\\') {
        const len = validJsonEscapeLen(rawBody, k)
        if (len > 0) {
          out += rawBody.slice(k, k + 1 + len)
          k += len
        } else {
          out += '\\\\'
        }
        continue
      }
      out += escapeControlChar(c)
    }
    out += closingQuote
    i = j + closingQuote.length
  }
  return out
}

function stripTrailingCommasOutsideStrings(input: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!
    if (inString) {
      out += ch
      if (escaped) { escaped = false }
      else if (ch === '\\') { escaped = true }
      else if (ch === '"') { inString = false }
      continue
    }
    if (ch === '"') { inString = true; out += ch; continue }
    if (ch === ',') {
      let j = i + 1
      while (j < input.length && /\s/.test(input[j]!)) { j += 1 }
      if (j < input.length && (input[j] === '}' || input[j] === ']')) { continue }
    }
    out += ch
  }
  return out
}

function closeMissingTrailingBraces(input: string): string | null {
  if (!input.startsWith('{')) { return null }
  let inStr = false
  let escaped = false
  let depth = 0
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!
    if (inStr) {
      if (escaped) { escaped = false }
      else if (ch === '\\') { escaped = true }
      else if (ch === '"') { inStr = false }
      continue
    }
    if (ch === '"') { inStr = true }
    else if (ch === '{') { depth += 1 }
    else if (ch === '}') {
      depth -= 1
      if (depth < 0) { return null }
    }
  }
  return !inStr && depth > 0 && depth <= 2 ? `${input}${'}'.repeat(depth)}` : null
}

function extractBalancedTopLevelObject(input: string): string | null {
  const candidates: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!
    if (inString) {
      if (escaped) { escaped = false }
      else if (ch === '\\') { escaped = true }
      else if (ch === '"') { inString = false }
      continue
    }
    if (ch === '"') { inString = true; continue }
    if (ch === '{') {
      if (depth === 0) { start = i }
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
    if (tryParseObject(stripTrailingCommasOutsideStrings(sanitizeRelaxedJsonStringLiterals(candidate)))) {
      return candidate
    }
  }
  return candidates[0] ?? null
}

function tryParseObject(candidate: string): ParsedDirectToolArgs | null {
  try {
    const parsed: unknown = JSON.parse(candidate)
    if (typeof parsed === 'string') {
      const inner = stripTrailingCommasOutsideStrings(sanitizeRelaxedJsonStringLiterals(parsed.trim()))
      if (inner.startsWith('{') && inner.endsWith('}')) {
        try {
          const checked = validatePlainObject(JSON.parse(inner))
          return checked ? (checked.ok ? { ...checked, repaired: true } : checked) : null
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
 * Parses LLM tool-call JSON arguments with deterministic linear-time repair (code fences, double-encoded
 * JSON, raw control chars, Windows backslash protection, trailing commas, unclosed braces, wrapper text)
 * while strictly enforcing plain-object & prototype-pollution guards.
 */
export function parseAndRepairDirectToolArgsJson(raw: string): ParsedDirectToolArgs {
  const trimmed = raw.trim()
  if (!trimmed) { return { ok: true, value: {} } }
  if (trimmed === 'null' || trimmed === 'undefined') { return { ok: true, value: {}, repaired: true } }
  let strictError = 'Tool arguments must decode to a JSON object.'
  try {
    const parsed: unknown = JSON.parse(trimmed)
    const checked = validatePlainObject(parsed)
    if (checked) { return checked }
    if (typeof parsed === 'string' && parsed.length <= MAX_REPAIR_INPUT_CHARS) {
      const inner = parseAndRepairDirectToolArgsJson(parsed)
      if (inner.ok) { return { ...inner, repaired: true } }
      if (inner.error.includes('forbidden prototype keys')) { return inner }
    }
    return { ok: false, error: 'Tool arguments must decode to a JSON object.' }
  } catch (err) {
    strictError = err instanceof Error ? err.message : 'Invalid JSON arguments.'
  }

  if (trimmed.length > MAX_REPAIR_INPUT_CHARS) {
    return { ok: false, error: strictError }
  }
  const unfenced = unwrapMarkdownCodeFence(trimmed)
  const sanitized = stripTrailingCommasOutsideStrings(sanitizeRelaxedJsonStringLiterals(unfenced))
  const candidates = [unfenced, sanitized]
  const closed = closeMissingTrailingBraces(sanitized)
  if (closed && !candidates.includes(closed)) { candidates.push(closed) }
  const extracted = extractBalancedTopLevelObject(sanitized)
  if (extracted && !candidates.includes(extracted)) { candidates.push(extracted) }
  if (unfenced !== trimmed) {
    const rawExtracted = extractBalancedTopLevelObject(
      stripTrailingCommasOutsideStrings(sanitizeRelaxedJsonStringLiterals(trimmed))
    )
    if (rawExtracted && !candidates.includes(rawExtracted)) { candidates.push(rawExtracted) }
  }
  for (const candidate of candidates) {
    const attempt = tryParseObject(candidate)
    if (attempt) { return attempt.ok ? { ...attempt, repaired: true } : attempt }
  }
  return { ok: false, error: strictError }
}
