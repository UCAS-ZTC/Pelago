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
import { stopsForUnusedTool } from './pelago-run-stop-words'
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
    run.pausedReason === 'gate_escalated' &&
    Boolean(run.cursor.escalatedLoopNodeId) &&
    !hasPendingGate
  // A check that did not pass; every other wait with a gate is one the workflow was set up for.
  const isFailedCheck = run.pausedReason === 'gate_escalated'
  const isPlannedStop = hasPendingGate && !isFailedCheck
  /** A trial belongs to a plan that is not saved yet, so there is no workflow to start anew or compare. */
  const isTrial = 'trialOfRevision' in run.cursor
  /** The host does not continue a run that spent its limit. */
  const spentItsLimit = /reached maxTotalCostUsd/.test(run.errorMessage ?? '')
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
              : t(
                  'pelago.pipelines.runEndedBeforeResume',
                  'Workflow run is no longer waiting for input.'
                )
          )
        }
        return res
      },
      hasPendingGate
        ? t('pelago.pipelines.gateApprovedResumed', 'Approved. The run continues.')
        : note
          ? t('pelago.pipelines.resumedWithFeedback', 'Resumed with feedback.')
          : t('pelago.pipelines.runResumed', 'Resumed run.')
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
            {stopsForUnusedTool(run)
              ? t('ztc.org.workflowGate.tryAgain', 'Try the step again')
              : isFailedCheck
                ? t('ztc.org.workflowGate.useThis', 'Use this version')
                : isPlannedStop
                  ? t('ztc.org.workflowGate.agree', 'Agree and go on')
                  : t('pelago.pipelines.resume', 'Go on')}
          </Button>
          <Popover open={feedbackOpen} onOpenChange={setFeedbackOpen}>
            <PopoverTrigger asChild>
              <Button size="xs" variant="outline" disabled={offline || busy}>
                {hasPendingGate
                  ? t('pelago.pipelines.actions.approveWithNote', 'Answer with a note')
                  : isEscalatedLoop
                    ? t('pelago.pipelines.feedbackResume', 'Say what to improve, try again')
                    : t('pelago.pipelines.goOnWithNote', 'Add a note and go on')}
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
                      {isFailedCheck
                        ? t('ztc.org.workflowGate.stop', 'Stop this run')
                        : t('ztc.org.workflowGate.disagree', 'Disagree and stop')}
                    </Button>
                  ) : null}
                  <Button
                    size="xs"
                    disabled={
                      offline || busy || (isEscalatedLoop && feedbackNote.trim().length === 0)
                    }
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
                    {isPlannedStop
                      ? t('ztc.org.workflowGate.agree', 'Agree and go on')
                      : hasPendingGate
                        ? t('ztc.org.workflowGate.useThis', 'Use this version')
                        : isEscalatedLoop
                          ? t('pelago.pipelines.sendFeedbackRetry', 'Send and try again')
                          : t('pelago.pipelines.resume', 'Go on')}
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
                () =>
                  isPlannedStop
                    ? decidePelagoPipelineGate(run.runId, 'rejected', undefined, target)
                    : cancelPelagoPipelineRun(run.runId, 'Canceled by owner', target),
                t('ztc.org.workflowGate.stoppedToast', 'The run was stopped.')
              )
            }
          >
            <Square className="size-3" aria-hidden />
            {isPlannedStop
              ? t('ztc.org.workflowGate.disagree', 'Disagree and stop')
              : t('ztc.org.workflowGate.stop', 'Stop this run')}
          </Button>
        </>
      ) : null}

      {isTerminal ? (
        <>
          {(run.status === 'failed' || run.status === 'canceled') &&
          !run.dryRunSinks &&
          !spentItsLimit ? (
            <Button
              size="xs"
              disabled={offline || busy}
              onClick={() =>
                void onRunAction(
                  () => resumePelagoPipelineRun(run.runId, undefined, target),
                  t(
                    'pelago.pipelines.resumedFromCheckpoint',
                    'It goes on from the step that failed.'
                  )
                )
              }
            >
              <Play className="size-3" aria-hidden />
              {t('pelago.pipelines.resumeFromFailedStep', 'Go on from the step that failed')}
            </Button>
          ) : null}
          {isTrial ? null : (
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
          )}
          {!run.dryRunSinks && !isTrial ? (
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
                    const file = downloadPipelineRunReport(run, steps, bots, 'md', t)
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
