// Non-intrusive startup recovery banner/toast for Direct & SOP Pipeline sessions interrupted by an update (W0-04).
import { useId, useState } from 'react'
import { ChevronDown, ChevronRight, Loader2, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { NoticeCloseButton } from '@/components/ui/notice-close-button'
import { useTranslate } from '@/i18n/use-translate'

export type UpdateRecoveryDirectSummary = {
  sessionId: string
  turnId: string
  workspaceId: string | null
  title: string | null
  promptPreview: string | null
  botId: string | null
  startedAt: number
  interruptedAt: number
  interruptedByUpdate: true
}

export type UpdateRecoveryPipelineSummary = {
  runId: string
  pipelineId: string
  pipelineName: string | null
  worktreeId: string | null
  startedAt: number
  interruptedAt: number
  interruptedByUpdate: true
}

export type UpdateRecoverySnapshotView = {
  schemaVersion: 1
  interruptedByUpdate: true
  interruptedAt: number
  appVersion?: string
  directSessions: UpdateRecoveryDirectSummary[]
  pipelineRuns: UpdateRecoveryPipelineSummary[]
}

export type PelagoUpdateRecoveryToastProps = {
  snapshot: UpdateRecoverySnapshotView
  resuming: boolean
  errorMessage?: string | null
  onResumeAll: () => void
  onResumeDirect?: (sessionId: string) => void
  onResumePipeline?: (runId: string) => void
  onDismiss: () => void
  onClose: () => void
}

export function PelagoUpdateRecoveryToast({
  snapshot,
  resuming,
  errorMessage,
  onResumeAll,
  onResumeDirect,
  onResumePipeline,
  onDismiss,
  onClose
}: PelagoUpdateRecoveryToastProps): React.JSX.Element {
  const t = useTranslate()
  const titleId = useId()
  const listId = useId()
  const [expanded, setExpanded] = useState(false)
  const totalCount = snapshot.directSessions.length + snapshot.pipelineRuns.length

  const headline = t(
    'pelago.updateRecovery.headline',
    '{{count}} tasks were interrupted by the update.',
    {
      count: totalCount,
      defaultValue_one: '{{count}} task was interrupted by the update.'
    }
  )

  return (
    <section
      aria-labelledby={titleId}
      className="relative w-full rounded-lg border border-border bg-popover text-popover-foreground shadow-floating"
    >
      <NoticeCloseButton
        label={t('pelago.updateRecovery.close', 'Close')}
        onClick={onClose}
      />
      <div className="flex min-w-0 items-start gap-2 py-2.5 pr-8 pl-3">
        <span className="mt-0.5 inline-flex shrink-0 text-muted-foreground">
          {resuming ? (
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          ) : (
            <RotateCcw className="size-4" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div role="status">
            <p id={titleId} className="text-[13px] leading-snug font-medium">
              {headline}
            </p>
            <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
              {t(
                'pelago.updateRecovery.subtitle',
                'Resume interrupted Pelago Direct chats and SOP pipelines where they left off.'
              )}
            </p>
            {errorMessage ? (
              <p className="mt-1 text-xs leading-snug text-destructive">{errorMessage}</p>
            ) : null}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="theme-accent"
              size="xs"
              disabled={resuming}
              onClick={onResumeAll}
            >
              {resuming
                ? t('pelago.updateRecovery.resuming', 'Resuming…')
                : t('pelago.updateRecovery.resumeAll', 'Resume all')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={resuming}
              aria-expanded={expanded}
              aria-controls={listId}
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              {t('pelago.updateRecovery.details', 'Details')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={resuming}
              onClick={onDismiss}
            >
              {t('pelago.updateRecovery.dismiss', 'Dismiss')}
            </Button>
          </div>
        </div>
      </div>
      {expanded ? (
        <div id={listId} className="border-t border-border px-2 py-1.5">
          <ul className="max-h-56 space-y-1 overflow-y-auto scrollbar-sleek text-xs">
            {snapshot.directSessions.map((item) => (
              <li
                key={`direct:${item.sessionId}`}
                className="flex items-center justify-between gap-2 rounded px-1.5 py-1 hover:bg-muted/50"
              >
                <span className="min-w-0 truncate">
                  <span className="mr-1.5 rounded bg-muted px-1 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {t('pelago.updateRecovery.directTag', 'Direct')}
                  </span>
                  {item.title ||
                    item.promptPreview ||
                    t('pelago.updateRecovery.untitledDirect', 'Pelago Direct chat')}
                </span>
                {onResumeDirect ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={resuming}
                    onClick={() => onResumeDirect(item.sessionId)}
                  >
                    {t('pelago.updateRecovery.resumeOne', 'Resume')}
                  </Button>
                ) : null}
              </li>
            ))}
            {snapshot.pipelineRuns.map((run) => (
              <li
                key={`pipeline:${run.runId}`}
                className="flex items-center justify-between gap-2 rounded px-1.5 py-1 hover:bg-muted/50"
              >
                <span className="min-w-0 truncate">
                  <span className="mr-1.5 rounded bg-muted px-1 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {t('pelago.updateRecovery.pipelineTag', 'Pipeline')}
                  </span>
                  {run.pipelineName || run.pipelineId}
                </span>
                {onResumePipeline ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={resuming}
                    onClick={() => onResumePipeline(run.runId)}
                  >
                    {t('pelago.updateRecovery.resumeOne', 'Resume')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
