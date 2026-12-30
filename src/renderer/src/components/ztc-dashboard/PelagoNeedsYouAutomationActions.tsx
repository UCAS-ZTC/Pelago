// Inline owner actions for a scheduled task waiting on the owner today ("Handled, continue" + optional secondary button to pause the employee's other scheduled tasks today).
import React from 'react'
import { Check, PauseCircle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoAutomationNeedsOwnerRecord } from '../../../../shared/automations/history/automation-run-outcome'

export function PelagoNeedsYouAutomationActions({
  record,
  busy,
  onResolve,
  onPauseBotToday
}: {
  record: PelagoAutomationNeedsOwnerRecord
  busy: boolean
  onResolve?: (automationId: string) => void
  onPauseBotToday?: (botId: string, dayKey: string, sourceAutomationId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {onResolve ? (
        <Button
          type="button"
          size="xs"
          disabled={busy}
          data-pelago-automation-needs-owner-resolve={record.automationId}
          onClick={() => onResolve(record.automationId)}
        >
          <Check className="size-3" aria-hidden />
          <span>{t('automations.needsOwner.resumeAction', 'Handled, continue')}</span>
        </Button>
      ) : null}
      {record.botId && onPauseBotToday ? (
        record.otherTasksPausedToday ? (
          <Badge variant="secondary" data-pelago-automation-bot-paused-today={record.botId}>
            {t(
              'automations.needsOwner.otherTasksPausedToday',
              'Other tasks paused today'
            )}
          </Badge>
        ) : (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            data-pelago-automation-pause-bot-today={record.botId}
            onClick={() => onPauseBotToday(record.botId!, record.dayKey, record.automationId)}
          >
            <PauseCircle className="size-3" aria-hidden />
            <span>
              {t(
                'automations.needsOwner.pauseOtherTasksToday',
                'Pause this employee\u2019s other scheduled tasks today'
              )}
            </span>
          </Button>
        )
      ) : null}
    </>
  )
}
