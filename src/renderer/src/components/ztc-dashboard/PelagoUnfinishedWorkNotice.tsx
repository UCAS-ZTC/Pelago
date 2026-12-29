// Tells the reader on the home page that automatic work did not finish, why, and where to look.
import { CalendarX2 } from 'lucide-react'
import { openEventRule } from '@/components/automations/overview/automatic-work-requests'
import { automationRunErrorText } from '@/components/automations/runs/automation-run-error-copy'
import { openBotAutomation } from '@/components/bots/bot-automation-open'
import { formatLocalizedPipelineRunError } from '@/components/pelago-pipelines/pelago-pipeline-localized-messages'
import { requestFocusPipelineRun } from '@/components/pelago-pipelines/pelago-pipeline-run-focus'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { UnfinishedWork } from './pelago-unfinished-work'

function titleOf({ kind, name }: UnfinishedWork, t: Translate): string {
  switch (kind) {
    case 'schedule':
      return t('pelago.failedSchedules.titleOne', 'Scheduled task “{{name}}” did not finish', { name })
    case 'workflow':
      return t('pelago.unfinishedWork.titleWorkflow', 'Workflow “{{name}}” did not finish', { name })
    case 'rule':
      return t('pelago.unfinishedWork.titleRule', 'Rule “{{name}}” has stopped by itself', { name })
  }
}

function detailOf({ kind, error }: UnfinishedWork, t: Translate): string | null {
  switch (kind) {
    case 'schedule':
      return automationRunErrorText({ error })
    case 'workflow':
      return error === null ? null : formatLocalizedPipelineRunError(t, error)
    case 'rule':
      return t(
        'pelago.unfinishedWork.ruleDetail',
        'It failed several times in a row. Have a look at the cause, then turn it on again.'
      )
  }
}

function openWork(hostId: ExecutionHostId, unfinished: readonly UnfinishedWork[]): void {
  const [newest, ...others] = unfinished
  const store = useAppStore.getState()
  if (!newest || others.length > 0) {
    store.openAutomationsPage()
  } else if (newest.kind === 'schedule') {
    openBotAutomation(hostId, newest.id, newest.runId)
  } else if (newest.kind === 'rule') {
    openEventRule(newest.id)
  } else {
    if (newest.runId) {
      requestFocusPipelineRun(newest.runId)
    }
    store.openZtcDashboardPage('pipelines')
  }
}

export function PelagoUnfinishedWorkNotice({
  hostId,
  unfinished,
  onSeen
}: {
  hostId: ExecutionHostId
  unfinished: readonly UnfinishedWork[]
  onSeen: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const newest = unfinished[0]
  if (!newest) {
    return null
  }
  const single = unfinished.length === 1
  const title = single
    ? titleOf(newest, t)
    : t('pelago.unfinishedWork.titleMany', '{{total}} pieces of automatic work did not finish', {
        total: unfinished.length
      })
  const detail = single ? detailOf(newest, t) : unfinished.map((entry) => entry.name).join(' · ')
  return (
    <section
      data-pelago-unfinished-work=""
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
        <Button type="button" size="sm" variant="outline" onClick={() => openWork(hostId, unfinished)}>
          {t('pelago.failedSchedules.open', 'See what happened')}
        </Button>
      </div>
    </section>
  )
}
