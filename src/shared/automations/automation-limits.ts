// Optional per-automation safety limits (cost caps, run duration, overlap guard),
// calendar-day bounds in the automation's timezone, and employee limit-change governance checks.

export const MAX_AUTOMATION_COST_CAP_USD = 10_000
export const MAX_AUTOMATION_RUN_DURATION_MINUTES = 1_440

export type AutomationLimits = {
  /** Maximum spend (USD) allowed for a single run, including subtasks. Absent/null means unlimited. */
  maxRunCostUsd?: number | null
  /** Maximum cumulative spend (USD) allowed in one calendar day (automation timezone). Absent/null means unlimited. */
  maxDailyCostUsd?: number | null
  /** Optional maximum wall-clock duration (minutes) for one run. Absent/null means unlimited (never defaulted). */
  maxRunDurationMinutes?: number | null
  /** When not explicitly `false`, scheduled/event runs skip while a previous run is still active. Default true. */
  preventOverlap?: boolean
}

export type AutomationCostMeasurability =
  | { measurable: true }
  | { measurable: false; reason: 'engine_own_login' }

/** Overlap protection defaults to ON for both legacy records (omitting the field) and new automations. */
export function isAutomationOverlapPrevented(
  automation: Pick<AutomationLimits, 'preventOverlap'> | null | undefined
): boolean {
  return automation?.preventOverlap !== false
}

export function roundAutomationUsd(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

export function formatAutomationUsd(value: number): string {
  const safe = Number.isFinite(value) && value >= 0 ? value : 0
  if (safe >= 1) {
    return `$${safe.toFixed(2)}`
  }
  if (safe >= 0.01) {
    return `$${safe.toFixed(2)}`
  }
  if (safe === 0) {
    return '$0.00'
  }
  return `$${safe.toFixed(4)}`
}

/** Normalizes an optional USD cap: positive finite number (capped), null to clear, undefined if omitted. */
export function normalizeOptionalPositiveUsd(value: unknown): number | null | undefined {
  if (value === undefined) {
    return undefined
  }
  if (value === null || value === '') {
    return null
  }
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num) || num <= 0 || num > MAX_AUTOMATION_COST_CAP_USD) {
    return undefined
  }
  return roundAutomationUsd(num)
}

/** Normalizes an optional duration limit in integer minutes: positive int, null to clear, undefined if omitted. */
export function normalizeOptionalPositiveMinutes(value: unknown): number | null | undefined {
  if (value === undefined) {
    return undefined
  }
  if (value === null || value === '') {
    return null
  }
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num) || num < 1 || num > MAX_AUTOMATION_RUN_DURATION_MINUTES) {
    return undefined
  }
  return Math.floor(num)
}

/**
 * Determines whether Pelago can measure live model cost for an automation's engine.
 * Engines running on their own login (e.g. Antigravity on Google login, or Codex/Claude without
 * Model Routing Center routing) do not report metered cost to Pelago, so cost caps cannot apply.
 */
export function automationCostMeasurability(input: {
  agentId: string
  bot?: { agent?: string; modelFabric?: { providerId?: string } | null } | null
}): AutomationCostMeasurability {
  const effectiveAgent = input.bot?.agent ?? input.agentId
  if (effectiveAgent === 'pelago-direct') {
    return { measurable: true }
  }
  if (effectiveAgent === 'antigravity') {
    return { measurable: false, reason: 'engine_own_login' }
  }
  if (input.bot?.modelFabric?.providerId) {
    return { measurable: true }
  }
  return { measurable: false, reason: 'engine_own_login' }
}

/** Formats `atMs` as a YYYY-MM-DD calendar day key in `timezone` (falls back to local/UTC safely). */
export function automationDayKey(timezone: string | undefined, atMs = Date.now()): string {
  const date = new Date(atMs)
  const tz = timezone?.trim()
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      ...(tz ? { timeZone: tz } : {}),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(date)
    const y = parts.find((p) => p.type === 'year')?.value
    const m = parts.find((p) => p.type === 'month')?.value
    const d = parts.find((p) => p.type === 'day')?.value
    if (y && m && d) {
      return `${y}-${m}-${d}`
    }
  } catch {
    // Fall back to UTC date if an unknown IANA zone is stored.
  }
  return date.toISOString().slice(0, 10)
}

/**
 * Computes `[startMs, endMs)` UTC epoch timestamps covering the calendar day containing `atMs`
 * in `timezone`, handling DST transitions cleanly.
 */
export function automationDayBounds(
  timezone: string | undefined,
  atMs = Date.now()
): { dayKey: string; startMs: number; endMs: number } {
  const dayKey = automationDayKey(timezone, atMs)
  // Find day start by stepping backward in 1-hour increments then binary-searching within the hour.
  const hourMs = 60 * 60 * 1_000
  let lo = atMs
  while (automationDayKey(timezone, lo) === dayKey && atMs - lo < 36 * hourMs) {
    lo -= hourMs
  }
  let hi = lo + hourMs
  while (hi - lo > 1_000) {
    const mid = Math.floor((lo + hi) / 2)
    if (automationDayKey(timezone, mid) === dayKey) {
      hi = mid
    } else {
      lo = mid
    }
  }
  const startMs = automationDayKey(timezone, lo) === dayKey ? lo : hi

  // Find day end similarly forward.
  let endHi = atMs
  while (automationDayKey(timezone, endHi) === dayKey && endHi - atMs < 36 * hourMs) {
    endHi += hourMs
  }
  let endLo = endHi - hourMs
  while (endHi - endLo > 1_000) {
    const mid = Math.floor((endLo + endHi) / 2)
    if (automationDayKey(timezone, mid) === dayKey) {
      endLo = mid
    } else {
      endHi = mid
    }
  }
  const endMs = automationDayKey(timezone, endLo) === dayKey ? endHi : endLo
  return { dayKey, startMs, endMs }
}

export type AutomationLimitField =
  | 'maxRunCostUsd'
  | 'maxDailyCostUsd'
  | 'maxRunDurationMinutes'
  | 'preventOverlap'

export type AutomationLimitChangeVerdict = {
  kind: 'none' | 'tighten' | 'loosen'
  loosenedFields: AutomationLimitField[]
  tightenedFields: AutomationLimitField[]
  summary: string
}

function capValue(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function describeNumericLoosen(
  label: string,
  prev: number,
  next: number | null,
  format: (n: number) => string
): string {
  return next === null
    ? `remove ${label} (was ${format(prev)})`
    : `raise ${label} from ${format(prev)} to ${format(next)}`
}

/**
 * Classifies an employee's change to automation limits.
 * Adding or lowering caps (or enabling overlap protection) is `tighten` (allowed directly).
 * Raising/removing an existing cap or disabling overlap protection is `loosen` (requires owner approval).
 */
export function evaluateAutomationLimitChange(
  current: AutomationLimits,
  patch: AutomationLimits
): AutomationLimitChangeVerdict {
  const loosenedFields: AutomationLimitField[] = []
  const tightenedFields: AutomationLimitField[] = []
  const descriptions: string[] = []

  const checkNumeric = (
    field: 'maxRunCostUsd' | 'maxDailyCostUsd' | 'maxRunDurationMinutes',
    label: string,
    format: (n: number) => string
  ) => {
    if (!Object.hasOwn(patch, field) || patch[field] === undefined) {
      return
    }
    const prev = capValue(current[field])
    const next = capValue(patch[field])
    if (prev === next) {
      return
    }
    if (prev === null && next !== null) {
      tightenedFields.push(field)
      return
    }
    if (prev !== null && next !== null && next < prev) {
      tightenedFields.push(field)
      return
    }
    if (prev !== null && (next === null || next > prev)) {
      loosenedFields.push(field)
      descriptions.push(describeNumericLoosen(label, prev, next, format))
    }
  }

  checkNumeric('maxRunCostUsd', 'per-run cost cap', formatAutomationUsd)
  checkNumeric('maxDailyCostUsd', 'daily cost cap', formatAutomationUsd)
  checkNumeric('maxRunDurationMinutes', 'max run duration', (m) => `${m} min`)

  if (Object.hasOwn(patch, 'preventOverlap') && patch.preventOverlap !== undefined) {
    const prevOverlap = isAutomationOverlapPrevented(current)
    const nextOverlap = patch.preventOverlap
    if (prevOverlap && !nextOverlap) {
      loosenedFields.push('preventOverlap')
      descriptions.push('turn off overlap protection')
    } else if (!prevOverlap && nextOverlap) {
      tightenedFields.push('preventOverlap')
    }
  }

  if (loosenedFields.length > 0) {
    return {
      kind: 'loosen',
      loosenedFields,
      tightenedFields,
      summary: descriptions.join('; ')
    }
  }
  if (tightenedFields.length > 0) {
    return { kind: 'tighten', loosenedFields: [], tightenedFields, summary: '' }
  }
  return { kind: 'none', loosenedFields: [], tightenedFields: [], summary: '' }
}

export {
  assertValidAutomationLimits,
  deferOnceByOneDay,
  isAutomationLimitField,
  splitAutomationLimitUpdates,
  type AutomationLimitFieldChange
} from './automation-limits-policy'
