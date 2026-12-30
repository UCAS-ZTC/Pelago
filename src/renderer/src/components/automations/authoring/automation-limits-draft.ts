// Pure draft <-> persistence conversion helpers for automation cost/duration/overlap limits.
import type {
  Automation,
  AutomationCreateInput,
  AutomationUpdateInput
} from '../../../../../shared/automations/automation-definition'
import { isAutomationOverlapPrevented } from '../../../../../shared/automations/automation-limits'

export type AutomationLimitsDraftFields = {
  maxRunCostUsd: string
  maxDailyCostUsd: string
  maxRunDurationMinutes: string
  preventOverlap: boolean
}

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

function parsePositiveFloat(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  const n = Number(trimmed)
  return Number.isFinite(n) && n > 0 ? Math.round(n * 10_000) / 10_000 : null
}

function parsePositiveInt(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  const n = Number(trimmed)
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.round(n)) : null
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
