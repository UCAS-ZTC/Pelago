// Path-rich, bounded Zod validation error formatter & minimal valid example for `bot card upsert`.
import type * as z from 'zod'

export const MAX_CARD_VALIDATION_ISSUES = 5

export const BOT_CARD_UPSERT_EXAMPLE_JSON =
  '{"title":"Weekly KPI","status":"ok","blocks":[{"type":"markdown","content":"Summary text"},{"type":"chart","chartType":"line","series":[{"id":"s1","name":"Score","points":[{"x":"W1","y":92}]}]}]}'

const CARD_BLOCK_TYPES =
  '"markdown" | "metrics" | "chart" | "table" | "progress" | "live-tasks" | "live-routines"'
const DRILLDOWN_BLOCK_TYPES = '"markdown" | "metrics" | "chart" | "table" | "progress"'

/** Formats a Zod path as `blocks[1].series[0].points[2].y` (or `(root)` when empty). */
export function formatCardIssuePath(path: readonly PropertyKey[]): string {
  let out = ''
  for (const seg of path) {
    out += typeof seg === 'number' ? `[${seg}]` : out ? `.${String(seg)}` : String(seg)
  }
  return out || '(root)'
}

function readAtPath(
  input: unknown,
  path: readonly PropertyKey[]
): { exists: boolean; value: unknown } {
  let cur: unknown = input
  for (const seg of path) {
    if (typeof seg === 'number') {
      if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
        return { exists: false, value: undefined }
      }
      cur = cur[seg]
    } else {
      if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, seg)) {
        return { exists: false, value: undefined }
      }
      cur = (cur as Record<PropertyKey, unknown>)[seg]
    }
  }
  return { exists: true, value: cur }
}

function describeReceivedValue(exists: boolean, value: unknown): string {
  if (!exists || value === undefined) {
    return 'missing (undefined)'
  }
  if (value === null) {
    return 'null'
  }
  if (typeof value === 'string') {
    const preview = value.length > 40 ? `${value.slice(0, 39)}...` : value
    return `string (${JSON.stringify(preview)})`
  }
  if (typeof value === 'number') {
    return `number (${String(value)})`
  }
  if (typeof value === 'boolean') {
    return `boolean (${String(value)})`
  }
  if (Array.isArray(value)) {
    return `array (length ${value.length})`
  }
  if (typeof value === 'object') {
    return 'object'
  }
  return typeof value
}

function formatBlockUnionIssue(issue: z.core.$ZodIssue, input: unknown): string | null {
  const { path } = issue
  const isBlockTypePath =
    path.length >= 3 && path.at(-1) === 'type' && typeof path.at(-2) === 'number' && path.at(-3) === 'blocks'
  const isBlockPath =
    path.length >= 2 && typeof path.at(-1) === 'number' && path.at(-2) === 'blocks'
  if (!isBlockTypePath && !isBlockPath) {
    return null
  }
  const typePath = isBlockTypePath ? path : [...path, 'type']
  const inDrillDown = path.includes('drillDown')
  const allowed = inDrillDown ? DRILLDOWN_BLOCK_TYPES : CARD_BLOCK_TYPES
  const target = readAtPath(input, typePath)
  return `${formatCardIssuePath(typePath)}: expected ${allowed}, received ${describeReceivedValue(target.exists, target.value)}`
}

function formatSingleCardIssue(issue: z.core.$ZodIssue, input: unknown): string {
  const pathText = formatCardIssuePath(issue.path)
  const target = readAtPath(input, issue.path)
  const received = describeReceivedValue(target.exists, target.value)

  switch (issue.code) {
    case 'unrecognized_keys': {
      const keys = issue.keys.map((k) => JSON.stringify(k)).join(', ')
      return `${pathText}: expected only allowed fields, received unrecognized field(s) ${keys}`
    }
    case 'invalid_type':
      return `${pathText}: expected ${issue.expected}, received ${received}`
    case 'invalid_value': {
      const expected = issue.values.map((v) => JSON.stringify(v)).join(' | ')
      return `${pathText}: expected ${expected}, received ${received}`
    }
    case 'invalid_union': {
      const blockMsg = formatBlockUnionIssue(issue, input)
      if (blockMsg) {
        return blockMsg
      }
      if (issue.path.at(-1) === 'span') {
        return `${pathText}: expected 1 | 2 | "full", received ${received}`
      }
      if (issue.path.includes('cells')) {
        return `${pathText}: expected string | number | boolean | null, received ${received}`
      }
      return `${pathText}: expected a valid value (${issue.message}), received ${received}`
    }
    case 'too_small':
      return `${pathText}: expected ${issue.origin} with at least ${String(issue.minimum)}, received ${received}`
    case 'too_big':
      return `${pathText}: expected ${issue.origin} with at most ${String(issue.maximum)}, received ${received}`
    case 'invalid_format':
    case 'custom':
    case 'invalid_element':
    case 'invalid_key':
    case 'not_multiple_of':
      return `${pathText}: expected ${issue.message}, received ${received}`
  }
}

/** Formats up to `maxIssues` (default 5) card schema errors with full path, expected, and received. */
export function formatCardUpsertValidationError(
  error: z.ZodError,
  input: unknown,
  maxIssues = MAX_CARD_VALIDATION_ISSUES
): string {
  const lines = [...new Set(error.issues.map((issue) => formatSingleCardIssue(issue, input)))]
  const shown = lines.slice(0, maxIssues)
  const overflow = lines.length - shown.length
  const body = shown.map((line) => `- ${line}`)
  if (overflow > 0) {
    body.push(`- ... and ${overflow} more error(s).`)
  }
  return `Invalid card definition (${lines.length} error${lines.length === 1 ? '' : 's'}):\n${body.join('\n')}`
}
