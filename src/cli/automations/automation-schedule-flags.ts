// Multi-time schedule & trial flag parsing for `pelago automations create|edit`.
import type { AutomationSchedulePreset } from '../../shared/automations/automation-definition'
import { EVENT_ONLY_SCHEDULE } from '../../shared/automation-event-triggers'
import { canonicalAutomationSchedule } from '../../shared/automations/scheduling/automation-schedule-canonical-form'
import { combineAutomationSchedules } from '../../shared/automations/scheduling/automation-schedule-multi'
import { buildAutomationRrule } from '../../shared/automations/scheduling/automation-schedule-occurrences'
import { getAutomationScheduleInputError } from '../../shared/automations/scheduling/automation-schedule-parsing'
import { getRepeatedStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'
import { TRIGGER_REFUSAL_HINTS } from '../specs/automation-trigger-hints'

const PRESET_TRIGGERS = new Set<AutomationSchedulePreset>(['hourly', 'daily', 'weekdays', 'weekly'])
const SCHEDULE_MODIFIER_FLAGS = ['day', 'time'] as const

function getScheduleModifierFlag(flags: Map<string, string | boolean>): string | undefined {
  return SCHEDULE_MODIFIER_FLAGS.find((flag) => flags.has(flag))
}

function parseTimeValue(value: string): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) {
    throw new RuntimeClientError('invalid_argument', '--time must use HH:MM format')
  }
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new RuntimeClientError('invalid_argument', '--time must be a valid 24-hour time')
  }
  return { hour, minute }
}

function parseDayValue(raw: string): number {
  const trimmed = raw.trim()
  const day = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN
  if (!Number.isInteger(day) || day < 0 || day > 6) {
    throw new RuntimeClientError('invalid_argument', '--day must be an integer from 0 to 6')
  }
  return day
}

function validateSingleTriggerModifiers(
  flags: Map<string, string | boolean>,
  raw: string
): void {
  const isPreset = PRESET_TRIGGERS.has(raw as AutomationSchedulePreset)
  if (!isPreset) {
    if (flags.has('time')) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--time can only be used with preset automation triggers'
      )
    }
    if (flags.has('day')) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--day can only be used with the weekly automation preset'
      )
    }
    return
  }
  if (raw === 'hourly' && flags.has('time')) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--time cannot be used with the hourly automation preset; use a cron trigger such as "30 * * * *" to choose the minute'
    )
  }
  if (raw !== 'weekly' && flags.has('day')) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--day can only be used with the weekly automation preset'
    )
  }
}

export function getTrialFlag(flags: Map<string, string | boolean>): boolean {
  const raw = flags.get('trial')
  if (typeof raw === 'string') {
    throw new RuntimeClientError('invalid_argument', '--trial does not take a value')
  }
  return raw === true
}

export function getScheduleFlag(
  flags: Map<string, string | boolean>,
  { allowEventOnly = false }: { allowEventOnly?: boolean } = {}
): { rrule: string; dtstart: number } | undefined {
  const triggers = getRepeatedStringFlag(flags, 'trigger')
  const schedules = getRepeatedStringFlag(flags, 'schedule')
  if (triggers.length > 0 && schedules.length > 0) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Use either --trigger or --schedule, not both.'
    )
  }
  const rawList = triggers.length > 0 ? triggers : schedules
  if (rawList.length === 0) {
    const modifier = getScheduleModifierFlag(flags)
    if (modifier) {
      throw new RuntimeClientError(
        'invalid_argument',
        `--${modifier} requires --trigger or --schedule`
      )
    }
    return undefined
  }
  if (allowEventOnly && rawList.length === 1 && rawList[0] === 'none') {
    if (getScheduleModifierFlag(flags)) {
      throw new RuntimeClientError('invalid_argument', '--time and --day need a schedule')
    }
    return { ...EVENT_ONLY_SCHEDULE }
  }
  if (rawList.includes('manual')) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Manual-only automations are not supported yet. Create a scheduled automation with --disabled and run it with `pelago automations run <id>` when needed.'
    )
  }

  const timeValues = getRepeatedStringFlag(flags, 'time')
  if (flags.has('time') && timeValues.length === 0) {
    throw new RuntimeClientError('invalid_argument', '--time must use HH:MM format')
  }
  const dayValues = getRepeatedStringFlag(flags, 'day')
  if (flags.has('day') && dayValues.length === 0) {
    throw new RuntimeClientError('invalid_argument', '--day must be an integer from 0 to 6')
  }
  const parsedTimes = timeValues.map(parseTimeValue)
  const parsedDays = dayValues.map(parseDayValue)

  const builtRules: string[] = []
  if (rawList.length === 1) {
    const raw = rawList[0]!
    validateSingleTriggerModifiers(flags, raw)
    if (PRESET_TRIGGERS.has(raw as AutomationSchedulePreset)) {
      const preset = raw as Exclude<AutomationSchedulePreset, 'custom'>
      const timesToBuild =
        preset === 'hourly'
          ? [{ hour: 0, minute: 0 }]
          : parsedTimes.length > 0
            ? parsedTimes
            : [{ hour: 9, minute: 0 }]
      const daysToBuild =
        preset === 'weekly' ? (parsedDays.length > 0 ? parsedDays : [1]) : [1]
      for (const dayOfWeek of daysToBuild) {
        for (const { hour, minute } of timesToBuild) {
          builtRules.push(buildAutomationRrule({ preset, hour, minute, dayOfWeek }))
        }
      }
    } else {
      builtRules.push(raw)
    }
  } else {
    const anyPreset = rawList.some((entry) => PRESET_TRIGGERS.has(entry as AutomationSchedulePreset))
    if (!anyPreset && (flags.has('time') || flags.has('day'))) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--time and --day can only be used with preset automation triggers'
      )
    }
    if (parsedTimes.length > 0) {
      if (parsedTimes.length !== rawList.length) {
        throw new RuntimeClientError(
          'invalid_argument',
          'When repeating --trigger with --time, pass one --time per --trigger or repeat --time with a single preset --trigger.'
        )
      }
      for (const raw of rawList) {
        if (!PRESET_TRIGGERS.has(raw as AutomationSchedulePreset)) {
          throw new RuntimeClientError(
            'invalid_argument',
            '--time can only be used with preset automation triggers'
          )
        }
        if (raw === 'hourly') {
          throw new RuntimeClientError(
            'invalid_argument',
            '--time cannot be used with the hourly automation preset; use a cron trigger such as "30 * * * *" to choose the minute'
          )
        }
      }
    }
    if (parsedDays.length > 0) {
      if (!rawList.some((raw) => raw === 'weekly')) {
        throw new RuntimeClientError(
          'invalid_argument',
          '--day can only be used with the weekly automation preset'
        )
      }
      if (parsedDays.length > 1) {
        if (parsedDays.length !== rawList.length) {
          throw new RuntimeClientError(
            'invalid_argument',
            'When repeating --trigger with --day, pass one --day per weekly trigger.'
          )
        }
        if (rawList.some((raw) => raw !== 'weekly')) {
          throw new RuntimeClientError(
            'invalid_argument',
            '--day can only be used with the weekly automation preset'
          )
        }
      }
    }
    rawList.forEach((raw, idx) => {
      if (PRESET_TRIGGERS.has(raw as AutomationSchedulePreset)) {
        const preset = raw as Exclude<AutomationSchedulePreset, 'custom'>
        const time =
          preset === 'hourly' ? { hour: 0, minute: 0 } : (parsedTimes[idx] ?? { hour: 9, minute: 0 })
        const dayOfWeek = preset === 'weekly' ? (parsedDays[idx] ?? parsedDays[0] ?? 1) : 1
        builtRules.push(buildAutomationRrule({ preset, hour: time.hour, minute: time.minute, dayOfWeek }))
      } else {
        builtRules.push(raw)
      }
    })
  }

  let rrule: string
  try {
    rrule =
      builtRules.length === 1
        ? canonicalAutomationSchedule(builtRules[0]!)
        : combineAutomationSchedules(builtRules)
  } catch (error) {
    throw new RuntimeClientError(
      'invalid_argument',
      error instanceof Error ? error.message : String(error)
    )
  }
  const label = `Invalid automation trigger: ${rawList.join(' | ')}.`
  const scheduleError = getAutomationScheduleInputError(rrule, label, TRIGGER_REFUSAL_HINTS)
  if (scheduleError) {
    throw new RuntimeClientError('invalid_argument', scheduleError)
  }
  return { rrule, dtstart: Date.now() }
}
