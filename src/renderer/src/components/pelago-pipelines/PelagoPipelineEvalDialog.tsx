// 1-Click Model-Swap Replay Eval Dialog (dryRunSinks sandbox comparing Grounding Rate, Gates, Latency & FinOps Savings).
import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, FlaskConical, ShieldCheck } from 'lucide-react'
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
  applyPelagoPipelineEval,
  listPelagoPipelineEvals,
  startPelagoPipelineEval,
  type PelagoPipelinesRpcTarget
} from './pelago-pipelines-client'
import { PelagoPipelineEvalReportCard } from './PelagoPipelineEvalReportCard'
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
  const [skipShellGates, setSkipShellGates] = useState(true)
  const [reports, setReports] = useState<PelagoPipelineEvalReport[]>([])
  const [starting, setStarting] = useState(false)
  const [applying, setApplying] = useState(false)
  const seqRef = useRef(0)
  const envId = target.kind === 'environment' ? target.environmentId : null
  const stableTarget = useMemo<PelagoPipelinesRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )

  useEffect(() => {
    if (!open || !pipelineId || offline) {
      return
    }
    const load = () => {
      const seq = (seqRef.current += 1)
      void listPelagoPipelineEvals(pipelineId, stableTarget)
        .then((evalRes) => {
          if (seq === seqRef.current) {
            setReports(evalRes.reports)
          }
        })
        .catch(() => undefined)
    }
    load()
    const unsubscribe = onBotsChanged(load, hostId, { kinds: ['pipelines'] })
    return () => {
      seqRef.current += 1
      unsubscribe()
    }
  }, [hostId, offline, open, pipelineId, stableTarget])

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
              skipShellGates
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
  const canApplyLatest = latestReport?.status === 'completed' && !offline && !applying

  const handleApplyEval = async () => {
    if (!latestReport || latestReport.status !== 'completed' || applying) {
      return
    }
    setApplying(true)
    await runWithFinally(
      async () => {
        try {
          const res = await applyPelagoPipelineEval(latestReport.evalId, undefined, target)
          const updatedLabels = res.updatedStepIds ?? []
          const rawUpdatedPipelines: unknown = Reflect.get(res, 'updatedPipelines')
          const updatedPipelinesCount = Array.isArray(rawUpdatedPipelines)
            ? rawUpdatedPipelines.length
            : 1
          if (updatedLabels.length === 0) {
            toast.error(
              t(
                'pelago.pipelines.evalApplyNoMatches',
                'No matching agent steps were updated. Check governance approvals or pipeline steps.'
              )
            )
            return
          }
          const summaryList = updatedLabels.slice(0, 6).join(', ')
          const suffix = updatedLabels.length > 6 ? ` +${updatedLabels.length - 6}` : ''
          const rootOnly =
            updatedPipelinesCount <= 1 && !updatedLabels.some((label) => label.includes('/'))
          toast.success(
            rootOnly
              ? t(
                  'pelago.pipelines.evalApplied',
                  'Applied candidate model to {{n}} step(s) (v{{v}}): {{nodes}}',
                  {
                    n: updatedLabels.length,
                    v: res.pipeline.version,
                    nodes: `${summaryList}${suffix}`
                  }
                )
              : t(
                  'pelago.pipelines.evalAppliedMulti',
                  'Applied candidate model to {{n}} step(s) across {{p}} pipeline(s): {{nodes}}',
                  {
                    n: updatedLabels.length,
                    p: updatedPipelinesCount,
                    nodes: `${summaryList}${suffix}`
                  }
                )
          )
          onClose()
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.pipelines.evalApplyFailed', 'Failed to apply candidate model.')
          )
        }
      },
      () => setApplying(false)
    )
  }

  const displayedRuns = useMemo(() => {
    const top = candidateRuns.slice(0, 10)
    if (!initialRunId || top.some((r) => r.runId === initialRunId)) {
      return top
    }
    const extra = candidateRuns.find((r) => r.runId === initialRunId)
    return extra ? [extra, ...top.slice(0, 9)] : top
  }, [candidateRuns, initialRunId])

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
          <div className="flex flex-col gap-2 rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-background)] px-3 py-2 text-2xs text-foreground">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-3.5 shrink-0 text-[var(--status-success)]" aria-hidden />
              <span>
                {t(
                  'pelago.pipelines.evalSandboxGuarantee',
                  'Sandbox isolated: Live Cards, Shared Brain, Verified Artifact writes, FinOps ledger, and IM alerts are disabled with zero production side effects.'
                )}
              </span>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-3xs text-muted-foreground">
              <input
                type="checkbox"
                checked={skipShellGates}
                onChange={(e) => setSkipShellGates(e.target.checked)}
                className="size-3.5 rounded border-border accent-primary"
              />
              <span>
                {t(
                  'pelago.pipelines.evalSkipShellToggle',
                  'Skip shell gates in sandbox (marked honestly as skipped, not counted as passed)'
                )}
              </span>
            </label>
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
                displayedRuns.map((r) => {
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
          {latestReport ? <PelagoPipelineEvalReportCard report={latestReport} /> : null}
        </div>

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('pelago.pipelines.close', 'Close')}
          </Button>
          {latestReport?.status === 'completed' ? (
            <Button
              variant="outline"
              size="sm"
              disabled={!canApplyLatest}
              onClick={() => void handleApplyEval()}
            >
              <CheckCircle2 className="size-3.5 text-[var(--status-success)]" aria-hidden />
              {t('pelago.pipelines.evalApplyBtn', 'Apply Model to Pipeline')}
            </Button>
          ) : null}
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
