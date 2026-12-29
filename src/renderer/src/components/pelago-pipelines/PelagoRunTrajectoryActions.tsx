// Action controls bar (Pause, Resume, Approve/Reject with feedback, Cancel, Re-run, Compare Model) for PelagoRunTrajectoryPanel.
import { useState } from 'react'
import { Check, Download, FlaskConical, Pause, Play, RotateCcw, Square, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { formatLocalizedPipelineRunError } from './pelago-pipeline-localized-messages'
import { downloadPipelineRunReport } from './pelago-pipeline-run-export'
import {
  cancelPelagoPipelineRun,
  decidePelagoPipelineGate,
  pausePelagoPipelineRun,
  resumePelagoPipelineRun,
  startPelagoPipelineRun,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'

const EMPTY_STEPS: readonly PelagoPipelineStepExecution[] = []
const EMPTY_BOTS: readonly Bot[] = []

export function PelagoRunTrajectoryActions({
  run,
  steps = EMPTY_STEPS,
  bots = EMPTY_BOTS,
  target,
  offline,
  busy,
  onRunAction,
  onSelectRun,
  onOpenEval
}: {
  run: PelagoPipelineRun
  steps?: readonly PelagoPipelineStepExecution[]
  bots?: readonly Bot[]
  target: PelagoPipelinesRpcTarget
  offline: boolean
  busy: boolean
  onRunAction: (fn: () => Promise<unknown>, okMsg: string) => Promise<void>
  onSelectRun: (runId: string) => void
  onOpenEval: (pipelineId: string, pipelineName: string, runId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [feedbackNote, setFeedbackNote] = useState('')
  const [feedbackOpen, setFeedbackOpen] = useState(false)

  const isActive = run.status === 'submitted' || run.status === 'working'
  const isWaitingHuman = run.status === 'input-required'
  const hasPendingGate = Boolean(run.cursor.pendingGateStepExecId)
  const isEscalatedLoop =
    run.pausedReason === 'gate_escalated' && Boolean(run.cursor.escalatedLoopNodeId) && !hasPendingGate
  const isTerminal =
    run.status === 'completed' || run.status === 'failed' || run.status === 'canceled'

  const approveOrResume = (note?: string) =>
    void onRunAction(
      async () => {
        const res = hasPendingGate
          ? await decidePelagoPipelineGate(run.runId, 'approved', note, target)
          : await resumePelagoPipelineRun(run.runId, note, target)
        if (res.run && (res.run.status === 'failed' || res.run.status === 'canceled')) {
          throw new Error(
            res.run.errorMessage
              ? formatLocalizedPipelineRunError(t, res.run.errorMessage)
              : t('pelago.pipelines.runEndedBeforeResume', 'Workflow run is no longer waiting for input.')
          )
        }
        return res
      },
      hasPendingGate
        ? t('pelago.pipelines.gateApprovedResumed', 'Approved. The run continues.')
        : note
          ? t('pelago.pipelines.resumedWithFeedback', 'Resumed with feedback.')
          : t('pelago.pipelines.runResumed', 'Workflow run resumed.')
    )

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {isActive ? (
        <>
          <Button
            size="xs"
            variant="outline"
            disabled={offline || busy}
            onClick={() =>
              void onRunAction(
                () => pausePelagoPipelineRun(run.runId, false, target),
                t('pelago.pipelines.pauseRequested', 'Pause requested.')
              )
            }
          >
            <Pause className="size-3" aria-hidden />
            {t('pelago.pipelines.pause', 'Pause')}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={offline || busy}
            onClick={() =>
              void onRunAction(
                () => cancelPelagoPipelineRun(run.runId, 'Canceled by owner', target),
                t('pelago.pipelines.runCanceled', 'Workflow run canceled.')
              )
            }
          >
            <Square className="size-3" aria-hidden />
            {t('pelago.pipelines.cancelRun', 'Cancel')}
          </Button>
        </>
      ) : null}

      {isWaitingHuman ? (
        <>
          <Button size="xs" disabled={offline || busy} onClick={() => approveOrResume(undefined)}>
            {hasPendingGate ? (
              <Check className="size-3" aria-hidden />
            ) : (
              <Play className="size-3" aria-hidden />
            )}
            {hasPendingGate
              ? t('pelago.pipelines.approveContinue', 'Approve & Continue')
              : isEscalatedLoop
                ? t('pelago.pipelines.acceptContinue', 'Accept & Continue')
                : t('pelago.pipelines.resume', 'Resume')}
          </Button>
          <Popover open={feedbackOpen} onOpenChange={setFeedbackOpen}>
            <PopoverTrigger asChild>
              <Button size="xs" variant="outline" disabled={offline || busy}>
                {hasPendingGate
                  ? t('pelago.pipelines.actions.approveWithNote', 'Review with note')
                  : t('pelago.pipelines.feedbackResume', 'Feedback & Retry')}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-72" align="end">
              <div className="flex flex-col gap-2">
                <Textarea
                  rows={3}
                  value={feedbackNote}
                  onChange={(e) => setFeedbackNote(e.target.value)}
                  placeholder={
                    hasPendingGate
                      ? t(
                          'pelago.pipelines.actions.gateNotePlaceholder',
                          'Add approval note or rejection reason...'
                        )
                      : t(
                          'pelago.pipelines.feedbackPlaceholder',
                          'Add instructions or rejection reason...'
                        )
                  }
                />
                <div className="flex items-center justify-end gap-1.5">
                  {hasPendingGate ? (
                    <Button
                      size="xs"
                      variant="destructive"
                      disabled={offline || busy}
                      onClick={() => {
                        setFeedbackOpen(false)
                        void onRunAction(
                          () =>
                            decidePelagoPipelineGate(run.runId, 'rejected', feedbackNote, target),
                          t('pelago.pipelines.gateRejected', 'Rejected.')
                        )
                        setFeedbackNote('')
                      }}
                    >
                      <X className="size-3" aria-hidden />
                      {t('pelago.pipelines.reject', 'Reject')}
                    </Button>
                  ) : null}
                  <Button
                    size="xs"
                    disabled={offline || busy || (isEscalatedLoop && feedbackNote.trim().length === 0)}
                    onClick={() => {
                      setFeedbackOpen(false)
                      approveOrResume(feedbackNote)
                      setFeedbackNote('')
                    }}
                  >
                    {hasPendingGate ? (
                      <Check className="size-3" aria-hidden />
                    ) : (
                      <Play className="size-3" aria-hidden />
                    )}
                    {hasPendingGate
                      ? t('pelago.pipelines.approveContinue', 'Approve & Continue')
                      : isEscalatedLoop
                        ? t('pelago.pipelines.sendFeedbackRetry', 'Send Feedback & Retry')
                        : t('pelago.pipelines.resume', 'Resume')}
                  </Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>
          <Button
            size="xs"
            variant="ghost"
            disabled={offline || busy}
            onClick={() =>
              void onRunAction(
                () => cancelPelagoPipelineRun(run.runId, 'Canceled by owner', target),
                t('pelago.pipelines.runCanceled', 'Workflow run canceled.')
              )
            }
          >
            <Square className="size-3" aria-hidden />
            {t('pelago.pipelines.cancelRun', 'Cancel')}
          </Button>
        </>
      ) : null}

      {isTerminal ? (
        <>
          {(run.status === 'failed' || run.status === 'canceled') && !run.dryRunSinks ? (
            <Button
              size="xs"
              disabled={offline || busy}
              onClick={() =>
                void onRunAction(
                  () => resumePelagoPipelineRun(run.runId, undefined, target),
                  t(
                    'pelago.pipelines.resumedFromCheckpoint',
                    'Resumed run from last completed step.'
                  )
                )
              }
            >
              <Play className="size-3" aria-hidden />
              {run.cursor.completedNodeIds.length > 0
                ? t('pelago.pipelines.resumeFromFailedStep', 'Resume from failed step')
                : t('pelago.pipelines.retryFailedStep', 'Retry failed step')}
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="outline"
            disabled={offline || busy}
            onClick={() =>
              void onRunAction(
                async () => {
                  const res = await startPelagoPipelineRun(
                    {
                      pipelineId: run.pipelineId,
                      input: run.input,
                      ...(run.worktreeId ? { worktreeId: run.worktreeId } : {})
                    },
                    target
                  )
                  onSelectRun(res.run.runId)
                },
                t('pelago.pipelines.reRunStarted', 'Started new run.')
              )
            }
          >
            <RotateCcw className="size-3" aria-hidden />
            {t('pelago.pipelines.reRun', 'Re-run')}
          </Button>
          {!run.dryRunSinks ? (
            <Button
              size="xs"
              variant="secondary"
              disabled={offline || busy}
              onClick={() => onOpenEval(run.pipelineId, run.pipelineName, run.runId)}
            >
              <FlaskConical className="size-3" aria-hidden />
              {t('pelago.pipelines.compareModel', 'Try other models')}
            </Button>
          ) : null}
          {steps.length > 0 ? (
            <>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  try {
                    const file = downloadPipelineRunReport(run, steps, bots, 'md')
                    toast.success(
                      t('pelago.pipelines.exportedReport', 'Exported {{file}}.', { file })
                    )
                  } catch (err) {
                    toast.error(
                      err instanceof Error
                        ? err.message
                        : t('pelago.pipelines.exportReportFailed', 'Failed to export run report.')
                    )
                  }
                }}
              >
                <Download className="size-3" aria-hidden />
                {t('pelago.pipelines.exportMarkdown', 'Export .md')}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  try {
                    const file = downloadPipelineRunReport(run, steps, bots, 'json')
                    toast.success(
                      t('pelago.pipelines.exportedReport', 'Exported {{file}}.', { file })
                    )
                  } catch (err) {
                    toast.error(
                      err instanceof Error
                        ? err.message
                        : t('pelago.pipelines.exportReportFailed', 'Failed to export run report.')
                    )
                  }
                }}
              >
                <Download className="size-3" aria-hidden />
                {t('pelago.pipelines.exportJson', 'Export .json')}
              </Button>
            </>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
