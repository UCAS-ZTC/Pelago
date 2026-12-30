import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { hasAutomationSchedule } from '../../../../../shared/automation-event-triggers'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import { formatAutomationNextRun } from '../automation-page-parts'
import { shownNextRunAt } from '../../../../../shared/automations/scheduling/automation-schedule-spread'

const LONG_DUE_MS = 2 * 60_000

/** An events-only automation has no next run, only the schedule no Orca reaches. */
export function automationNextRunLabel(
  automation: Automation,
  now: number,
  t: Translate = translate,
  intlLocale?: string
): string {
  if (!hasAutomationSchedule(automation)) {
    return t('automations.botEvents.nextRun', 'Runs on events')
  }
  const at = shownNextRunAt(automation.nextRunAt, now)
  // A due run starts within a minute. What stays due waits for all automatic runs to be resumed, or for its host:
  // "6 minutes ago" would say nothing about the next run.
  return at < now - LONG_DUE_MS ? '\u2013' : formatAutomationNextRun(at, now, t, intlLocale)
}
