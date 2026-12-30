import {
  canonicalMultiAutomationSchedule,
  isMultiAutomationSchedule,
  normalizeSingleScheduleCase
} from './automation-schedule-multi'

/** The form parsed, sent and stored: RRULE keywords are case-insensitive ASCII (RFC 5545 §3.3.10), and older parsers match only uppercase. Multi-time schedules normalize to ` | `-joined 5-field crons. */
export function canonicalAutomationSchedule(schedule: string): string {
  return isMultiAutomationSchedule(schedule)
    ? canonicalMultiAutomationSchedule(schedule)
    : normalizeSingleScheduleCase(schedule)
}
