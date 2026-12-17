// Preflight compatibility warning, baseline run picker & historical report switcher for PelagoPipelineEvalDialog.
import { AlertTriangle, History } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  PelagoPipelineEvalReport,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { EvalPreflightSummary } from './pelago-pipeline-eval-preflight'
import { pelagoTaskStateBadgeVariant, pelagoTaskStateLabel } from './pelago-pipeline-status-styles'

export function PelagoPipelineEvalPreflightBanner({
  summary
}: {
  summary: EvalPreflightSummary
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!summary.hasLimitations) {
    return null
  }
  const notices: string[] = []
  if (summary.delegationStepCount > 0) {
    notices.push(
      t(
        'pelago.pipelines.evalPreflightDelegation',
        '{{n}} delegation/headless agent step(s): full tool-session side effects are not isolated like direct LLM turns.',
        { n: summary.delegationStepCount }
      )
    )
  }
  if (summary.humanApprovalCount > 0) {
    notices.push(
      t(
        'pelago.pipelines.evalPreflightApproval',
        '{{n}} human_approval gate(s): sandbox replay cannot auto-approve manual gates and may pause or fail.',
        { n: summary.humanApprovalCount }
      )
    )
  }
  if (summary.remoteAgentStepCount > 0) {
    notices.push(
      t(
        'pelago.pipelines.evalPreflightRemote',
        '{{n}} remote A2A step(s): remote calls are simulated in dry-run sandbox and excluded from cost savings.',
        { n: summary.remoteAgentStepCount }
      )
    )
  }
  return (
    <div
      role="status"
      className="flex flex-col gap-1 rounded-lg border border-status-warning-border bg-status-warning-background px-3 py-2 text-3xs text-foreground"
    >
      <div className="flex items-center gap-1.5 font-medium">
        <AlertTriangle className="size-3.5 shrink-0 text-status-warning" aria-hidden />
        <span>
          {t(
            'pelago.pipelines.evalPreflightTitle',
            'Sandbox replay compatibility notice'
          )}
        </span>
      </div>
      <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
        {notices.map((msg) => (
          <li key={msg}>{msg}</li>
        ))}
      </ul>
    </div>
  )
}

export function PelagoPipelineEvalHistoryStrip({
  reports,
  activeEvalId,
  onSelect
}: {
  reports: readonly PelagoPipelineEvalReport[]
  activeEvalId: string | null
  onSelect: (evalId: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (reports.length <= 1) {
    return null
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 text-2xs font-semibold text-foreground">
        <History className="size-3 text-muted-foreground" aria-hidden />
        <span>
          {t('pelago.pipelines.evalHistoryTitle', 'Eval History ({{n}})', {
            n: reports.length
          })}
        </span>
      </div>
      <div
        role="tablist"
        aria-label={t('pelago.pipelines.evalHistoryTitle', 'Eval History ({{n}})', {
          n: reports.length
        })}
        className="flex flex-wrap gap-1.5"
      >
        {reports.slice(0, 8).map((rep) => {
          const selected = rep.evalId === activeEvalId
          const matchPct =
            rep.aggregate.avgOutputSimilarityScore != null
              ? `${(rep.aggregate.avgOutputSimilarityScore * 100).toFixed(0)}%`
              : null
          return (
            <button
              key={rep.evalId}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onSelect(rep.evalId)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-3xs transition-colors',
                selected
                  ? 'border-primary/60 bg-primary/10 text-foreground'
                  : 'border-border bg-muted/20 text-muted-foreground hover:text-foreground'
              )}
            >
              <span className="font-mono">{rep.evalId.slice(0, 12)}</span>
              <Badge variant={pelagoTaskStateBadgeVariant(rep.status)}>
                <span>{pelagoTaskStateLabel(t, rep.status)}</span>
              </Badge>
              {matchPct ? <span className="font-mono tabular-nums">{matchPct}</span> : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function PelagoPipelineEvalRunPicker({
  replayableRuns,
  displayedRuns,
  selectedRunIds,
  onToggleRun
}: {
  replayableRuns: readonly PelagoPipelineRun[]
  displayedRuns: readonly PelagoPipelineRun[]
  selectedRunIds: readonly string[]
  onToggleRun: (runId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-2xs font-semibold text-foreground">
        {t('pelago.pipelines.evalPickRuns', 'Baseline Runs to Replay ({{n}}/5)', {
          n: selectedRunIds.length
        })}
      </span>
      <div className="scrollbar-sleek flex max-h-36 flex-col gap-1 overflow-y-auto rounded-lg border p-2">
        {replayableRuns.length === 0 ? (
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.pipelines.evalNoCompletedRuns',
              'Complete at least one production run of this pipeline first.'
            )}
          </p>
        ) : (
          displayedRuns.map((r) => {
            const checked = selectedRunIds.includes(r.runId)
            return (
              <button
                key={r.runId}
                type="button"
                aria-pressed={checked}
                onClick={() => onToggleRun(r.runId)}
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
  )
}
