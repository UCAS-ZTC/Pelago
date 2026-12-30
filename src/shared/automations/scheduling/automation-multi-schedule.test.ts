// Unit tests for multi-time scheduled automations (Items 1-4):
// 1..24 rules, canonical uniqueness, single-rule legacy preservation, same-minute dedupe,
// DST/timezone handling, catch-up earlier-missed counting, legacy parser fail-closed safety,
// and grouped human-readable descriptions.
import { describe, expect, it } from 'vitest'
import { canonicalAutomationSchedule } from './automation-schedule-canonical-form'
import { exceedsMaxRunsPerHour } from './automation-schedule-frequency'
import {
  combineAutomationSchedules,
  isMultiAutomationSchedule,
  MAX_AUTOMATION_SCHEDULE_RULES,
  splitAutomationScheduleRules
} from './automation-schedule-multi'
import {
  countAutomationOccurrencesBefore,
  latestAutomationOccurrenceAtOrBefore,
  nextAutomationOccurrenceAfter
} from './automation-schedule-occurrences'
import {
  getAutomationScheduleInputError,
  isValidAutomationSchedule,
  parseSchedule
} from './automation-schedule-parsing'
import {
  automationScheduleSpreadMs,
  MAX_SCHEDULE_SPREAD_MS
} from './automation-schedule-spread'
import {
  describeAutomationSchedule,
  formatAutomationSchedule,
  formatAutomationScheduleTime
} from './automation-schedules'

describe('multi-time schedules: canonical form, bounds, and legacy preservation', () => {
  it('keeps single-rule legacy schedules byte-for-byte unchanged', () => {
    const legacy = [
      'FREQ=DAILY;BYHOUR=9;BYMINUTE=30',
      'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0',
      'FREQ=HOURLY;BYMINUTE=15',
      '0 9 * * 1-5'
    ]
    for (const rule of legacy) {
      expect(isMultiAutomationSchedule(rule)).toBe(false)
      expect(canonicalAutomationSchedule(rule)).toBe(rule)
      expect(isValidAutomationSchedule(rule)).toBe(true)
    }
  })

  it('supports 1 to 24 time entries and refuses 25 or empty segments', () => {
    const twentyFour = Array.from({ length: MAX_AUTOMATION_SCHEDULE_RULES }, (_, h) => `0 ${h} * * *`)
    const combined24 = combineAutomationSchedules(twentyFour)
    expect(splitAutomationScheduleRules(combined24)).toHaveLength(24)
    expect(isValidAutomationSchedule(combined24)).toBe(true)
    expect(getAutomationScheduleInputError(combined24, 'bad')).toBeNull()

    const twentyFive = [...twentyFour, '30 23 * * *']
    expect(() => combineAutomationSchedules(twentyFive)).toThrow(/24/)
    expect(isValidAutomationSchedule(twentyFive.join(' | '))).toBe(false)
    expect(isValidAutomationSchedule('30 9 * * * | ')).toBe(false)
    expect(isValidAutomationSchedule(' | 30 9 * * *')).toBe(false)
  })

  it('produces one unique canonical representation regardless of input order or RRULE vs cron form', () => {
    const fromRrules = combineAutomationSchedules([
      'FREQ=DAILY;BYHOUR=18;BYMINUTE=45',
      'FREQ=DAILY;BYHOUR=9;BYMINUTE=30',
      'FREQ=DAILY;BYHOUR=12;BYMINUTE=0'
    ])
    const fromCronsReversed = canonicalAutomationSchedule('0 12 * * * | 45 18 * * * | 30 9 * * *')
    const withDuplicate = combineAutomationSchedules([
      '30 9 * * *',
      'FREQ=DAILY;BYHOUR=9;BYMINUTE=30',
      '0 12 * * *',
      '45 18 * * *'
    ])
    expect(fromRrules).toBe('30 9 * * * | 0 12 * * * | 45 18 * * *')
    expect(fromCronsReversed).toBe(fromRrules)
    expect(withDuplicate).toBe(fromRrules)
  })

  it('fails closed on older single-rule parsers (zero "=" signs and >=11 whitespace tokens)', () => {
    // Legacy Pelago/Orca parseSchedule checks `trimmed.includes("=")` (splitting RRULE on `;`
    // and silently overwriting earlier BYHOUR/BYMINUTE), otherwise splits on whitespace and
    // throws `Cron schedule must have five fields.` when fields.length !== 5.
    const multi = combineAutomationSchedules([
      'FREQ=DAILY;BYHOUR=9;BYMINUTE=30',
      'FREQ=WEEKLY;BYDAY=SA;BYHOUR=10;BYMINUTE=0'
    ])
    expect(multi.includes('=')).toBe(false)
    expect(multi.trim().split(/\s+/).length).toBeGreaterThan(5)

    const legacyParse = (raw: string): void => {
      const trimmed = raw.trim()
      if (trimmed.includes('=')) {
        // Legacy RRULE branch would silently run wrong! Must NEVER be entered for multi-rule.
        return
      }
      if (trimmed.split(/\s+/).length !== 5) {
        throw new Error('Cron schedule must have five fields.')
      }
    }
    expect(() => legacyParse(multi)).toThrow('Cron schedule must have five fields.')

    // Unrecognized future expressions also fail closed in current parseSchedule.
    expect(() => parseSchedule('FUTURE_V2::EVERY_90M')).toThrow()
    expect(isValidAutomationSchedule('FUTURE_V2::EVERY_90M')).toBe(false)
  })
})

describe('multi-time schedules: occurrences, same-minute dedupe, catch-up counting, and DST', () => {
  it('deduplicates two rules landing on the exact same minute into a single occurrence', () => {
    // Daily 09:00 AND Weekdays 09:00 both land on Monday 2026-06-01 09:00 UTC.
    const rrule = combineAutomationSchedules(['0 9 * * *', '0 9 * * 1-5'])
    const tz = 'UTC'
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const first = nextAutomationOccurrenceAfter(rrule, dtstart, Date.UTC(2026, 5, 1, 8, 0), tz)
    expect(first).toBe(Date.UTC(2026, 5, 1, 9, 0))
    const second = nextAutomationOccurrenceAfter(rrule, dtstart, first!, tz)
    // Next occurrence must be Tuesday 09:00, NOT Monday 09:00 a second time.
    expect(second).toBe(Date.UTC(2026, 5, 2, 9, 0))
  })

  it('picks the latest occurrence at or before now and counts all earlier missed occurrences', () => {
    const rrule = combineAutomationSchedules(['30 9 * * *', '0 12 * * *', '45 18 * * *'])
    const tz = 'UTC'
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const reopenedAt = Date.UTC(2026, 5, 1, 19, 0)

    const latest = latestAutomationOccurrenceAtOrBefore(rrule, dtstart, reopenedAt, tz)
    expect(latest).toBe(Date.UTC(2026, 5, 1, 18, 45))

    const earlierMissed = countAutomationOccurrencesBefore(
      rrule,
      dtstart,
      Date.UTC(2026, 5, 1, 9, 0),
      latest!,
      tz
    )
    // Both 09:30 and 12:00 were missed before 18:45.
    expect(earlierMissed).toBe(2)
  })

  it('respects DST transitions and computes bounded spread across multi-rule schedules', () => {
    // America/New_York springs forward on 2026-03-08 (02:00 -> 03:00).
    const rrule = combineAutomationSchedules(['30 1 * * *', '30 3 * * *'])
    const tz = 'America/New_York'
    const dtstart = Date.UTC(2026, 2, 8, 5, 0) // 00:00 EST
    const first = nextAutomationOccurrenceAfter(rrule, dtstart, dtstart, tz)
    // 01:30 EST = 06:30 UTC
    expect(first).toBe(Date.UTC(2026, 2, 8, 6, 30))
    const second = nextAutomationOccurrenceAfter(rrule, dtstart, first!, tz)
    // 03:30 EDT = 07:30 UTC
    expect(second).toBe(Date.UTC(2026, 2, 8, 7, 30))

    const spread = automationScheduleSpreadMs({ id: 'auto-multi', rrule, dtstart }, second!, tz)
    expect(spread).toBeGreaterThanOrEqual(0)
    expect(spread).toBeLessThanOrEqual(MAX_SCHEDULE_SPREAD_MS)
  })
})

describe('multi-time schedules: human-readable grouping and >4 summary', () => {
  it('formats same-cadence, mixed-cadence, and >4-time schedules cleanly', () => {
    const daily3 = combineAutomationSchedules(['30 9 * * *', '0 12 * * *', '45 18 * * *'])
    expect(describeAutomationSchedule(daily3).kind).toBe('multi')
    expect(formatAutomationSchedule(daily3)).toBe(
      `Daily at ${formatAutomationScheduleTime(9, 30)}, ${formatAutomationScheduleTime(12, 0)}, ${formatAutomationScheduleTime(18, 45)}`
    )

    const mixed = combineAutomationSchedules(['0 9 * * 1-5', '0 10 * * 6'])
    expect(formatAutomationSchedule(mixed)).toBe(
      `Weekdays at ${formatAutomationScheduleTime(9, 0)}; Saturdays at ${formatAutomationScheduleTime(10, 0)}`
    )

    const daily10 = combineAutomationSchedules(
      Array.from({ length: 10 }, (_, idx) => `0 ${8 + idx} * * *`)
    )
    expect(formatAutomationSchedule(daily10)).toBe('Daily, 10 times')
  })
})

describe('schedules as employees write them', () => {
  it('reads a cron label in front of the five fields', () => {
    expect(canonicalAutomationSchedule('cron:30 9 * * *')).toBe('30 9 * * *')
    expect(combineAutomationSchedules(['cron: 30 9 * * *', '0 12 * * *'])).toBe('30 9 * * * | 0 12 * * *')
    expect(exceedsMaxRunsPerHour('cron:30 9 * * *')).toBe(false)
    expect(exceedsMaxRunsPerHour('cron:*/5 * * * *')).toBe(true)
  })

  it('does not call a time nobody can read a frequent one', () => {
    expect(exceedsMaxRunsPerHour('every morning at nine thirty')).toBe(false)
    expect(isValidAutomationSchedule('cron:nine thirty')).toBe(false)
  })
})
