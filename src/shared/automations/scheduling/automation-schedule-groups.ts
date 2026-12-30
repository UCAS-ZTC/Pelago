// Groups multi-schedule descriptors by cadence for compact human-readable CLI and UI formatting.
import type { SingleAutomationScheduleDescriptor } from './automation-schedules'

export const MULTI_SCHEDULE_COLLAPSE_THRESHOLD = 4

export type GroupedScheduleClause =
  | { kind: 'daily'; times: { hour: number; minute: number }[] }
  | { kind: 'weekdays'; times: { hour: number; minute: number }[] }
  | { kind: 'weekly'; dayOfWeek: number; times: { hour: number; minute: number }[] }
  | { kind: 'hourly'; minutes: number[] }
  | { kind: 'custom'; expression?: string }
  | { kind: 'invalid' }

/** Groups multi-schedule descriptors by cadence so UI and CLI render compact human phrases. */
export function groupAutomationScheduleEntries(
  entries: readonly SingleAutomationScheduleDescriptor[]
): GroupedScheduleClause[] {
  const clauses: GroupedScheduleClause[] = []
  let daily: Extract<GroupedScheduleClause, { kind: 'daily' }> | null = null
  let weekdays: Extract<GroupedScheduleClause, { kind: 'weekdays' }> | null = null
  const weekly = new Map<number, Extract<GroupedScheduleClause, { kind: 'weekly' }>>()
  let hourly: Extract<GroupedScheduleClause, { kind: 'hourly' }> | null = null

  for (const entry of entries) {
    if (entry.kind === 'daily') {
      if (!daily) {
        daily = { kind: 'daily', times: [] }
        clauses.push(daily)
      }
      daily.times.push({ hour: entry.hour, minute: entry.minute })
    } else if (entry.kind === 'weekdays') {
      if (!weekdays) {
        weekdays = { kind: 'weekdays', times: [] }
        clauses.push(weekdays)
      }
      weekdays.times.push({ hour: entry.hour, minute: entry.minute })
    } else if (entry.kind === 'weekly') {
      let clause = weekly.get(entry.dayOfWeek)
      if (!clause) {
        clause = { kind: 'weekly', dayOfWeek: entry.dayOfWeek, times: [] }
        weekly.set(entry.dayOfWeek, clause)
        clauses.push(clause)
      }
      clause.times.push({ hour: entry.hour, minute: entry.minute })
    } else if (entry.kind === 'hourly') {
      if (!hourly) {
        hourly = { kind: 'hourly', minutes: [] }
        clauses.push(hourly)
      }
      hourly.minutes.push(entry.minute)
    } else if (entry.kind === 'custom') {
      clauses.push({ kind: 'custom', expression: entry.expression })
    } else {
      clauses.push({ kind: 'invalid' })
    }
  }
  return clauses
}
