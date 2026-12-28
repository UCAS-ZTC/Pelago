// Tells the reader on the home page that a scheduled task did not finish, why, and where to look.
import { CalendarX2 } from 'lucide-react'
import { automationRunErrorText } from '@/components/automations/runs/automation-run-error-copy'
import { openBotAutomation } from '@/components/bots/bot-automation-open'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FailedSchedule } from './pelago-failed-schedules'

export function PelagoFailedSchedulesNotice({
  hostId,
  failed,
  onSeen
}: {
  hostId: ExecutionHostId
  failed: readonly FailedSchedule[]
  onSeen: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const newest = failed[0]
  if (!newest) {
    return null
  }
  const title =
    failed.length === 1
      ? t('pelago.failedSchedules.titleOne', 'Scheduled task “{{name}}” did not finish', {
          name: newest.name
        })
      : t('pelago.failedSchedules.titleMany', '{{total}} scheduled tasks did not finish', {
          total: failed.length
        })
  const detail =
    failed.length === 1
      ? automationRunErrorText({ error: newest.error })
      : failed.map((entry) => entry.name).join(' · ')
  return (
    <section
      data-pelago-failed-schedules=""
      aria-label={title}
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/[0.04] px-4 py-3 pelago-surface-card"
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <CalendarX2 className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0 space-y-0.5">
          <h3 className="break-words text-xs font-semibold text-foreground">{title}</h3>
          {detail ? (
            <p className="break-words text-2xs leading-relaxed text-muted-foreground">{detail}</p>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button type="button" size="sm" variant="ghost" onClick={onSeen}>
          {t('pelago.failedSchedules.dismiss', 'Got it')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => openBotAutomation(hostId, newest.automationId, newest.runId)}
        >
          {t('pelago.failedSchedules.open', 'See what happened')}
        </Button>
      </div>
    </section>
  )
}
