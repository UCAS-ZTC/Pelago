// Action controls bar (Pause, Resume, Approve/Reject with feedback, Cancel, Re-run, Compare Model) for PelagoRunTrajectoryPanel.
import { useState } from 'react'
import { Check, FlaskConical, Pause, Play, RotateCcw, Square, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  cancelPelagoPipelineRun,
  decidePelagoPipelineGate,
  pausePelagoPipelineRun,
  resumePelagoPipelineRun,
  startPelagoPipelineRun,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'

export function PelagoRunTrajectoryActions({
  run,
  target,
  offline,
  busy,
  onRunAction,
  onSelectRun,
  onOpenEval
}: {
  run: PelagoPipelineRun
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
  const isTerminal =
    run.status === 'completed' || run.status === 'failed' || run.status === 'canceled'

  const approveOrResume = (note?: string) =>
    void onRunAction(
      () =>
        hasPendingGate
          ? decidePelagoPipelineGate(run.runId, 'approved', note, target)
          : resumePelagoPipelineRun(run.runId, note, target),
      hasPendingGate
        ? t('pelago.pipelines.gateApprovedResumed', 'Gate approved & resumed.')
        : note
          ? t('pelago.pipelines.resumedWithFeedback', 'Resumed with feedback.')
          : t('pelago.pipelines.runResumed', 'Pipeline run resumed.')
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
                t('pelago.pipelines.runCanceled', 'Pipeline run canceled.')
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
              : t('pelago.pipelines.resume', 'Resume')}
          </Button>
          <Popover open={feedbackOpen} onOpenChange={setFeedbackOpen}>
            <PopoverTrigger asChild>
              <Button size="xs" variant="outline" disabled={offline || busy}>
                {t('pelago.pipelines.feedbackResume', 'Feedback & Retry')}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-72" align="end">
              <div className="flex flex-col gap-2">
                <Textarea
                  rows={3}
                  value={feedbackNote}
                  onChange={(e) => setFeedbackNote(e.target.value)}
                  placeholder={t(
                    'pelago.pipelines.feedbackPlaceholder',
                    'Add instructions or rejection reason...'
                  )}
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
                          t('pelago.pipelines.gateRejected', 'Gate rejected.')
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
                    disabled={offline || busy}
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
                t('pelago.pipelines.runCanceled', 'Pipeline run canceled.')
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
          <Button
            size="xs"
            variant="outline"
            disabled={offline || busy}
            onClick={() =>
              void onRunAction(
                async () => {
                  const res = await startPelagoPipelineRun(
                    { pipelineId: run.pipelineId, input: run.input },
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
              {t('pelago.pipelines.compareModel', 'Compare Model')}
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
