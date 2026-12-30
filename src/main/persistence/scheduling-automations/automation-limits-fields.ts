// Persistence normalization helpers for optional Automation safety limits (cost caps, duration, overlap).
import type {
  Automation,
  AutomationCreateInput,
  AutomationUpdateInput
} from '../../../shared/automations/automation-definition'
import {
  assertValidAutomationLimits,
  normalizeOptionalPositiveMinutes,
  normalizeOptionalPositiveUsd
} from '../../../shared/automations/automation-limits'

type StoredLimitFields = Pick<
  Automation,
  'maxRunCostUsd' | 'maxDailyCostUsd' | 'maxRunDurationMinutes' | 'preventOverlap'
>

export function storedAutomationLimitsForCreate(input: AutomationCreateInput): StoredLimitFields {
  assertValidAutomationLimits(input as unknown as Record<string, unknown>)
  const maxRunCostUsd = normalizeOptionalPositiveUsd(input.maxRunCostUsd)
  const maxDailyCostUsd = normalizeOptionalPositiveUsd(input.maxDailyCostUsd)
  const maxRunDurationMinutes = normalizeOptionalPositiveMinutes(input.maxRunDurationMinutes)
  return {
    ...(typeof maxRunCostUsd === 'number' ? { maxRunCostUsd } : {}),
    ...(typeof maxDailyCostUsd === 'number' ? { maxDailyCostUsd } : {}),
    ...(typeof maxRunDurationMinutes === 'number' ? { maxRunDurationMinutes } : {}),
    ...(typeof input.preventOverlap === 'boolean' ? { preventOverlap: input.preventOverlap } : {})
  }
}

export function applyAutomationLimitsPatch(
  target: Automation,
  updates: Partial<AutomationUpdateInput>
): void {
  assertValidAutomationLimits(updates as unknown as Record<string, unknown>)
  if (Object.hasOwn(updates, 'maxRunCostUsd')) {
    const normalized = normalizeOptionalPositiveUsd(updates.maxRunCostUsd)
    if (normalized === null) {
      delete target.maxRunCostUsd
    } else if (typeof normalized === 'number') {
      target.maxRunCostUsd = normalized
    }
  }
  if (Object.hasOwn(updates, 'maxDailyCostUsd')) {
    const normalized = normalizeOptionalPositiveUsd(updates.maxDailyCostUsd)
    if (normalized === null) {
      delete target.maxDailyCostUsd
    } else if (typeof normalized === 'number') {
      target.maxDailyCostUsd = normalized
    }
  }
  if (Object.hasOwn(updates, 'maxRunDurationMinutes')) {
    const normalized = normalizeOptionalPositiveMinutes(updates.maxRunDurationMinutes)
    if (normalized === null) {
      delete target.maxRunDurationMinutes
    } else if (typeof normalized === 'number') {
      target.maxRunDurationMinutes = normalized
    }
  }
  if (Object.hasOwn(updates, 'preventOverlap') && typeof updates.preventOverlap === 'boolean') {
    target.preventOverlap = updates.preventOverlap
  }
}
