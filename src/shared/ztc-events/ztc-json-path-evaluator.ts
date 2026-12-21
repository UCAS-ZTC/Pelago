// Prototype-safe JSON-path reader, condition evaluator, and template renderers shared by Events and Pipeline Gates.
import { inlineUntrusted } from '../quoted-text-fence'
import { quotePosixShell } from '../shell/launch/shell-argument-quoting'
import type { ZtcEventCondition, ZtcEventConditionLeaf } from './ztc-event-types'

export const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
export const MAX_SAFE_REGEX_LENGTH = 120
export const MAX_SAFE_REGEX_INPUT_LENGTH = 2_000
const NESTED_QUANTIFIER_RE =
  /\([^)]*(?:[+*]|\{\d+,?\d*\})[^)]*\)\s*(?:[+*?]|\{\d+,?\d*\})|[+*?]\s*[+*?]/
const NESTED_GROUP_RE = /\([^()]*\(/
const QUANTIFIED_ALT_GROUP_RE = /\([^)]*\|[^)]*\)\s*(?:[+*]|\{\d+,?\d*\})/

/** Returns true if an untrusted JSON value contains prototype-pollution keys or exceeds depth cap (fail closed). */
export function hasForbiddenJsonKey(value: unknown, maxDepth = 12): boolean {
  if (value === null || typeof value !== 'object') {
    return false
  }
  if (maxDepth < 0) {
    return true
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenJsonKey(item, maxDepth - 1))
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_JSON_KEYS.has(key)) {
      return true
    }
    if (hasForbiddenJsonKey((value as Record<string, unknown>)[key], maxDepth - 1)) {
      return true
    }
  }
  return false
}

/** Reads a dot-separated path from a plain root map without traversing prototype properties. */
export function readSafeJsonPath(root: Record<string, unknown>, rawPath: string): unknown {
  const path = rawPath.trim()
  if (!path) {
    return undefined
  }
  const segments = path.split('.').filter(Boolean)
  if (segments.length === 0) {
    return undefined
  }
  let current: unknown = root
  for (const seg of segments) {
    if (FORBIDDEN_JSON_KEYS.has(seg)) {
      return undefined
    }
    if (current === null || current === undefined) {
      return undefined
    }
    if (Array.isArray(current)) {
      const idx = Number(seg)
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        return undefined
      }
      current = current[idx]
      continue
    }
    if (typeof current === 'object' && Object.hasOwn(current, seg)) {
      current = (current as Record<string, unknown>)[seg]
      continue
    }
    return undefined
  }
  return current
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) { return value }
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value)
    return Number.isFinite(num) ? num : null
  }
  return null
}

function isEqualValue(actual: unknown, expected: unknown): boolean {
  if (actual === expected) { return true }
  if (typeof actual === 'number' && typeof expected === 'string') { return Number.isFinite(actual) && String(actual) === expected.trim() }
  if (typeof expected === 'number' && typeof actual === 'string') { return Number.isFinite(expected) && String(expected) === actual.trim() }
  if (typeof actual === 'boolean' && typeof expected === 'string') { return String(actual) === expected.trim().toLowerCase() }
  if (typeof expected === 'boolean' && typeof actual === 'string') { return String(expected) === actual.trim().toLowerCase() }
  return false
}

export function isSafeRegexPattern(pattern: string): boolean {
  if (pattern.length === 0 || pattern.length > MAX_SAFE_REGEX_LENGTH) { return false }
  if (NESTED_QUANTIFIER_RE.test(pattern) || NESTED_GROUP_RE.test(pattern) || QUANTIFIED_ALT_GROUP_RE.test(pattern)) { return false }
  const wildcardRuns = pattern.match(/\.[*+]/g)
  return !(wildcardRuns && wildcardRuns.length > 2)
}

function evaluateJsonLeaf(leaf: ZtcEventConditionLeaf, root: Record<string, unknown>): boolean {
  const actual = readSafeJsonPath(root, leaf.path)
  switch (leaf.op) {
    case 'exists': return actual !== undefined && actual !== null
    case '!exists': return actual === undefined || actual === null
    case '=': return isEqualValue(actual, leaf.value)
    case '!=': return !isEqualValue(actual, leaf.value)
    case 'in': return Array.isArray(leaf.value) && leaf.value.some((entry) => isEqualValue(actual, entry))
    case 'not_in': return Array.isArray(leaf.value) && !leaf.value.some((entry) => isEqualValue(actual, entry))
    case 'contains':
      if (Array.isArray(actual)) { return actual.some((entry) => isEqualValue(entry, leaf.value)) }
      return typeof actual === 'string' && typeof leaf.value === 'string' && actual.toLowerCase().includes(leaf.value.toLowerCase())
    case 'startsWith':
      return typeof actual === 'string' && typeof leaf.value === 'string' && actual.startsWith(leaf.value)
    case 'matches': {
      if (typeof actual !== 'string' || typeof leaf.value !== 'string' || !isSafeRegexPattern(leaf.value)) { return false }
      try {
        // Bounded input length + nested-quantifier rejection protect against ReDoS.
        return new RegExp(leaf.value).test(actual.slice(0, MAX_SAFE_REGEX_INPUT_LENGTH))
      } catch {
        return false
      }
    }
    case '>':
    case '>=':
    case '<':
    case '<=': {
      const left = toFiniteNumber(actual)
      const right = toFiniteNumber(leaf.value)
      if (left === null || right === null) { return false }
      if (leaf.op === '>') { return left > right }
      if (leaf.op === '>=') { return left >= right }
      return leaf.op === '<' ? left < right : left <= right
    }
  }
}

export function evaluateJsonCondition(condition: ZtcEventCondition | undefined, root: Record<string, unknown>): boolean {
  if (!condition) { return true }
  if ('all' in condition && Array.isArray(condition.all)) { return condition.all.every((c) => evaluateJsonCondition(c as ZtcEventCondition, root)) }
  if ('any' in condition && Array.isArray(condition.any)) { return condition.any.some((c) => evaluateJsonCondition(c as ZtcEventCondition, root)) }
  return 'path' in condition && 'op' in condition ? evaluateJsonLeaf(condition, root) : false
}

export function resolveSafeJsonTemplateValue(
  key: string,
  root: Record<string, unknown>,
  nowMs?: number
): string {
  if (key === 'now') {
    return new Date(nowMs ?? Date.now()).toISOString()
  }
  const val = readSafeJsonPath(root, key)
  if (val === undefined || val === null) {
    return ''
  }
  return typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean'
    ? String(val)
    : JSON.stringify(val)
}

export function renderSafeJsonTemplate(
  template: string,
  root: Record<string, unknown>,
  nowMs?: number
): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, expr: string) =>
    resolveSafeJsonTemplateValue(expr.trim(), root, nowMs)
  )
}

export function renderSafePromptFromContext(
  template: string,
  root: Record<string, unknown>,
  nowMs?: number
): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, expr: string) => {
    const raw = resolveSafeJsonTemplateValue(expr.trim(), root, nowMs)
    return raw ? inlineUntrusted(raw) : ''
  })
}

export function quoteShellInterpolationValue(value: string, platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    // cmd.exe-safe double-quoted argument with metacharacters neutralized and trailing backslashes doubled.
    const safe = value
      .replace(/[\r\n\0]/g, ' ')
      .replace(/[%!"^&|<>()]/g, '')
      .replace(/\\+$/, (slashes) => slashes + slashes)
    return `"${safe}"`
  }
  return quotePosixShell(value)
}

export function renderSafeShellFromContext(
  template: string,
  root: Record<string, unknown>,
  platform: NodeJS.Platform = process.platform,
  nowMs?: number
): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, expr: string) =>
    quoteShellInterpolationValue(resolveSafeJsonTemplateValue(expr.trim(), root, nowMs), platform)
  )
}

/**
 * Binds every `{{expr}}` placeholder in a shell command into read-only environment variables
 * (`PELAGO_ARG_0`, ...) instead of interpolating untrusted text into shell syntax.
 * Tracks quote state so double-quoted placeholders never emit extra quotes, and rejects single-quoted ones.
 */
export function bindSafeShellTemplateEnv(
  template: string,
  root: Record<string, unknown>,
  platform: NodeJS.Platform = process.platform,
  nowMs?: number
): { command: string; envVars: Record<string, string> } {
  const envVars: Record<string, string> = {}
  let idx = 0
  let inDoubleQuotes = false
  let inSingleQuotes = false
  let out = ''
  let i = 0
  while (i < template.length) {
    const ch = template[i]!
    if (platform !== 'win32' && ch === '\\' && !inSingleQuotes && i + 1 < template.length) {
      out += template.slice(i, i + 2)
      i += 2
      continue
    }
    if (platform === 'win32' && inDoubleQuotes && ch === '\\' && template[i + 1] === '"') {
      out += '\\"'
      i += 2
      continue
    }
    if (ch === "'" && !inDoubleQuotes) {
      inSingleQuotes = !inSingleQuotes
      out += ch
      i += 1
      continue
    }
    if (ch === '"' && !inSingleQuotes) {
      inDoubleQuotes = !inDoubleQuotes
      out += ch
      i += 1
      continue
    }
    if (ch === '{' && template[i + 1] === '{') {
      const closeIdx = template.indexOf('}}', i + 2)
      const inner = closeIdx !== -1 ? template.slice(i + 2, closeIdx) : ''
      const expr = inner.trim()
      if (closeIdx !== -1 && expr.length > 0 && !inner.includes('}')) {
        if (inSingleQuotes) {
          throw new Error(
            'Shell template placeholders ({{...}}) cannot be embedded inside single quotes; use double quotes or unquoted placeholders.'
          )
        }
        const varName = `PELAGO_ARG_${idx}`
        idx += 1
        const raw = resolveSafeJsonTemplateValue(expr, root, nowMs)
        const nextCh = template[closeIdx + 2] ?? ''
        // On Windows `cmd.exe` expands `%VAR%` before parsing quotes/metacharacters, so scrub metachars too.
        // Only double trailing backslashes when the expanded value directly precedes a closing quote.
        const followedByQuote = !inDoubleQuotes || nextCh === '"'
        envVars[varName] =
          platform === 'win32'
            ? raw
                .replace(/[\r\n\0]/g, ' ')
                .replace(/[%!"^&|<>()]/g, '')
                .replace(/\\+$/, (slashes) => (followedByQuote ? `${slashes}${slashes}` : slashes))
            : raw.replace(/\0/g, '')
        if (inDoubleQuotes) {
          out +=
            platform === 'win32'
              ? `%${varName}%`
              : /^[A-Za-z0-9_]$/.test(nextCh)
                ? `\${${varName}}`
                : `$${varName}`
        } else {
          out += platform === 'win32' ? `"%${varName}%"` : `"$${varName}"`
        }
        i = closeIdx + 2
        continue
      }
    }
    out += ch
    i += 1
  }
  return { command: out, envVars }
}

function renderObjectEntryValue(
  value: unknown,
  root: Record<string, unknown>,
  nowMs?: number
): unknown {
  if (typeof value === 'string') {
    return renderSafeJsonTemplate(value, root, nowMs)
  }
  if (Array.isArray(value)) {
    return value.map((item) => renderObjectEntryValue(item, root, nowMs))
  }
  if (value && typeof value === 'object') {
    return renderSafeObjectFromContext(value as Record<string, unknown>, root, nowMs)
  }
  return value
}

export function renderSafeObjectFromContext(
  template: Record<string, unknown>,
  root: Record<string, unknown>,
  nowMs?: number
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(template)) {
    if (FORBIDDEN_JSON_KEYS.has(key)) {
      continue
    }
    out[key] = renderObjectEntryValue(value, root, nowMs)
  }
  return out
}
