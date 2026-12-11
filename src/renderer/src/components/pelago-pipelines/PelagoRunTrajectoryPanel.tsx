// Live Runs list & Run Trajectory Inspector with Pause/Resume/Cancel/Approve-or-Reject/Compare-Model controls.
import { useEffect, useState } from 'react'
import {
  Check,
  ChevronLeft,
  FlaskConical,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Square,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoRunStepTimeline } from './PelagoRunStepTimeline'
import {
  cancelPelagoPipelineRun,
  decidePelagoPipelineGate,
  pausePelagoPipelineRun,
  resumePelagoPipelineRun,
  startPelagoPipelineRun,
  usePelagoPipelineRunDetail,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'
import {
  formatPipelineDuration,
  pelagoTaskStateBadgeVariant,
  pelagoTaskStateLabel
} from './pelago-pipeline-status-styles'

export function PelagoRunTrajectoryPanel({
  runs,
  selectedRunId,
  bots,
  hostId,
  target,
  offline,
  onSelectRun,
  onOpenEval,
  onInspectEvidence,
  onMutated
}: {
  runs: readonly PelagoPipelineRun[]
  selectedRunId: string | null
  bots: readonly Bot[]
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  offline: boolean
  onSelectRun: (runId: string | null) => void
  onOpenEval: (pipelineId: string, pipelineName: string, runId: string) => void
  onInspectEvidence: (evidence: ZtcEvidenceRef, title: string) => void
  onMutated: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [feedbackNote, setFeedbackNote] = useState('')
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const { detail, loading, refresh } = usePelagoPipelineRunDetail({
    runId: selectedRunId,
    hostId,
    target,
    enabled: Boolean(selectedRunId) && !offline
  })

  const run = selectedRunId
    ? (detail?.run ?? runs.find((r) => r.runId === selectedRunId) ?? null)
    : null
  const isActive = run?.status === 'submitted' || run?.status === 'working'

  useEffect(() => {
    if (!isActive) {
      return
    }
    const id = setInterval(() => setNowMs(Date.now()), 1_000)
    return () => clearInterval(id)
  }, [isActive])

  const runAction = async (fn: () => Promise<unknown>, okMsg: string) => {
    if (busy) {
      return
    }
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          await fn()
          toast.success(okMsg)
          await refresh()
          onMutated()
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.pipelines.actionFailed', 'Action failed.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  if (!selectedRunId) {
    return (
      <section className="flex flex-col gap-2.5 rounded-xl border bg-card p-3.5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-foreground">
            {t('pelago.pipelines.recentRuns', 'Recent Runs')}
          </h3>
          <Badge variant="outline">
            <span className="font-mono tabular-nums">{runs.length}</span>
          </Badge>
        </div>
        {runs.length === 0 ? (
          <p className="py-6 text-center text-2xs text-muted-foreground">
            {t(
              'pelago.pipelines.noRunsYet',
              'No pipeline runs yet. Deploy a blueprint or click Run to watch live step execution.'
            )}
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {runs.slice(0, 15).map((item) => (
              <li key={item.runId}>
                <button
                  type="button"
                  onClick={() => onSelectRun(item.runId)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-2.5 py-2 text-left transition-colors hover:border-primary/40 hover:bg-muted/20"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-foreground">
                      {item.pipelineName}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 font-mono text-3xs text-muted-foreground tabular-nums">
                      <span>{item.runId.slice(0, 12)}</span>
                      <span>${item.totalCostUsd.toFixed(4)}</span>
                      {item.dryRunSinks ? (
                        <Badge variant="outline">
                          <span>{t('pelago.pipelines.dryRunTag', 'eval')}</span>
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                  <Badge variant={pelagoTaskStateBadgeVariant(item.status)}>
                    <span>{pelagoTaskStateLabel(t, item.status)}</span>
                  </Badge>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    )
  }

  const steps = detail?.steps ?? []
  const gatesPassed = steps.filter((s) => s.nodeKind === 'gate_step' && s.gateResult?.passed).length
  const isWaitingHuman = run?.status === 'input-required'
  const hasPendingGate = Boolean(run?.cursor.pendingGateStepExecId)
  const isTerminal =
    run?.status === 'completed' || run?.status === 'failed' || run?.status === 'canceled'

  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-card p-3.5 shadow-xs">
      <div className="flex items-start justify-between gap-2 border-b border-border/70 pb-2.5">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => onSelectRun(null)}
            className="mb-1 inline-flex items-center gap-1 text-3xs text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="size-3" aria-hidden />
            {t('pelago.pipelines.backToRuns', 'All runs')}
          </button>
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="truncate text-sm font-semibold text-foreground">
              {run?.pipelineName ?? selectedRunId}
            </h3>
            {run ? (
              <Badge variant={pelagoTaskStateBadgeVariant(run.status)}>
                <span className="inline-flex items-center gap-1">
                  {isActive ? (
                    <Loader2
                      className="size-2.5 animate-spin motion-reduce:animate-none"
                      aria-hidden
                    />
                  ) : null}
                  {pelagoTaskStateLabel(t, run.status)}
                </span>
              </Badge>
            ) : null}
          </div>
          {run ? (
            <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-3xs text-muted-foreground tabular-nums">
              <span>{run.runId}</span>
              <span>{formatPipelineDuration(run.startedAt, run.settledAt, nowMs)}</span>
              <span>${run.totalCostUsd.toFixed(4)}</span>
              <span>
                {t('pelago.pipelines.gatesPassedCount', '{{n}} 0-token gates passed', {
                  n: gatesPassed
                })}
              </span>
            </div>
          ) : null}
        </div>
      </div>

      {/* Action Controls */}
      {run ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {isActive ? (
            <>
              <Button
                size="xs"
                variant="outline"
                disabled={offline || busy}
                onClick={() =>
                  void runAction(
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
                  void runAction(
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
              <Button
                size="xs"
                disabled={offline || busy}
                onClick={() =>
                  void runAction(
                    () =>
                      hasPendingGate
                        ? decidePelagoPipelineGate(run.runId, 'approved', undefined, target)
                        : resumePelagoPipelineRun(run.runId, undefined, target),
                    hasPendingGate
                      ? t('pelago.pipelines.gateApprovedResumed', 'Gate approved & resumed.')
                      : t('pelago.pipelines.runResumed', 'Pipeline run resumed.')
                  )
                }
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
                            void runAction(
                              () =>
                                decidePelagoPipelineGate(
                                  run.runId,
                                  'rejected',
                                  feedbackNote,
                                  target
                                ),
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
                          void runAction(
                            () =>
                              hasPendingGate
                                ? decidePelagoPipelineGate(
                                    run.runId,
                                    'approved',
                                    feedbackNote,
                                    target
                                  )
                                : resumePelagoPipelineRun(run.runId, feedbackNote, target),
                            hasPendingGate
                              ? t(
                                  'pelago.pipelines.gateApprovedResumed',
                                  'Gate approved & resumed.'
                                )
                              : t('pelago.pipelines.resumedWithFeedback', 'Resumed with feedback.')
                          )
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
                  void runAction(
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
                  void runAction(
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
      ) : null}

      {run?.errorMessage ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-2xs text-destructive">
          {run.errorMessage}
        </div>
      ) : null}

      {loading && steps.length === 0 ? (
        <div className="flex items-center justify-center py-6 text-xs text-muted-foreground">
          <Loader2
            className="mr-1.5 size-3.5 animate-spin motion-reduce:animate-none"
            aria-hidden
          />
          {t('pelago.pipelines.loading', 'Loading...')}
        </div>
      ) : (
        <PelagoRunStepTimeline
          steps={steps}
          bots={bots}
          artifacts={detail?.artifacts ?? []}
          nowMs={nowMs}
          onInspectEvidence={onInspectEvidence}
        />
      )}
    </section>
  )
}
