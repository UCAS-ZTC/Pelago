// Above the buttons of a run that is not going on: what happened, what is done, what to do now.
import { Hand, XCircle } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { runStopWords, stepsDone } from './pelago-run-stop-words'

export function PelagoRunStopNotice({
  run,
  steps
}: {
  run: PelagoPipelineRun
  steps: readonly PelagoPipelineStepExecution[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const words = runStopWords(run, steps, t)
  if (!words) {
    return null
  }
  const waits = run.status === 'input-required'
  const done = stepsDone(steps)
  const Icon = waits ? Hand : XCircle
  return (
    <div
      role="status"
      data-run-stop={run.pausedReason ?? run.status}
      className={cn(
        'flex min-w-0 flex-col gap-1.5 rounded-lg border px-3 py-2.5 text-xs text-foreground',
        waits
          ? 'border-status-warning-border bg-status-warning-background'
          : 'border-destructive/30 bg-destructive/10'
      )}
    >
      <p className="flex min-w-0 items-start gap-1.5 font-semibold">
        <Icon
          className={cn(
            'mt-px size-3.5 shrink-0',
            waits ? 'text-status-warning-text' : 'text-destructive'
          )}
          aria-hidden
        />
        <span className="min-w-0 [overflow-wrap:anywhere]">{words.what}</span>
      </p>
      {words.why ? (
        <p className="whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">{words.why}</p>
      ) : null}
      <p className="leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
        {done.length > 0
          ? t('pelago.pipelines.stop.done', 'Already done and kept: {{steps}}.', {
              steps: new Intl.ListFormat(intlLocale, { type: 'conjunction' }).format(done)
            })
          : t('pelago.pipelines.stop.nothingDone', 'No step was finished yet.')}
      </p>
      <p className="leading-relaxed [overflow-wrap:anywhere]">{words.next}</p>
    </div>
  )
}
