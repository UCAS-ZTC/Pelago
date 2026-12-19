// Comparison metrics & per-case diff summary card inside PelagoPipelineEvalDialog.
import { ArrowRight, Loader2, TrendingDown } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PelagoPipelineEvalReport } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { formatLocalizedPipelineRunError } from './pelago-pipeline-localized-messages'
import { pelagoTaskStateBadgeVariant, pelagoTaskStateLabel } from './pelago-pipeline-status-styles'

export function PelagoPipelineEvalReportCard({
  report
}: {
  report: PelagoPipelineEvalReport
}): React.JSX.Element {
  const t = useTranslate()
  const savingsPct = report.aggregate.totalCostSavingsPct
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
    <div className="@container flex flex-col gap-2.5 rounded-xl border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {report.status === 'working' ? (
            <Loader2
              className="size-3.5 animate-spin text-primary motion-reduce:animate-none"
              aria-hidden
            />
          ) : (
            <TrendingDown className="size-3.5 text-[var(--status-success)]" aria-hidden />
          )}
          <span className="text-xs font-semibold text-foreground">
            {t('pelago.pipelines.evalLatestResult', 'Latest Comparison')} ({report.evalId})
          </span>
        </div>
        <Badge variant={pelagoTaskStateBadgeVariant(report.status)}>
          <span>{pelagoTaskStateLabel(t, report.status)}</span>
        </Badge>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10.5rem),1fr))] gap-2">
        <div className="rounded-lg border bg-muted/20 p-2">
          <div className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.evalSavings', 'FinOps Savings')}
          </div>
          <div
            className={cn('mt-0.5 font-mono text-sm font-semibold tabular-nums', savingsToneClass)}
          >
            {savingsText}
          </div>
        </div>
        <div
          className="rounded-lg border bg-muted/20 p-2"
          title={t(
            'pelago.pipelines.evalOutputSimilarityTooltip',
            'Deterministic 0-token consistency score combining lexical overlap, numeric proximity, and polarity/negation agreement.'
          )}
        >
          <div className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.evalOutputSimilarity', 'Output Match')}
          </div>
          <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
            {report.aggregate.avgOutputSimilarityScore != null
              ? `${(report.aggregate.avgOutputSimilarityScore * 100).toFixed(0)}%`
              : '—'}
          </div>
          <div className="mt-0.5 text-[10px] leading-tight text-muted-foreground">
            {t('pelago.pipelines.evalOutputSimilarityDims', 'Lexical · Numeric · Polarity')}
          </div>
        </div>
        <div className="rounded-lg border bg-muted/20 p-2">
          <div className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.evalGroundingDelta', 'Grounding Delta')}
          </div>
          <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
            {report.aggregate.avgGroundingDelta !== null
              ? `${report.aggregate.avgGroundingDelta >= 0 ? '+' : ''}${(report.aggregate.avgGroundingDelta * 100).toFixed(1)}%`
              : '—'}
          </div>
        </div>
        <div className="rounded-lg border bg-muted/20 p-2">
          <div className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.evalTrajectoryMatch', 'Trajectory Match')}
          </div>
          <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
            {(report.aggregate.avgTrajectoryMatchRate * 100).toFixed(0)}%
          </div>
        </div>
        <div className="min-w-0 rounded-lg border bg-muted/20 p-2">
          <div className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.evalCostCompare', 'Cost (Base → Cand)')}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1 font-mono text-2xs font-medium tabular-nums text-foreground">
            <span className="min-w-0">${report.aggregate.totalBaselineCostUsd.toFixed(4)}</span>
            <ArrowRight className="size-2.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0">${report.aggregate.totalCandidateCostUsd.toFixed(4)}</span>
          </div>
        </div>
      </div>

      {(report.aggregate.skippedShellGatesTotal ?? 0) > 0 ||
      (report.aggregate.simulatedRemoteStepsTotal ?? 0) > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-3xs">
          {(report.aggregate.skippedShellGatesTotal ?? 0) > 0 ? (
            <Badge variant="outline">
              {t('pelago.pipelines.evalShellSkippedBadge', '{{n}} shell gate(s) skipped (not executed)', {
                n: report.aggregate.skippedShellGatesTotal ?? 0
              })}
            </Badge>
          ) : null}
          {(report.aggregate.simulatedRemoteStepsTotal ?? 0) > 0 ? (
            <Badge variant="outline">
              {t(
                'pelago.pipelines.evalRemoteSimBadge',
                '{{n}} remote A2A step(s) simulated (excluded from savings)',
                { n: report.aggregate.simulatedRemoteStepsTotal ?? 0 }
              )}
            </Badge>
          ) : null}
        </div>
      ) : null}

      {report.cases.length > 0 ? (
        <ul className="flex flex-col gap-1 border-t border-border/60 pt-2">
          {report.cases.map((c) => (
            <li
              key={c.baselineRunId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/20 px-2.5 py-1.5 text-3xs tabular-nums"
            >
              <span className="font-mono text-foreground">{c.baselineRunId.slice(0, 14)}</span>
              <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                <Badge variant={pelagoTaskStateBadgeVariant(c.candidateStatus)}>
                  <span>{pelagoTaskStateLabel(t, c.candidateStatus)}</span>
                </Badge>
                <span>
                  {c.baselineGatesPassed}/{c.baselineGatesTotal} → {c.candidateGatesPassed}/
                  {c.candidateGatesTotal}
                  {(c.skippedShellGates ?? 0) > 0 ? ` (${c.skippedShellGates} skip)` : ''}
                </span>
                {c.outputSimilarityScore != null ? (
                  <span className="font-mono">
                    {t('pelago.pipelines.evalSimShort', 'Match')}{' '}
                    {(c.outputSimilarityScore * 100).toFixed(0)}%
                  </span>
                ) : null}
                {(c.simulatedRemoteSteps ?? 0) > 0 ? (
                  <Badge variant="outline">
                    {t('pelago.pipelines.evalRemoteSimShort', 'A2A sim')}
                  </Badge>
                ) : null}
                <span className="font-mono">
                  ${c.baselineCostUsd.toFixed(4)} → ${c.candidateCostUsd.toFixed(4)}
                </span>
                {c.errorMessage ? (
                  <span className="min-w-0 flex-1 break-words text-destructive">
                    {formatLocalizedPipelineRunError(t, c.errorMessage)}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
