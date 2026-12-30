// Pure draft <-> persistence conversion and strict validation helpers for automation limits.
import type {
  Automation,
  AutomationCreateInput,
  AutomationUpdateInput
} from '../../../../../shared/automations/automation-definition'
import {
  isAutomationOverlapPrevented,
  MAX_AUTOMATION_COST_CAP_USD,
  MAX_AUTOMATION_RUN_DURATION_MINUTES
} from '../../../../../shared/automations/automation-limits'

export type AutomationLimitsDraftFields = {
  maxRunCostUsd: string
  maxDailyCostUsd: string
  maxRunDurationMinutes: string
  preventOverlap: boolean
}

export type AutomationLimitsValidationErrors = {
  maxRunCostUsd?: string
  maxDailyCostUsd?: string
  maxRunDurationMinutes?: string
}

type LimitTranslateFn = (key: string, defaultValue: string) => string

export const DEFAULT_AUTOMATION_LIMITS_DRAFT: AutomationLimitsDraftFields = {
  maxRunCostUsd: '',
  maxDailyCostUsd: '',
  maxRunDurationMinutes: '',
  preventOverlap: true
}

export function buildAutomationLimitsDraft(automation: Automation): AutomationLimitsDraftFields {
  return {
    maxRunCostUsd:
      typeof automation.maxRunCostUsd === 'number' ? String(automation.maxRunCostUsd) : '',
    maxDailyCostUsd:
      typeof automation.maxDailyCostUsd === 'number' ? String(automation.maxDailyCostUsd) : '',
    maxRunDurationMinutes:
      typeof automation.maxRunDurationMinutes === 'number'
        ? String(automation.maxRunDurationMinutes)
        : '',
    preventOverlap: isAutomationOverlapPrevented(automation)
  }
}

function isValidOptionalUsdString(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) {
    return true
  }
  const n = Number(trimmed)
  return Number.isFinite(n) && n > 0 && n <= MAX_AUTOMATION_COST_CAP_USD
}

function isValidOptionalDurationString(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) {
    return true
  }
  if (!/^\d+$/.test(trimmed)) {
    return false
  }
  const n = Number(trimmed)
  return Number.isInteger(n) && n >= 1 && n <= MAX_AUTOMATION_RUN_DURATION_MINUTES
}

const fallbackTranslate: LimitTranslateFn = (_key, defaultValue) => defaultValue

export function validateAutomationLimitsDraft(
  draft: Partial<AutomationLimitsDraftFields>,
  t: LimitTranslateFn = fallbackTranslate
): AutomationLimitsValidationErrors {
  const errors: AutomationLimitsValidationErrors = {}
  const invalidCost = t(
    'automations.limits.invalidCost',
    'Enter an amount greater than 0 and up to $10,000.'
  )
  const invalidDuration = t(
    'automations.limits.invalidDuration',
    'Enter a whole number of minutes between 1 and 1,440.'
  )
  if (!isValidOptionalUsdString(draft.maxRunCostUsd ?? '')) {
    errors.maxRunCostUsd = invalidCost
  }
  if (!isValidOptionalUsdString(draft.maxDailyCostUsd ?? '')) {
    errors.maxDailyCostUsd = invalidCost
  }
  if (!isValidOptionalDurationString(draft.maxRunDurationMinutes ?? '')) {
    errors.maxRunDurationMinutes = invalidDuration
  }
  return errors
}

export function hasInvalidAutomationLimitsDraft(
  draft: Partial<AutomationLimitsDraftFields>
): boolean {
  const errors = validateAutomationLimitsDraft(draft)
  return Boolean(errors.maxRunCostUsd || errors.maxDailyCostUsd || errors.maxRunDurationMinutes)
}

function parsePositiveFloat(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  const n = Number(trimmed)
  return Number.isFinite(n) && n > 0 && n <= MAX_AUTOMATION_COST_CAP_USD
    ? Math.round(n * 10_000) / 10_000
    : null
}

function parsePositiveInt(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return null
  }
  const n = Number(trimmed)
  return Number.isInteger(n) && n >= 1 && n <= MAX_AUTOMATION_RUN_DURATION_MINUTES ? n : null
}

export function buildAutomationLimitsCreateFields(
  draft: Partial<AutomationLimitsDraftFields>
): Pick<
  AutomationCreateInput,
  'maxRunCostUsd' | 'maxDailyCostUsd' | 'maxRunDurationMinutes' | 'preventOverlap'
> {
  const maxRunCostUsd = parsePositiveFloat(draft.maxRunCostUsd ?? '')
  const maxDailyCostUsd = parsePositiveFloat(draft.maxDailyCostUsd ?? '')
  const maxRunDurationMinutes = parsePositiveInt(draft.maxRunDurationMinutes ?? '')
  return {
    ...(maxRunCostUsd !== null ? { maxRunCostUsd } : {}),
    ...(maxDailyCostUsd !== null ? { maxDailyCostUsd } : {}),
    ...(maxRunDurationMinutes !== null ? { maxRunDurationMinutes } : {}),
    preventOverlap: draft.preventOverlap !== false
  }
}

export function buildAutomationLimitsUpdateFields(
  draft: Partial<AutomationLimitsDraftFields>,
  current: Automation | null
): Pick<
  AutomationUpdateInput,
  'maxRunCostUsd' | 'maxDailyCostUsd' | 'maxRunDurationMinutes' | 'preventOverlap'
> {
  const maxRunCostUsd = parsePositiveFloat(draft.maxRunCostUsd ?? '')
  const maxDailyCostUsd = parsePositiveFloat(draft.maxDailyCostUsd ?? '')
  const maxRunDurationMinutes = parsePositiveInt(draft.maxRunDurationMinutes ?? '')
  const preventOverlap = draft.preventOverlap !== false
  const currentRunCost = current?.maxRunCostUsd ?? null
  const currentDailyCost = current?.maxDailyCostUsd ?? null
  const currentDuration = current?.maxRunDurationMinutes ?? null
  const currentOverlap = current ? isAutomationOverlapPrevented(current) : true

  return {
    ...(maxRunCostUsd !== currentRunCost ? { maxRunCostUsd } : {}),
    ...(maxDailyCostUsd !== currentDailyCost ? { maxDailyCostUsd } : {}),
    ...(maxRunDurationMinutes !== currentDuration ? { maxRunDurationMinutes } : {}),
    ...(preventOverlap !== currentOverlap ? { preventOverlap } : {})
  }
}

export function hasCustomAutomationLimits(draft: Partial<AutomationLimitsDraftFields>): boolean {
  return (
    (draft.maxRunCostUsd ?? '').trim() !== '' ||
    (draft.maxDailyCostUsd ?? '').trim() !== '' ||
    (draft.maxRunDurationMinutes ?? '').trim() !== '' ||
    draft.preventOverlap === false
  )
}
