// Strict limit validation, mixed-update splitting for limit governance, and DST-safe once postponement.
import type { AutomationUpdateInput } from './automation-definition'
import {
  evaluateAutomationLimitChange,
  isAutomationOverlapPrevented,
  MAX_AUTOMATION_COST_CAP_USD,
  MAX_AUTOMATION_RUN_DURATION_MINUTES,
  type AutomationLimitField,
  type AutomationLimits
} from './automation-limits'

export type AutomationLimitFieldChange = {
  field: AutomationLimitField
  before: number | boolean | null
  after: number | boolean | null
}

const AUTOMATION_LIMIT_KEYS: readonly AutomationLimitField[] = [
  'maxRunCostUsd',
  'maxDailyCostUsd',
  'maxRunDurationMinutes',
  'preventOverlap'
]

export function isAutomationLimitField(key: string): key is AutomationLimitField {
  return (AUTOMATION_LIMIT_KEYS as readonly string[]).includes(key)
}

/** Throws if any provided limit field is negative, zero, NaN, fractional minutes, out of range, or wrong type. */
export function assertValidAutomationLimits(limits: Record<string, unknown>): void {
  for (const field of ['maxRunCostUsd', 'maxDailyCostUsd'] as const) {
    if (!Object.hasOwn(limits, field) || limits[field] === undefined || limits[field] === null) {
      continue
    }
    const value = limits[field]
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value <= 0 ||
      value > MAX_AUTOMATION_COST_CAP_USD
    ) {
      throw new Error(
        `${field} must be a positive USD number up to ${MAX_AUTOMATION_COST_CAP_USD} (or null to clear).`
      )
    }
  }
  if (
    Object.hasOwn(limits, 'maxRunDurationMinutes') &&
    limits.maxRunDurationMinutes !== undefined &&
    limits.maxRunDurationMinutes !== null
  ) {
    const value = limits.maxRunDurationMinutes
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > MAX_AUTOMATION_RUN_DURATION_MINUTES
    ) {
      throw new Error(
        `maxRunDurationMinutes must be a whole number of minutes between 1 and ${MAX_AUTOMATION_RUN_DURATION_MINUTES} (or null to clear).`
      )
    }
  }
  if (
    Object.hasOwn(limits, 'preventOverlap') &&
    limits.preventOverlap !== undefined &&
    typeof limits.preventOverlap !== 'boolean'
  ) {
    throw new Error('preventOverlap must be a boolean.')
  }
}

function normalizedCurrentValue(
  current: AutomationLimits,
  field: AutomationLimitField
): number | boolean | null {
  if (field === 'preventOverlap') {
    return isAutomationOverlapPrevented(current)
  }
  const value = current[field]
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function normalizedPatchValue(
  patch: AutomationLimits,
  field: AutomationLimitField
): number | boolean | null {
  if (field === 'preventOverlap') {
    return patch.preventOverlap !== false
  }
  const value = patch[field]
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

/**
 * Splits a mixed `automation.update` patch into:
 * - `directUpdates`: all non-limit fields plus any tightened/unchanged limit fields (apply immediately)
 * - `loosenedLimitUpdates`: ONLY loosened limit fields (must go into a limits-only owner proposal)
 * - `changes`: structured `{ field, before, after }` entries for localized 4-line approval rendering.
 */
export function splitAutomationLimitUpdates(
  current: AutomationLimits,
  updates: AutomationUpdateInput
): {
  directUpdates: AutomationUpdateInput
  loosenedLimitUpdates: AutomationLimits
  changes: AutomationLimitFieldChange[]
} {
  const verdict = evaluateAutomationLimitChange(current, updates)
  const loosenedSet = new Set<AutomationLimitField>(verdict.loosenedFields)
  const directUpdates: Record<string, unknown> = {}
  const loosenedLimitUpdates: AutomationLimits = {}
  const changes: AutomationLimitFieldChange[] = []

  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) {
      continue
    }
    if (isAutomationLimitField(key) && loosenedSet.has(key)) {
      if (key === 'preventOverlap') {
        loosenedLimitUpdates.preventOverlap = value as boolean
      } else {
        loosenedLimitUpdates[key] = value as number | null
      }
      changes.push({
        field: key,
        before: normalizedCurrentValue(current, key),
        after: normalizedPatchValue(updates, key)
      })
    } else {
      directUpdates[key] = value
    }
  }

  return {
    directUpdates: directUpdates as AutomationUpdateInput,
    loosenedLimitUpdates,
    changes
  }
}

function localWallParts(
  atMs: number,
  timezone: string | undefined
): { year: number; month: number; day: number; hour: number; minute: number; second: number } | null {
  const tz = timezone?.trim()
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      ...(tz ? { timeZone: tz } : {}),
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }).formatToParts(new Date(atMs))
    const read = (type: Intl.DateTimeFormatPartTypes) => {
      const raw = parts.find((p) => p.type === type)?.value
      return raw ? Number(raw) : Number.NaN
    }
    const year = read('year')
    const month = read('month')
    const day = read('day')
    const hour = read('hour') === 24 ? 0 : read('hour')
    const minute = read('minute')
    const second = read('second')
    if ([year, month, day, hour, minute, second].every(Number.isFinite)) {
      return { year, month, day, hour, minute, second }
    }
  } catch {
    // Unknown timezone falls back to +24h below.
  }
  return null
}

/**
 * Postpones a one-shot (`once.by`) timestamp by +1 calendar day at the exact same wall-clock time
 * in `timezone`, respecting DST transitions cleanly.
 */
export function deferOnceByOneDay(byMs: number, timezone: string | undefined): number {
  const subSecond = ((byMs % 1_000) + 1_000) % 1_000
  const baseParts = localWallParts(byMs, timezone)
  if (!baseParts) {
    return byMs + 24 * 60 * 60 * 1_000
  }
  const targetWallUtc = Date.UTC(
    baseParts.year,
    baseParts.month - 1,
    baseParts.day + 1,
    baseParts.hour,
    baseParts.minute,
    baseParts.second
  )
  let candidate = byMs - subSecond + 24 * 60 * 60 * 1_000
  for (let i = 0; i < 4; i += 1) {
    const actual = localWallParts(candidate, timezone)
    if (!actual) {
      break
    }
    const actualWallUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second
    )
    const diff = targetWallUtc - actualWallUtc
    if (diff === 0) {
      break
    }
    candidate += diff
  }
  const result = candidate + subSecond
  return result > byMs ? result : byMs + 24 * 60 * 60 * 1_000
}
