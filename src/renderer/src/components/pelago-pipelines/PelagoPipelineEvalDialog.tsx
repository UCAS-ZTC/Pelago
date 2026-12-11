// 1-Click Model-Swap Replay Eval Dialog (dryRunSinks sandbox comparing Grounding Rate, Gates, Latency & FinOps Savings).
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, FlaskConical, Loader2, ShieldCheck, TrendingDown } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  PELAGO_ROUTABLE_TIERS,
  type PelagoRoutableTier
} from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoPipelineEvalReport,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  pelagoTierActiveClass,
  pelagoTierLabel
} from '../settings/bots/ztc-shared/pelago-model-registry-labels'
import {
  listPelagoPipelineEvals,
  startPelagoPipelineEval,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'
import { pelagoTaskStateBadgeVariant, pelagoTaskStateLabel } from './pelago-pipeline-status-styles'

export function PelagoPipelineEvalDialog({
  open,
  pipelineId,
  pipelineName,
  candidateRuns,
  initialRunId,
  hostId,
  target,
  offline,
  onClose
}: {
  open: boolean
  pipelineId: string | null
  pipelineName: string
  candidateRuns: readonly PelagoPipelineRun[]
  initialRunId: string | null
  hostId: ExecutionHostId
  target: PelagoPipelinesRpcTarget
  offline: boolean
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [selectedRunIds, setSelectedRunIds] = useState<string[]>(() =>
    initialRunId ? [initialRunId] : []
  )
  const [tier, setTier] = useState<PelagoRoutableTier>('economy')
  const [customModelSpec, setCustomModelSpec] = useState('')
  const [reports, setReports] = useState<PelagoPipelineEvalReport[]>([])
  const [starting, setStarting] = useState(false)
  const seqRef = useRef(0)

  useEffect(() => {
    if (!open || !pipelineId || offline) {
      return
    }
    const load = () => {
      const seq = (seqRef.current += 1)
      void listPelagoPipelineEvals(pipelineId, target)
        .then((res) => {
          if (seq === seqRef.current) {
            setReports(res.reports)
          }
        })
        .catch(() => undefined)
    }
    load()
    return onBotsChanged(load, hostId, { kinds: ['pipelines'] })
  }, [hostId, offline, open, pipelineId, target])

  const toggleRun = (runId: string) => {
    setSelectedRunIds((prev) =>
      prev.includes(runId)
        ? prev.filter((id) => id !== runId)
        : prev.length < 5
          ? [...prev, runId]
          : prev
    )
  }

  const handleStartEval = async () => {
    if (!pipelineId || selectedRunIds.length === 0 || starting) {
      return
    }
    setStarting(true)
    await runWithFinally(
      async () => {
        try {
          const spec = customModelSpec.trim()
          const res = await startPelagoPipelineEval(
            {
              pipelineId,
              baselineRunIds: selectedRunIds,
              overrides: [{ targetKind: 'all', ...(spec ? { modelSpec: spec } : { tier }) }],
              skipShellGates: true
            },
            target
          )
          setReports((prev) => [res.report, ...prev.filter((r) => r.evalId !== res.report.evalId)])
          toast.success(
            t(
              'pelago.pipelines.evalStarted',
              'Model-Swap replay started in dry-run sandbox ({{n}} run(s)).',
              { n: selectedRunIds.length }
            )
          )
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.pipelines.evalFailed', 'Failed to start comparison.')
          )
        }
      },
      () => setStarting(false)
    )
  }

  const latestReport = reports[0] ?? null
  const savingsPct = latestReport?.aggregate.totalCostSavingsPct ?? null
  const savingsText =
    savingsPct === null
      ? '—'
      : savingsPct > 0
        ? `-${savingsPct.toFixed(1)}%`
        : savingsPct < 0
          ? `+${Math.abs(savingsPct).toFixed(1)}%`
          : '0.0%'
  const savingsToneClass =
    savingsPct === null || savingsPct === 0
      ? 'text-muted-foreground'
      : savingsPct > 0
        ? 'text-[var(--status-success)]'
        : 'text-destructive'

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent size="form" className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <FlaskConical className="size-4 text-primary" aria-hidden />
              <span>
                {t('pelago.pipelines.evalTitle', 'Model-Swap Trajectory Eval')} · {pipelineName}
              </span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.pipelines.evalDesc',
              'Replay 1–5 real baseline runs with a cheaper tier or local Ollama model in dry-run sandbox (0 writes to Live Cards, Shared Brain, or IM).'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="scrollbar-sleek flex max-h-[65vh] flex-col gap-3 overflow-y-auto py-1">
          <div className="flex items-center gap-2 rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-background)] px-3 py-2 text-2xs text-foreground">
            <ShieldCheck className="size-3.5 shrink-0 text-[var(--status-success)]" aria-hidden />
            <span>
              {t(
                'pelago.pipelines.evalSandboxGuarantee',
                'Sandbox isolated: Live Card upserts, Shared Brain writes, IM alerts, and Shell gates are simulated with zero production side effects.'
              )}
            </span>
          </div>

          {/* Candidate Tier or provider@model */}
          <div className="flex flex-col gap-2 rounded-xl border bg-muted/20 p-3">
            <span className="text-2xs font-semibold text-foreground">
              {t('pelago.pipelines.evalCandidateModel', 'Candidate Model / Tier')}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {PELAGO_ROUTABLE_TIERS.map((entry) => {
                const active = !customModelSpec.trim() && tier === entry
                return (
                  <button
                    key={entry}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setTier(entry)
                      setCustomModelSpec('')
                    }}
                    className={cn(
                      'rounded-md border px-2.5 py-1 text-xs transition-colors',
                      active
                        ? pelagoTierActiveClass(entry)
                        : 'border-border text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {pelagoTierLabel(t, entry)}
                  </button>
                )
              })}
              <Input
                variant="code"
                density="compact"
                className="min-w-48 flex-1"
                value={customModelSpec}
                onChange={(e) => setCustomModelSpec(e.target.value)}
                placeholder={t(
                  'pelago.pipelines.evalCustomModelPlaceholder',
                  'Or provider@model (e.g. ollama@qwen2.5:14b)'
                )}
              />
            </div>
          </div>

          {/* Select 1-5 Baseline Runs */}
          <div className="flex flex-col gap-1.5">
            <span className="text-2xs font-semibold text-foreground">
              {t('pelago.pipelines.evalPickRuns', 'Baseline Runs to Replay ({{n}}/5)', {
                n: selectedRunIds.length
              })}
            </span>
            <div className="scrollbar-sleek flex max-h-36 flex-col gap-1 overflow-y-auto rounded-lg border p-2">
              {candidateRuns.length === 0 ? (
                <p className="text-2xs text-muted-foreground">
                  {t('pelago.pipelines.evalNoRuns', 'Run this pipeline at least once first.')}
                </p>
              ) : (
                candidateRuns.slice(0, 10).map((r) => {
                  const checked = selectedRunIds.includes(r.runId)
                  return (
                    <button
                      key={r.runId}
                      type="button"
                      aria-pressed={checked}
                      onClick={() => toggleRun(r.runId)}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-2xs transition-colors',
                        checked
                          ? 'border-primary/50 bg-primary/10 text-foreground'
                          : 'border-transparent text-muted-foreground hover:bg-muted/40'
                      )}
                    >
                      <span className="font-mono">{r.runId}</span>
                      <span className="flex items-center gap-2 tabular-nums">
                        <Badge variant={pelagoTaskStateBadgeVariant(r.status)}>
                          <span>{pelagoTaskStateLabel(t, r.status)}</span>
                        </Badge>
                        <span>${r.totalCostUsd.toFixed(4)}</span>
                      </span>
                    </button>
                  )
                })
              )}
            </div>
          </div>

          {/* Latest Comparison Report */}
          {latestReport ? (
            <div className="flex flex-col gap-2.5 rounded-xl border bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {latestReport.status === 'working' ? (
                    <Loader2
                      className="size-3.5 animate-spin text-primary motion-reduce:animate-none"
                      aria-hidden
                    />
                  ) : (
                    <TrendingDown className="size-3.5 text-[var(--status-success)]" aria-hidden />
                  )}
                  <span className="text-xs font-semibold text-foreground">
                    {t('pelago.pipelines.evalLatestResult', 'Latest Comparison')} (
                    {latestReport.evalId})
                  </span>
                </div>
                <Badge variant={pelagoTaskStateBadgeVariant(latestReport.status)}>
                  <span>{pelagoTaskStateLabel(t, latestReport.status)}</span>
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-lg border bg-muted/20 p-2">
                  <div className="text-3xs text-muted-foreground">
                    {t('pelago.pipelines.evalSavings', 'FinOps Savings')}
                  </div>
                  <div
                    className={cn(
                      'mt-0.5 font-mono text-sm font-semibold tabular-nums',
                      savingsToneClass
                    )}
                  >
                    {savingsText}
                  </div>
                </div>
                <div className="rounded-lg border bg-muted/20 p-2">
                  <div className="text-3xs text-muted-foreground">
                    {t('pelago.pipelines.evalGroundingDelta', 'Grounding Delta')}
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                    {latestReport.aggregate.avgGroundingDelta !== null
                      ? `${latestReport.aggregate.avgGroundingDelta >= 0 ? '+' : ''}${(latestReport.aggregate.avgGroundingDelta * 100).toFixed(1)}%`
                      : '—'}
                  </div>
                </div>
                <div className="rounded-lg border bg-muted/20 p-2">
                  <div className="text-3xs text-muted-foreground">
                    {t('pelago.pipelines.evalTrajectoryMatch', 'Trajectory Match')}
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                    {(latestReport.aggregate.avgTrajectoryMatchRate * 100).toFixed(0)}%
                  </div>
                </div>
                <div className="rounded-lg border bg-muted/20 p-2">
                  <div className="text-3xs text-muted-foreground">
                    {t('pelago.pipelines.evalCostCompare', 'Cost (Base → Cand)')}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 font-mono text-2xs font-medium tabular-nums text-foreground">
                    <span>${latestReport.aggregate.totalBaselineCostUsd.toFixed(4)}</span>
                    <ArrowRight className="size-2.5 text-muted-foreground" aria-hidden />
                    <span>${latestReport.aggregate.totalCandidateCostUsd.toFixed(4)}</span>
                  </div>
                </div>
              </div>

              {latestReport.cases.length > 0 ? (
                <ul className="flex flex-col gap-1 border-t border-border/60 pt-2">
                  {latestReport.cases.map((c) => (
                    <li
                      key={c.baselineRunId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/20 px-2.5 py-1.5 text-3xs tabular-nums"
                    >
                      <span className="font-mono text-foreground">
                        {c.baselineRunId.slice(0, 14)}
                      </span>
                      <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                        <Badge variant={pelagoTaskStateBadgeVariant(c.candidateStatus)}>
                          <span>{pelagoTaskStateLabel(t, c.candidateStatus)}</span>
                        </Badge>
                        <span>
                          {c.baselineGatesPassed}/{c.baselineGatesTotal} → {c.candidateGatesPassed}/
                          {c.candidateGatesTotal}
                        </span>
                        <span className="font-mono">
                          ${c.baselineCostUsd.toFixed(4)} → ${c.candidateCostUsd.toFixed(4)}
                        </span>
                        {c.errorMessage ? (
                          <span className="max-w-44 truncate text-destructive">
                            {c.errorMessage}
                          </span>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('pelago.pipelines.close', 'Close')}
          </Button>
          <Button
            size="sm"
            disabled={offline || starting || selectedRunIds.length === 0}
            onClick={() => void handleStartEval()}
          >
            <FlaskConical className="size-3.5" aria-hidden />
            {t('pelago.pipelines.runEvalCompare', 'Run Sandbox Replay')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
