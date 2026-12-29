import {
  describeAutomationSchedule,
  formatAutomationScheduleTime,
  type AutomationScheduleDescriptor
} from '../../../../../shared/automations/scheduling/automation-schedules'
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

/** Translate whole schedule sentences for locale grammar; the shared English formatter also serves the CLI. */
export function formatUiAutomationScheduleDescriptor(
  descriptor: AutomationScheduleDescriptor,
  t: Translate = translate,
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
