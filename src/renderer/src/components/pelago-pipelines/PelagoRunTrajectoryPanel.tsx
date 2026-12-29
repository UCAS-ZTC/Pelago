// Live Runs list & Run Trajectory Inspector with Pause/Resume/Cancel/Approve-or-Reject/Compare-Model controls.
import { useEffect, useState } from 'react'
import { ChevronLeft, Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { formatAutomationDateTime } from '../automations/automation-page-parts'
import { PelagoRecentRunsList } from './PelagoRecentRunsList'
import { PelagoRunStepTimeline } from './PelagoRunStepTimeline'
import { PelagoRunTrajectoryActions } from './PelagoRunTrajectoryActions'
import { PelagoRunWorkspaceChangesCard } from './PelagoRunWorkspaceChangesCard'
import {
  usePelagoPipelineRunDetail,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'
import { formatLocalizedPipelineRunError } from './pelago-pipeline-localized-messages'
import { stepsForRunDisplay } from './pelago-pipeline-run-export'
import {
  formatPipelineDuration,
  pelagoTaskStateBadgeVariant,
  pelagoTaskStateLabel
} from './pelago-pipeline-status-styles'

export function PelagoRunTrajectoryPanel({
  runs,
  pipelines,
  totalRuns,
  selectedRunId,
  bots,
  hostId,
  target,
  offline,
  fillHeight = false,
  totalPipelines,
  enabledPipelines,
  onSelectRun,
  onOpenEval,
  onInspectEvidence,
  onMutated
}: {
  runs: readonly PelagoPipelineRun[]
  pipelines?: readonly PelagoPipelineDefinition[]
  totalRuns?: number
  selectedRunId: string | null
  bots: readonly Bot[]
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  offline: boolean
  fillHeight?: boolean
  totalPipelines?: number
  enabledPipelines?: number
  onSelectRun: (runId: string | null) => void
  onOpenEval: (pipelineId: string, pipelineName: string, runId: string) => void
  onInspectEvidence: (evidence: ZtcEvidenceRef, title: string) => void
  onMutated: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [busy, setBusy] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const { detail, loading, error, refresh, retry } = usePelagoPipelineRunDetail({
    runId: selectedRunId,
    hostId,
    target,
    enabled: Boolean(selectedRunId) && !offline
  })

  const matchedDetail = detail?.run?.runId === selectedRunId ? detail : null
  const run = selectedRunId
    ? (matchedDetail?.run ?? runs.find((r) => r.runId === selectedRunId) ?? null)
    : null
  const isActive = run?.status === 'submitted' || run?.status === 'working'
  const effectiveNowMs = run ? (isActive ? Math.max(nowMs, run.updatedAt) : run.updatedAt) : nowMs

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
              ? formatLocalizedPipelineRunError(t, err.message)
              : t('pelago.pipelines.actionFailed', 'Action failed.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  if (!selectedRunId) {
    return (
      <PelagoRecentRunsList
        runs={runs}
        totalRuns={totalRuns}
        fillHeight={fillHeight}
        totalPipelines={totalPipelines}
        enabledPipelines={enabledPipelines}
        onSelectRun={(id) => onSelectRun(id)}
      />
    )
  }

  const steps = matchedDetail?.steps ?? []
  const displaySteps = run ? stepsForRunDisplay(run, steps) : steps
  const gatesPassed = displaySteps.filter(
    (s) =>
      s.nodeKind === 'gate_step' &&
      s.status !== 'canceled' &&
      s.gateResult?.passed &&
      !s.gateResult.simulated &&
      !s.gateResult.skipped
  ).length

  return (
    <section
      className={cn(
        'pelago-surface-card flex flex-col gap-3 rounded-xl border bg-card p-3.5 shadow-xs',
        fillHeight && 'min-h-0 flex-1'
      )}
    >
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
                  {pelagoTaskStateLabel(t, run.status, run.pausedReason)}
                </span>
              </Badge>
            ) : null}
          </div>
          {run ? (
            <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-3xs text-muted-foreground tabular-nums">
              <span title={run.runId}>
                {formatAutomationDateTime(run.createdAt, t, intlLocale)}
              </span>
              <span>{formatPipelineDuration(run.startedAt, run.settledAt, effectiveNowMs)}</span>
              <span>${run.totalCostUsd.toFixed(4)}</span>
              {gatesPassed > 0 ? (
                <span>
                  {t('pelago.pipelines.gatesPassedCount', '{{n}} checks passed', {
                    n: gatesPassed
                  })}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {run ? (
        <PelagoRunTrajectoryActions
          key={`actions-${run.runId}`}
          run={run}
          steps={steps}
          bots={bots}
          target={target}
          offline={offline}
          busy={busy}
          onRunAction={runAction}
          onSelectRun={(id) => onSelectRun(id)}
          onOpenEval={onOpenEval}
        />
      ) : null}

      {run ? (
        <PelagoRunWorkspaceChangesCard
          key={`ws-changes-${run.runId}`}
          run={run}
          target={target}
          offline={offline}
          busy={busy}
          onRunAction={runAction}
        />
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-2xs text-destructive"
        >
          <span className="min-w-0 truncate">{error}</span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={loading || offline}
            onClick={() => void (retry ?? refresh)()}
          >
            <RefreshCw className="size-3" aria-hidden />
            {t('pelago.common.retry', 'Retry')}
          </Button>
        </div>
      ) : null}

      {run?.errorMessage ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-2xs text-destructive">
          {formatLocalizedPipelineRunError(t, run.errorMessage)}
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
          key={`timeline-${selectedRunId}`}
          steps={run ? stepsForRunDisplay(run, steps) : steps}
          pipelineRootNode={
            run ? (pipelines?.find((p) => p.pipelineId === run.pipelineId)?.rootNode ?? null) : null
          }
          bots={bots}
          artifacts={matchedDetail?.artifacts ?? []}
          nowMs={effectiveNowMs}
          onInspectEvidence={onInspectEvidence}
        />
      )}
    </section>
  )
}
