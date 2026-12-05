// Prototype-safe JSON-path predicate matcher, template renderer, and structured `orca-result` extractor.
import { inlineUntrusted } from '../quoted-text-fence'
import { quotePosixShell } from '../shell/launch/shell-argument-quoting'
import type { ZtcEventCondition, ZtcEventConditionLeaf, ZtcEventEnvelope } from './ztc-event-types'

const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])
const MAX_REGEX_LENGTH = 120
const MAX_REGEX_INPUT_LENGTH = 2_000
const NESTED_QUANTIFIER_RE =
  /\([^)]*(?:[+*]|\{\d+,?\d*\})[^)]*\)\s*(?:[+*?]|\{\d+,?\d*\})|[+*?]\s*[+*?]/
const ORCA_RESULT_FENCE = /^[ \t]*(`{3,})orca-result[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\1[ \t]*$/gim

/** Reads a dot-separated path from an event envelope without traversing prototype properties. */
export function readZtcEventPath(envelope: ZtcEventEnvelope, rawPath: string): unknown {
  const path = rawPath.trim()
  if (!path) {
    return undefined
  }
  const segments = path.split('.').filter(Boolean)
  if (segments.length === 0) {
    return undefined
  }
  const root: Record<string, unknown> = {
    event: {
      eventId: envelope.eventId,
      type: envelope.type,
      source: envelope.source,
      occurredAt: envelope.occurredAt,
      correlationId: envelope.correlationId,
      depth: envelope.depth,
      actorBotId: envelope.actorBotId,
      subject: envelope.subject
    },
    type: envelope.type,
    source: envelope.source,
    subject: envelope.subject,
    actorBotId: envelope.actorBotId,
    correlationId: envelope.correlationId,
    depth: envelope.depth,
    payload: envelope.payload,
    result: envelope.result
  }
  let current: unknown = root
  for (const seg of segments) {
    if (FORBIDDEN_PATH_SEGMENTS.has(seg)) {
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

export function matchesZtcEventType(patterns: readonly string[], eventType: string): boolean {
  for (const pattern of patterns) {
    if (pattern === '*' || pattern === eventType) {
      return true
    }
    if (pattern.endsWith('.*')) {
      const prefix = pattern.slice(0, -1)
      if (eventType.startsWith(prefix)) {
        return true
      }
    }
  }
  return false
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value)
    return Number.isFinite(num) ? num : null
  }
  return null
}

function isEqualValue(actual: unknown, expected: unknown): boolean {
  if (actual === expected) {
    return true
  }
  if (typeof actual === 'number' && typeof expected === 'string') {
    return Number.isFinite(actual) && String(actual) === expected.trim()
  }
  if (typeof expected === 'number' && typeof actual === 'string') {
    return Number.isFinite(expected) && String(expected) === actual.trim()
  }
  if (typeof actual === 'boolean' && typeof expected === 'string') {
    return String(actual) === expected.trim().toLowerCase()
  }
  if (typeof expected === 'boolean' && typeof actual === 'string') {
    return String(expected) === actual.trim().toLowerCase()
  }
  return false
}

function isSafeRegexPattern(pattern: string): boolean {
  if (pattern.length === 0 || pattern.length > MAX_REGEX_LENGTH) {
    return false
  }
  return !NESTED_QUANTIFIER_RE.test(pattern)
}

function evaluateLeaf(leaf: ZtcEventConditionLeaf, envelope: ZtcEventEnvelope): boolean {
  const actual = readZtcEventPath(envelope, leaf.path)
  switch (leaf.op) {
    case 'exists':
      return actual !== undefined && actual !== null
    case '!exists':
      return actual === undefined || actual === null
    case '=':
      return isEqualValue(actual, leaf.value)
    case '!=':
      return !isEqualValue(actual, leaf.value)
    case 'in':
      return Array.isArray(leaf.value) && leaf.value.some((entry) => isEqualValue(actual, entry))
    case 'not_in':
      return Array.isArray(leaf.value) && !leaf.value.some((entry) => isEqualValue(actual, entry))
    case 'contains':
      if (Array.isArray(actual)) {
        return actual.some((entry) => isEqualValue(entry, leaf.value))
      }
      if (typeof actual === 'string' && typeof leaf.value === 'string') {
        return actual.toLowerCase().includes(leaf.value.toLowerCase())
      }
      return false
    case 'startsWith':
      return (
        typeof actual === 'string' &&
        typeof leaf.value === 'string' &&
        actual.startsWith(leaf.value)
      )
    case 'matches': {
      if (
        typeof actual !== 'string' ||
        typeof leaf.value !== 'string' ||
        !isSafeRegexPattern(leaf.value)
      ) {
        return false
      }
      try {
        // Bounded input length + nested-quantifier rejection protect against ReDoS.
        return new RegExp(leaf.value).test(actual.slice(0, MAX_REGEX_INPUT_LENGTH))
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
      if (left === null || right === null) {
        return false
      }
      if (leaf.op === '>') {
        return left > right
      }
      if (leaf.op === '>=') {
        return left >= right
      }
      if (leaf.op === '<') {
        return left < right
      }
      return left <= right
    }
  }
}

export function evaluateZtcCondition(
  condition: ZtcEventCondition | undefined,
  envelope: ZtcEventEnvelope
): boolean {
  if (!condition) {
    return true
  }
  if ('all' in condition && Array.isArray(condition.all)) {
    return condition.all.every((child) =>
      evaluateZtcCondition(child as ZtcEventCondition, envelope)
    )
  }
  if ('any' in condition && Array.isArray(condition.any)) {
    return condition.any.some((child) => evaluateZtcCondition(child as ZtcEventCondition, envelope))
  }
  if ('path' in condition && 'op' in condition) {
    return evaluateLeaf(condition, envelope)
  }
  return false
}

function resolveTemplateString(key: string, envelope: ZtcEventEnvelope): string {
  if (key === 'now') {
    return new Date(envelope.occurredAt).toISOString()
  }
  const val = readZtcEventPath(envelope, key)
  if (val === undefined || val === null) {
    return ''
  }
  return typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean'
    ? String(val)
    : JSON.stringify(val)
}

export function renderZtcTemplate(template: string, envelope: ZtcEventEnvelope): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, expr: string) =>
    resolveTemplateString(expr.trim(), envelope)
  )
}

/** Renders a prompt template while sanitizing untrusted event interpolations against prompt injection. */
export function renderZtcSafePromptTemplate(template: string, envelope: ZtcEventEnvelope): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, expr: string) => {
    const raw = resolveTemplateString(expr.trim(), envelope)
    return raw ? inlineUntrusted(raw) : ''
  })
}

function quoteShellValue(value: string, platform: NodeJS.Platform): string {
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

/** Renders a shell command template by quoting every interpolated event value safely. */
export function renderZtcShellTemplate(
  template: string,
  envelope: ZtcEventEnvelope,
  platform: NodeJS.Platform = process.platform
): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, expr: string) =>
    quoteShellValue(resolveTemplateString(expr.trim(), envelope), platform)
  )
}

function renderTemplateValue(value: unknown, envelope: ZtcEventEnvelope): unknown {
  if (typeof value === 'string') {
    return renderZtcTemplate(value, envelope)
  }
  if (Array.isArray(value)) {
    return value.map((item) => renderTemplateValue(item, envelope))
  }
  if (value && typeof value === 'object') {
    return renderZtcObjectTemplate(value as Record<string, unknown>, envelope)
  }
  return value
}

export function renderZtcObjectTemplate(
  template: Record<string, unknown>,
  envelope: ZtcEventEnvelope
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(template)) {
    out[key] = renderTemplateValue(value, envelope)
  }
  return out
}

/** Extracts the last valid JSON object inside an ```orca-result ... ``` fenced block. */
export function extractZtcStructuredResult(
  text: string | null | undefined
): Record<string, unknown> | null {
  if (!text) {
    return null
  }
  let lastValid: Record<string, unknown> | null = null
  for (const match of text.matchAll(ORCA_RESULT_FENCE)) {
    const raw = match[2]?.trim()
    if (!raw) {
      continue
    }
    try {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified non-null plain object.
        lastValid = parsed as Record<string, unknown>
      }
    } catch {
      // Ignore malformed fenced blocks; keep scanning for a valid trailing block.
    }
  }
  return lastValid
}
