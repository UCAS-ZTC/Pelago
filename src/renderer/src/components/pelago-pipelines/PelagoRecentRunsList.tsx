// Reusable Recent Pipeline Runs list with All/Manual/Cron/Event/A2A trigger filter pills.
import { useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoPipelineRun,
  PelagoPipelineTriggerKind
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { pelagoTaskStateBadgeVariant, pelagoTaskStateLabel } from './pelago-pipeline-status-styles'

type TriggerFilter = 'all' | 'manual' | 'schedule' | 'event' | 'a2a'

const FILTER_OPTIONS: readonly {
  id: TriggerFilter
  labelKey: string
  fallback: string
}[] = [
  { id: 'all', labelKey: 'pelago.pipelines.filterAll', fallback: 'All' },
  { id: 'manual', labelKey: 'pelago.pipelines.filterManual', fallback: 'Manual' },
  { id: 'schedule', labelKey: 'pelago.pipelines.filterSchedule', fallback: 'Cron' },
  { id: 'event', labelKey: 'pelago.pipelines.filterEvent', fallback: 'Event' },
  { id: 'a2a', labelKey: 'pelago.pipelines.filterA2a', fallback: 'A2A' }
]

function matchesTriggerFilter(kind: PelagoPipelineTriggerKind, filter: TriggerFilter): boolean {
  if (filter === 'all') {
    return true
  }
  if (filter === 'manual') {
    return kind === 'owner' || kind === 'bot' || kind === 'im'
  }
  return kind === filter
}

function triggerKindTag(
  t: ReturnType<typeof useTranslate>,
  kind: PelagoPipelineTriggerKind
): string | null {
  switch (kind) {
    case 'schedule':
      return t('pelago.pipelines.triggerSchedule', 'cron')
    case 'event':
      return t('pelago.pipelines.triggerEvent', 'event')
    case 'a2a':
      return t('pelago.pipelines.triggerA2a', 'a2a')
    case 'subpipeline':
      return t('pelago.pipelines.triggerSubpipeline', 'sub')
    case 'im':
      return t('pelago.pipelines.triggerIm', 'im')
    default:
      return null
  }
}

export function PelagoRecentRunsList({
  runs,
  maxItems = 15,
  onSelectRun
}: {
  runs: readonly PelagoPipelineRun[]
  maxItems?: number
  onSelectRun: (runId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [filter, setFilter] = useState<TriggerFilter>('all')

  const filteredRuns = useMemo(
    () => runs.filter((item) => matchesTriggerFilter(item.triggerKind, filter)),
    [runs, filter]
  )

  return (
    <section className="flex flex-col gap-2.5 rounded-xl border bg-card p-3.5 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-foreground">
          {t('pelago.pipelines.recentRuns', 'Recent Runs')}
        </h3>
        <Badge variant="outline">
          <span className="font-mono tabular-nums">{filteredRuns.length}</span>
        </Badge>
      </div>
      {runs.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          {FILTER_OPTIONS.map((opt) => (
            <Button
              key={opt.id}
              size="xs"
              variant={filter === opt.id ? 'secondary' : 'ghost'}
              onClick={() => setFilter(opt.id)}
            >
              {t(opt.labelKey, opt.fallback)}
            </Button>
          ))}
        </div>
      ) : null}
      {filteredRuns.length === 0 ? (
        <p className="py-5 text-center text-2xs text-muted-foreground">
          {runs.length === 0
            ? t(
                'pelago.pipelines.noRunsYet',
                'No pipeline runs yet. Deploy a blueprint or click Run to watch live step execution.'
              )
            : t(
                'pelago.pipelines.noRunsForFilter',
                'No pipeline runs match the selected trigger filter.'
              )}
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {filteredRuns.slice(0, maxItems).map((item) => {
            const triggerLabel = triggerKindTag(t, item.triggerKind)
            return (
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
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-3xs text-muted-foreground tabular-nums">
                      <span>{item.runId.slice(0, 12)}</span>
                      <span>${item.totalCostUsd.toFixed(4)}</span>
                      {triggerLabel ? (
                        <Badge variant="outline">
                          <span>{triggerLabel}</span>
                        </Badge>
                      ) : null}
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
            )
          })}
        </ul>
      )}
    </section>
  )
}
