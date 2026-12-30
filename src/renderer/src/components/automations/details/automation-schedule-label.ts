import {
  describeAutomationSchedule,
  formatAutomationScheduleTime,
  type AutomationScheduleDescriptor,
  type SingleAutomationScheduleDescriptor
} from '../../../../../shared/automations/scheduling/automation-schedules'
import {
  groupAutomationScheduleEntries,
  MULTI_SCHEDULE_COLLAPSE_THRESHOLD,
  type GroupedScheduleClause
} from '../../../../../shared/automations/scheduling/automation-schedule-groups'
import { getIntlLocale, translate } from '@/i18n/i18n'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type { Translate } from '@/i18n/use-translate'
import { getUiWeekdayNames } from '@/i18n/weekday-names'

const CLOCK = { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' } as const

/** The clock as the interface language writes it. English is spoken where 9:00 PM and 21:00 are both
 *  usual, so there the computer's region decides. */
export function formatUiScheduleTime(
  hour: number,
  minute: number,
  intlLocale: string = getIntlLocale()
): string {
  return intlLocale.startsWith('en')
    ? formatAutomationScheduleTime(hour, minute)
    : uiDateTimeFormat(CLOCK, intlLocale).format(Date.UTC(2000, 0, 1, hour, minute))
}

function formatSingleDescriptor(
  descriptor: SingleAutomationScheduleDescriptor,
  t: Translate,
  intlLocale?: string
): string {
  if (descriptor.kind === 'invalid') {
    return t('auto.components.automations.automation.schedule.label.086a5a9fe2', 'Invalid schedule')
  }
  if (descriptor.kind === 'custom') {
    if (descriptor.expression) {
      return descriptor.expression
    }
    return t('auto.components.automations.automation.schedule.label.ba20c92073', 'Custom schedule')
  }
  if (descriptor.kind === 'hourly') {
    return t(
      'auto.components.automations.automation.schedule.label.a95afb7483',
      'Hourly at :{{minute}}',
      { minute: String(descriptor.minute).padStart(2, '0') }
    )
  }
  const time = formatUiScheduleTime(descriptor.hour, descriptor.minute, intlLocale)
  if (descriptor.kind === 'daily') {
    return t(
      'auto.components.automations.automation.schedule.label.280ccd2701',
      'Daily at {{time}}',
      { time }
    )
  }
  if (descriptor.kind === 'weekdays') {
    return t(
      'auto.components.automations.automation.schedule.label.3f1422adc1',
      'Weekdays at {{time}}',
      { time }
    )
  }
  return t(
    'auto.components.automations.automation.schedule.label.cc71e252ba',
    '{{day}}s at {{time}}',
    { day: getUiWeekdayNames(intlLocale)[descriptor.dayOfWeek], time }
  )
}

function formatGroupedClause(
  clause: GroupedScheduleClause,
  t: Translate,
  intlLocale?: string
): string {
  const timeSep = t('automations.multiSchedule.timeSeparator', ', ')
  if (clause.kind === 'daily') {
    const times = clause.times.map((tm) => formatUiScheduleTime(tm.hour, tm.minute, intlLocale)).join(timeSep)
    return t('automations.multiSchedule.dailyTimes', 'Daily {{times}}', { times })
  }
  if (clause.kind === 'weekdays') {
    const times = clause.times.map((tm) => formatUiScheduleTime(tm.hour, tm.minute, intlLocale)).join(timeSep)
    return t('automations.multiSchedule.weekdaysTimes', 'Weekdays {{times}}', { times })
  }
  if (clause.kind === 'weekly') {
    const day = getUiWeekdayNames(intlLocale)[clause.dayOfWeek]
    const times = clause.times.map((tm) => formatUiScheduleTime(tm.hour, tm.minute, intlLocale)).join(timeSep)
    return t('automations.multiSchedule.weeklyTimes', '{{day}} {{times}}', { day, times })
  }
  if (clause.kind === 'hourly') {
    const minutes = clause.minutes.map((m) => `:${String(m).padStart(2, '0')}`).join(timeSep)
    return t('automations.multiSchedule.hourlyMinutes', 'Hourly at {{minutes}}', { minutes })
  }
  if (clause.kind === 'custom') {
    return (
      clause.expression ||
      t('auto.components.automations.automation.schedule.label.ba20c92073', 'Custom schedule')
    )
  }
  return t('auto.components.automations.automation.schedule.label.086a5a9fe2', 'Invalid schedule')
}

function formatCollapsedMultiLabel(
  clauses: readonly GroupedScheduleClause[],
  totalCount: number,
  t: Translate,
  intlLocale?: string
): string {
  if (clauses.length === 1) {
    const only = clauses[0]!
    if (only.kind === 'daily') {
      return t('automations.multiSchedule.dailyCount', 'Daily, {{count}} times', { count: totalCount })
    }
    if (only.kind === 'weekdays') {
      return t('automations.multiSchedule.weekdaysCount', 'Weekdays, {{count}} times', { count: totalCount })
    }
    if (only.kind === 'weekly') {
      return t('automations.multiSchedule.weeklyCount', '{{day}}, {{count}} times', {
        day: getUiWeekdayNames(intlLocale)[only.dayOfWeek],
        count: totalCount
      })
    }
    if (only.kind === 'hourly') {
      return t('automations.multiSchedule.hourlyCount', 'Hourly, {{count}} times', { count: totalCount })
    }
  }
  return t('automations.multiSchedule.totalCount', '{{count}} scheduled times', { count: totalCount })
}

/** Translate whole schedule sentences for locale grammar; the shared English formatter also serves the CLI. */
export function formatUiAutomationScheduleDescriptor(
  descriptor: AutomationScheduleDescriptor,
  t: Translate = translate,
  intlLocale?: string
): string {
  if (descriptor.kind !== 'multi') {
    return formatSingleDescriptor(descriptor, t, intlLocale)
  }
  const clauses = groupAutomationScheduleEntries(descriptor.entries)
  if (descriptor.entries.length > MULTI_SCHEDULE_COLLAPSE_THRESHOLD) {
    return formatCollapsedMultiLabel(clauses, descriptor.entries.length, t, intlLocale)
  }
  const clauseSep = t('automations.multiSchedule.clauseSeparator', '; ')
  return clauses.map((clause) => formatGroupedClause(clause, t, intlLocale)).join(clauseSep)
}

export type UiAutomationScheduleSummary = {
  label: string
  expandable: boolean
  expandedClauses: string[]
}

/** Returns compact label plus expanded clause list when a task has more than 4 scheduled times. */
export function formatUiAutomationScheduleSummary(
  scheduleExpression: string,
  t: Translate = translate,
  intlLocale?: string
): UiAutomationScheduleSummary {
  const descriptor = describeAutomationSchedule(scheduleExpression)
  const label = formatUiAutomationScheduleDescriptor(descriptor, t, intlLocale)
  if (descriptor.kind !== 'multi' || descriptor.entries.length <= MULTI_SCHEDULE_COLLAPSE_THRESHOLD) {
    return { label, expandable: false, expandedClauses: [] }
  }
  const clauses = groupAutomationScheduleEntries(descriptor.entries)
  return {
    label,
    expandable: true,
    expandedClauses: clauses.map((clause) => formatGroupedClause(clause, t, intlLocale))
  }
}

/** Convenience wrapper for callers that hold the raw cron/RRULE expression. */
export function formatUiAutomationSchedule(
  scheduleExpression: string,
  t?: Translate,
  intlLocale?: string
): string {
  return formatUiAutomationScheduleDescriptor(
    describeAutomationSchedule(scheduleExpression),
    t,
    intlLocale
  )
}
