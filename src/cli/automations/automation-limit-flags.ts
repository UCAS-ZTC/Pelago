// CLI flag parsers for optional Automation safety limits (cost caps, run duration, overlap guard).
import {
  MAX_AUTOMATION_COST_CAP_USD,
  MAX_AUTOMATION_RUN_DURATION_MINUTES,
  type AutomationLimits
} from '../../shared/automations/automation-limits'
import { getOptionalStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'

function parseOptionalUsdFlag(
  flags: Map<string, string | boolean>,
  name: string,
  allowClear: boolean
): number | null | undefined {
  if (!flags.has(name)) {
    return undefined
  }
  const raw = getOptionalStringFlag(flags, name)?.trim() ?? ''
  if (allowClear && (raw === '' || raw.toLowerCase() === 'none' || raw.toLowerCase() === 'off')) {
    return null
  }
  const num = Number(raw)
  if (!Number.isFinite(num) || num <= 0 || num > MAX_AUTOMATION_COST_CAP_USD) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--${name} must be a positive USD number up to ${MAX_AUTOMATION_COST_CAP_USD}${allowClear ? ' (or "none" to clear)' : ''}.`
    )
  }
  return Math.round(num * 10_000) / 10_000
}

function parseOptionalDurationFlag(
  flags: Map<string, string | boolean>,
  allowClear: boolean
): number | null | undefined {
  const name = 'max-duration'
  if (!flags.has(name)) {
    return undefined
  }
  const raw = getOptionalStringFlag(flags, name)?.trim() ?? ''
  if (allowClear && (raw === '' || raw.toLowerCase() === 'none' || raw.toLowerCase() === 'off')) {
    return null
  }
  const num = Number(raw)
  if (!Number.isInteger(num) || num < 1 || num > MAX_AUTOMATION_RUN_DURATION_MINUTES) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--${name} must be a whole number of minutes between 1 and ${MAX_AUTOMATION_RUN_DURATION_MINUTES}${allowClear ? ' (or "none" to clear)' : ''}.`
    )
  }
  return num
}

export function getAutomationLimitFlags(
  flags: Map<string, string | boolean>,
  options: { allowClear: boolean }
): AutomationLimits & { reason?: string } {
  const preventOverlapOn = flags.get('prevent-overlap') === true
  const preventOverlapOff = flags.get('no-prevent-overlap') === true
  if (preventOverlapOn && preventOverlapOff) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Pass either --prevent-overlap or --no-prevent-overlap, not both.'
    )
  }
  const maxRunCostUsd = parseOptionalUsdFlag(flags, 'max-run-cost', options.allowClear)
  const maxDailyCostUsd = parseOptionalUsdFlag(flags, 'max-daily-cost', options.allowClear)
  const maxRunDurationMinutes = parseOptionalDurationFlag(flags, options.allowClear)
  const reason = getOptionalStringFlag(flags, 'reason')?.trim()
  return {
    ...(maxRunCostUsd !== undefined ? { maxRunCostUsd } : {}),
    ...(maxDailyCostUsd !== undefined ? { maxDailyCostUsd } : {}),
    ...(maxRunDurationMinutes !== undefined ? { maxRunDurationMinutes } : {}),
    ...(preventOverlapOn ? { preventOverlap: true } : preventOverlapOff ? { preventOverlap: false } : {}),
    ...(reason ? { reason } : {})
  }
}
