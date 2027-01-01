// What one event or reminder that was kept while automatic runs were stopped is about, so that two can be told apart.
import type { Translate } from '@/i18n/use-translate'
import type { EmergencyStopHeldItemSummary } from '../../../../../shared/automations/automation-emergency-stop'
import { reportCorrectionTime } from '../../../../../shared/ztc-bots/pelago-delegation-correction'
import { translateEventTriggerLabel } from '../../ztc-events/ZtcEventRulePresets'
import { readableEventError } from '../../ztc-events/ztc-event-row-text'

const DOT = ' \u00b7 '

export function heldItemWords(
  { title, occurredAt, about }: EmergencyStopHeldItemSummary,
  t: Translate,
  now = Date.now()
): { time: string; subject: string; detail: string } {
  const time = reportCorrectionTime(occurredAt, now)
  if (!about?.type) {
    return { time, subject: title, detail: [about?.who, about?.what].filter(Boolean).join(DOT) }
  }
  return {
    time,
    subject: [translateEventTriggerLabel(t, about.type), about.who, about.what].filter(Boolean).join(DOT),
    detail: [about.error ? readableEventError(about.error, t) : '', t('automations.emergencyStop.heldFor', 'Rule: {{name}}', { name: title })]
      .filter(Boolean)
      .join(DOT)
  }
}
