// Shared schedule parsing, trial state builders, and duplicate merge suggestion helpers
// used by both RPC (`automation.create`/`automation.update`) and Pelago Direct native tools.
import { EVENT_ONLY_SCHEDULE } from '../../shared/automation-event-triggers'
import type { AutomationOnce } from '../../shared/automation-once'
import type {
  Automation,
  AutomationSchedulePreset,
  AutomationTrialPendingChanges,
  AutomationTrialState,
  AutomationUpdateInput
} from '../../shared/automations/automation-definition'
import {
  findMatchingAutomationForMergeSuggestion,
  type AutomationMergeSuggestion
} from '../../shared/automations/automation-duplicates'
import { canonicalAutomationSchedule } from '../../shared/automations/scheduling/automation-schedule-canonical-form'
import { combineAutomationSchedules } from '../../shared/automations/scheduling/automation-schedule-multi'
import { buildAutomationRrule } from '../../shared/automations/scheduling/automation-schedule-occurrences'
import { getAutomationScheduleInputError } from '../../shared/automations/scheduling/automation-schedule-parsing'
import { hasImpossibleLeadingDate } from '../../shared/validation/calendar-date'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  findLatestRealEventForAutomation,
  isEventOnlyAutomation,
  NO_REAL_EVENT_FOR_TRIAL_ERROR
} from './automation-trial'

const PRESET_TRIGGERS = new Set<AutomationSchedulePreset>(['hourly', 'daily', 'weekdays', 'weekly'])

export type EmployeeAutomationScheduleInput = {
  trigger?: string
  triggers?: readonly string[]
  times?: readonly string[]
  day?: number
  once?: boolean
  by?: string
  inDuration?: string
}

function parseClockTime(raw: string): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim())
  if (!match) {
    throw new Error(`Time "${raw}" must use HH:MM format.`)
  }
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new Error(`Time "${raw}" must be a valid 24-hour time.`)
  }
  return { hour, minute }
}

function parseRelativeDurationMs(raw: string): number {
  const trimmed = raw.trim().toLowerCase()
  const match = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?$/.exec(trimmed)
  if (!match || trimmed.length === 0) {
    throw new Error('Duration "in" must look like 10m, 2h, or 1h30m.')
  }
  const ms =
    (Number(match[1] ?? 0) * 24 * 60 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0)) * 60_000
  if (!Number.isFinite(ms) || ms <= 0 || ms > 365 * 24 * 60 * 60 * 1000) {
    throw new Error('Duration "in" must be between 1 minute and 1 year.')
  }
  return ms
}

function parseOnceSpec(input: EmployeeAutomationScheduleInput): AutomationOnce | undefined {
  if (!input.once && !input.by && !input.inDuration) {
    return undefined
  }
  if (!input.once) {
    throw new Error('Arguments "by" and "in" require once: true.')
  }
  if (input.by && input.inDuration) {
    throw new Error('Use either "by" or "in", not both.')
  }
  if (input.inDuration) {
    return { by: Date.now() + parseRelativeDurationMs(input.inDuration) }
  }
  if (!input.by) {
    throw new Error('One-time reminders require "in" or "by".')
  }
  const by = hasImpossibleLeadingDate(input.by) ? Number.NaN : Date.parse(input.by)
  if (!Number.isFinite(by) || by <= Date.now()) {
    throw new Error('Argument "by" must be a valid future ISO timestamp.')
  }
  return { by }
}

/** Resolves single or multi-time schedule arguments into a canonical rrule + dtstart. */
export function parseEmployeeScheduleArgs(
  input: EmployeeAutomationScheduleInput,
  { required }: { required: boolean }
): { rrule: string; dtstart: number; once?: AutomationOnce } | undefined {
  const once = parseOnceSpec(input)
  const rawTriggers = [...(input.trigger ? [input.trigger] : []), ...(input.triggers ?? [])]
    .map((entry) => entry.trim())
    .filter(Boolean)
  const times = (input.times ?? []).map((entry) => entry.trim()).filter(Boolean)

  if (once) {
    if (rawTriggers.length > 0 || times.length > 0) {
      throw new Error('A one-time reminder cannot also have a recurring trigger or times.')
    }
    return { ...EVENT_ONLY_SCHEDULE, once }
  }
  if (rawTriggers.length === 0) {
    if (times.length > 0) {
      rawTriggers.push('daily')
    } else if (required) {
      throw new Error('Provide "trigger", "triggers", "times", or once: true.')
    } else {
      return undefined
    }
  }

  const dayOfWeek = input.day ?? 1
  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
    throw new Error('Argument "day" must be an integer from 0 (Sun) to 6 (Sat).')
  }

  const rules: string[] = []
  if (rawTriggers.length === 1 && PRESET_TRIGGERS.has(rawTriggers[0] as AutomationSchedulePreset)) {
    const preset = rawTriggers[0] as Exclude<AutomationSchedulePreset, 'custom'>
    if (preset === 'hourly') {
      if (times.length > 0) {
        throw new Error('Preset "hourly" cannot be combined with "times"; use cron triggers instead.')
      }
      rules.push(buildAutomationRrule({ preset, hour: 0, minute: 0, dayOfWeek }))
    } else if (times.length === 0) {
      rules.push(buildAutomationRrule({ preset, hour: 9, minute: 0, dayOfWeek }))
    } else {
      for (const clock of times) {
        const { hour, minute } = parseClockTime(clock)
        rules.push(buildAutomationRrule({ preset, hour, minute, dayOfWeek }))
      }
    }
  } else {
    if (times.length > 0 && times.length !== rawTriggers.length) {
      throw new Error(
        'When passing multiple triggers with "times", provide one time per trigger or use cron/RRULE strings.'
      )
    }
    rawTriggers.forEach((raw, idx) => {
      if (PRESET_TRIGGERS.has(raw as AutomationSchedulePreset)) {
        const preset = raw as Exclude<AutomationSchedulePreset, 'custom'>
        const { hour, minute } =
          preset === 'hourly'
            ? { hour: 0, minute: 0 }
            : times[idx]
              ? parseClockTime(times[idx]!)
              : { hour: 9, minute: 0 }
        rules.push(buildAutomationRrule({ preset, hour, minute, dayOfWeek }))
      } else {
        rules.push(raw)
      }
    })
  }

  const combined =
    rules.length === 1 ? canonicalAutomationSchedule(rules[0]!) : combineAutomationSchedules(rules)
  const error = getAutomationScheduleInputError(combined, 'Invalid automation schedule.')
  if (error) {
    throw new Error(error)
  }
  return { rrule: combined, dtstart: Date.now() }
}

/** Pre-flight guard before creating or staging a trial (blocks `once` and event-only with no real event). */
export function assertTrialPreconditions(
  runtime: Pick<OrcaRuntimeService, 'listAutomations' | 'listAutomationRuns'>,
  effective: Pick<Automation, 'dtstart' | 'rrule' | 'on' | 'once' | 'bot'> & { id?: string }
): void {
  if (effective.once) {
    throw new Error('One-time reminders cannot be trialed before going live.')
  }
  if (isEventOnlyAutomation(effective) && !findLatestRealEventForAutomation(runtime, effective)) {
    throw new Error(NO_REAL_EVENT_FOR_TRIAL_ERROR)
  }
}

export function buildNewTrialState(
  originSessionId: string | undefined,
  existingCreatedAt?: number
): AutomationTrialState {
  const now = Date.now()
  return {
    kind: 'new',
    status: 'running',
    originSessionId: originSessionId ?? null,
    createdAt: existingCreatedAt ?? now,
    updatedAt: now
  }
}

export function buildEditTrialState(
  pendingChanges: AutomationTrialPendingChanges,
  originSessionId: string | undefined
): AutomationTrialState {
  const now = Date.now()
  return {
    kind: 'edit',
    status: 'running',
    pendingChanges,
    originSessionId: originSessionId ?? null,
    createdAt: now,
    updatedAt: now
  }
}

export function shouldClearTrialOnNormalUpdate(
  current: Pick<Automation, 'trial'>,
  updates: Partial<AutomationUpdateInput>
): boolean {
  if (!current.trial) {
    return false
  }
  return (
    updates.enabled === true ||
    current.trial.kind === 'edit' ||
    updates.prompt !== undefined ||
    updates.rrule !== undefined ||
    updates.on !== undefined
  )
}

export function buildCreateMergeSuggestion(
  runtime: Pick<OrcaRuntimeService, 'listAutomations'>,
  created: Automation
): AutomationMergeSuggestion | undefined {
  try {
    return findMatchingAutomationForMergeSuggestion(runtime.listAutomations(), created) ?? undefined
  } catch {
    return undefined
  }
}
