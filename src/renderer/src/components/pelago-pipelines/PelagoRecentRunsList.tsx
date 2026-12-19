// Reusable Recent Pipeline Runs list with trigger/status/search filters and incremental pagination.
import { useMemo, useState } from 'react'
import { Search, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoPipelineRun,
  PelagoPipelineTriggerKind
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { pelagoTaskStateBadgeVariant, pelagoTaskStateLabel } from './pelago-pipeline-status-styles'

type TriggerFilter = 'all' | 'manual' | 'schedule' | 'event' | 'a2a'
type StatusFilter = 'all' | 'active' | 'completed' | 'failed' | 'paused'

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

function matchesStatusFilter(status: PelagoPipelineRun['status'], filter: StatusFilter): boolean {
  if (filter === 'all') {
    return true
  }
  if (filter === 'active') {
    return status === 'submitted' || status === 'working'
  }
  if (filter === 'paused') {
    return status === 'input-required'
  }
  if (filter === 'failed') {
    return status === 'failed' || status === 'canceled'
  }
  return status === 'completed'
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
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [search, setSearch] = useState('')
  const pageKey = `${filter}:${statusFilter}:${search}:${maxItems}`
  const [pageState, setPageState] = useState<{ key: string; limit: number }>({
    key: pageKey,
    limit: maxItems
  })
  const visibleLimit = pageState.key === pageKey ? pageState.limit : maxItems

  const filteredRuns = useMemo(() => {
    const q = search.trim().toLowerCase()
    return runs.filter((item) => {
      if (!matchesTriggerFilter(item.triggerKind, filter)) {
        return false
      }
      if (!matchesStatusFilter(item.status, statusFilter)) {
        return false
      }
      if (!q) {
        return true
      }
      return (
        item.pipelineName.toLowerCase().includes(q) || item.runId.toLowerCase().includes(q)
      )
    })
  }, [runs, filter, statusFilter, search])

  const visibleRuns = filteredRuns.slice(0, visibleLimit)
  const remainingCount = filteredRuns.length - visibleRuns.length

  return (
    <section className="flex flex-col gap-2.5 rounded-xl border bg-card p-3.5 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-foreground">
          {t('pelago.pipelines.recentRuns', 'Recent Runs')}
        </h3>
        <Badge variant="outline">
          <span className="font-mono tabular-nums">
            {remainingCount > 0
              ? t('pelago.pipelines.showingRunsCount', 'Showing {{shown}} / {{total}}', {
                  shown: visibleRuns.length,
                  total: filteredRuns.length
                })
              : filteredRuns.length}
          </span>
        </Badge>
      </div>
      {runs.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative min-w-32 flex-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                density="compact"
                inset="leadingIcon"
                adornment="trailing"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('pelago.pipelines.searchRunsPlaceholder', 'Search runs…')}
                aria-label={t('pelago.pipelines.searchRunsPlaceholder', 'Search runs…')}
              />
              {search ? (
                <button
                  type="button"
                  aria-label={t('pelago.briefing.filterClearSearch', 'Clear search')}
                  onClick={() => setSearch('')}
                  className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3" aria-hidden />
                </button>
              ) : null}
            </div>
            <Select
              value={statusFilter}
              onValueChange={(val) => setStatusFilter(val as StatusFilter)}
            >
              <SelectTrigger
                size="xs"
                density="compact"
                className="min-w-24 w-auto"
                aria-label={t('pelago.pipelines.filterStatusAria', 'Filter runs by status')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {t('pelago.pipelines.statusFilterAll', 'All statuses')}
                </SelectItem>
                <SelectItem value="active">
                  {t('pelago.pipelines.statusFilterActive', 'Running')}
                </SelectItem>
                <SelectItem value="completed">
                  {t('pelago.pipelines.statusFilterCompleted', 'Completed')}
                </SelectItem>
                <SelectItem value="paused">
                  {t('pelago.pipelines.statusFilterPaused', 'Paused / Gate')}
                </SelectItem>
                <SelectItem value="failed">
                  {t('pelago.pipelines.statusFilterFailed', 'Failed / Canceled')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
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
        <>
          <ul className="flex flex-col gap-1.5">
            {visibleRuns.map((item) => {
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
          {remainingCount > 0 ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() =>
                setPageState({ key: pageKey, limit: visibleLimit + Math.max(15, maxItems) })
              }
            >
              {t('pelago.pipelines.showMoreRuns', 'Show more ({{remaining}} remaining)', {
                remaining: remainingCount
              })}
            </Button>
          ) : null}
        </>
      )}
    </section>
  )
}
