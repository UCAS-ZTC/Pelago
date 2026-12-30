// Unified Run History dashboard: one-line today summary, filters, quick "Needs you" / "Failed" toggles, partial-failure banner, and table.
import React, { useDeferredValue, useMemo, useRef, useState } from 'react'
import { AlertCircle, Search, X } from 'lucide-react'
import { RailPageBody, RailPageNotice, RAIL_PAGE_GUTTER_X } from '@/components/rail-page/RailPage'
import { RailPageSearch } from '@/components/rail-page/RailPageSearch'
import { RailPageFilterButton, RailPageToolbar } from '@/components/rail-page/RailPageToolbar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import {
  UNIFIED_RUN_KINDS,
  UNIFIED_RUN_OUTCOMES,
  UNIFIED_RUN_TIME_RANGES,
  type UnifiedRunItem,
  type UnifiedRunKind,
  type UnifiedRunOutcome,
  type UnifiedRunTimeRange,
  type UnifiedRunTodaySummary
} from '../../../../../shared/automations/unified-run-history'
import { unifiedRunKindLabel, unifiedRunOutcomeLabel } from './UnifiedRunOutcomeCell'
import { UnifiedRunsTable } from './UnifiedRunsTable'
import type { UnifiedRunsFilterState, UnifiedRunsHostError } from './use-unified-runs-dashboard'

function timeRangeLabel(range: UnifiedRunTimeRange, t: ReturnType<typeof useTranslate>): string {
  switch (range) {
    case 'all':
      return t('automations.unifiedRuns.time.all', 'All time')
    case 'today':
      return t('automations.unifiedRuns.time.today', 'Today')
    case '24h':
      return t('automations.unifiedRuns.time.24h', 'Last 24 hours')
    case '7d':
      return t('automations.unifiedRuns.time.7d', 'Last 7 days')
    case '30d':
      return t('automations.unifiedRuns.time.30d', 'Last 30 days')
  }
}

export function UnifiedRunsDashboard({
  tabs,
  notice,
  bots,
  items,
  todaySummary,
  sourceErrors,
  loading,
  loadingMore,
  hasMore,
  filters,
  onFiltersChange,
  onLoadMore,
  onOpenRun
}: {
  tabs: React.ReactNode
  notice: React.ReactNode
  bots: readonly Bot[]
  items: readonly UnifiedRunItem[]
  todaySummary: UnifiedRunTodaySummary
  sourceErrors: readonly UnifiedRunsHostError[]
  loading: boolean
  loadingMore: boolean
  hasMore: boolean
  filters: UnifiedRunsFilterState
  onFiltersChange: (next: UnifiedRunsFilterState) => void
  onLoadMore: () => void
  onOpenRun: (item: UnifiedRunItem) => void
}): React.JSX.Element {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const [searchInput, setSearchInput] = useState(filters.query)
  const deferredSearch = useDeferredValue(searchInput)

  // Keep parent filter query synchronized without forcing an extra effect cycle on every keystroke.
  React.useEffect(() => {
    if (deferredSearch !== filters.query) {
      onFiltersChange({ ...filters, query: deferredSearch })
    }
  }, [deferredSearch, filters, onFiltersChange])

  const employeeOptions = useMemo(() => {
    const byId = new Map<string, string>()
    for (const bot of bots) {
      byId.set(bot.id, bot.name)
    }
    for (const item of items) {
      if (item.botId && !byId.has(item.botId)) {
        byId.set(item.botId, item.botName || item.botId)
      }
    }
    return [...byId.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [bots, items])

  const activeFilterCount =
    (filters.kind !== 'all' ? 1 : 0) +
    (filters.botId !== 'all' ? 1 : 0) +
    (filters.outcome !== 'all' ? 1 : 0) +
    (filters.timeRange !== 'all' ? 1 : 0)
  const hasAnyFilter = activeFilterCount > 0 || filters.query.trim().length > 0

  const toggleQuickOutcome = (target: 'needs_owner' | 'failed'): void => {
    onFiltersChange({
      ...filters,
      outcome: filters.outcome === target ? 'all' : target
    })
  }

  const clearAllFilters = (): void => {
    setSearchInput('')
    onFiltersChange({
      kind: 'all',
      botId: 'all',
      outcome: 'all',
      timeRange: 'all',
      query: ''
    })
  }

  return (
    <>
      <RailPageToolbar
        start={tabs}
        end={
          <>
            <Button
              type="button"
              variant={filters.outcome === 'needs_owner' ? 'default' : 'outline'}
              size="toolbar"
              aria-pressed={filters.outcome === 'needs_owner'}
              data-unified-runs-quick-filter="needs_owner"
              onClick={() => toggleQuickOutcome('needs_owner')}
            >
              <span>{t('automations.unifiedRuns.quickNeedsYou', 'Needs you')}</span>
              {todaySummary.needsOwner > 0 ? (
                <span className="tabular-nums">({todaySummary.needsOwner})</span>
              ) : null}
            </Button>
            <Button
              type="button"
              variant={filters.outcome === 'failed' ? 'destructive' : 'outline'}
              size="toolbar"
              aria-pressed={filters.outcome === 'failed'}
              data-unified-runs-quick-filter="failed"
              onClick={() => toggleQuickOutcome('failed')}
            >
              <span>{t('automations.unifiedRuns.quickFailed', 'Failed')}</span>
              {todaySummary.failed > 0 ? (
                <span className="tabular-nums">({todaySummary.failed})</span>
              ) : null}
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <RailPageFilterButton activeCount={activeFilterCount} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    {t('automations.unifiedRuns.filter.kind', 'Type')}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuRadioGroup
                      value={filters.kind}
                      onValueChange={(value) =>
                        onFiltersChange({ ...filters, kind: value as UnifiedRunKind | 'all' })
                      }
                    >
                      <DropdownMenuRadioItem value="all">
                        {t('automations.unifiedRuns.filter.allKinds', 'All types')}
                      </DropdownMenuRadioItem>
                      {UNIFIED_RUN_KINDS.map((kind) => (
                        <DropdownMenuRadioItem key={kind} value={kind}>
                          {unifiedRunKindLabel(kind, t)}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>

                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    {t('automations.unifiedRuns.filter.employee', 'Employee')}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <div className="scrollbar-sleek max-h-72 overflow-y-auto">
                      <DropdownMenuRadioGroup
                        value={filters.botId}
                        onValueChange={(value) => onFiltersChange({ ...filters, botId: value })}
                      >
                        <DropdownMenuRadioItem value="all">
                          {t('automations.unifiedRuns.filter.allEmployees', 'All employees')}
                        </DropdownMenuRadioItem>
                        {employeeOptions.map((emp) => (
                          <DropdownMenuRadioItem key={emp.id} value={emp.id}>
                            {emp.name}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </div>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>

                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    {t('automations.unifiedRuns.filter.outcome', 'Outcome')}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuRadioGroup
                      value={filters.outcome}
                      onValueChange={(value) =>
                        onFiltersChange({
                          ...filters,
                          outcome: value as UnifiedRunOutcome | 'all'
                        })
                      }
                    >
                      <DropdownMenuRadioItem value="all">
                        {t('automations.unifiedRuns.filter.allOutcomes', 'All outcomes')}
                      </DropdownMenuRadioItem>
                      {UNIFIED_RUN_OUTCOMES.map((outcome) => (
                        <DropdownMenuRadioItem key={outcome} value={outcome}>
                          {unifiedRunOutcomeLabel(outcome, t)}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>

                <DropdownMenuSeparator />

                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    {t('automations.unifiedRuns.filter.time', 'Time')}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuRadioGroup
                      value={filters.timeRange}
                      onValueChange={(value) =>
                        onFiltersChange({ ...filters, timeRange: value as UnifiedRunTimeRange })
                      }
                    >
                      {UNIFIED_RUN_TIME_RANGES.map((range) => (
                        <DropdownMenuRadioItem key={range} value={range}>
                          {timeRangeLabel(range, t)}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </DropdownMenuContent>
            </DropdownMenu>

            {hasAnyFilter ? (
              <Button
                type="button"
                variant="ghost"
                size="toolbar"
                onClick={clearAllFilters}
                data-unified-runs-clear-filters=""
              >
                <X className="size-3.5" aria-hidden />
                <span>{t('automations.unifiedRuns.clearFilters', 'Clear')}</span>
              </Button>
            ) : null}

            <RailPageSearch
              inputRef={inputRef}
              hasValue={searchInput !== ''}
              focusTarget="automations"
            >
              <div className="relative w-full">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={inputRef}
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder={t(
                    'auto.components.automations.AutomationRunsDashboard.search',
                    'Search runs…'
                  )}
                  aria-label={t(
                    'auto.components.automations.AutomationRunsDashboard.searchLabel',
                    'Search runs'
                  )}
                  data-automations-page-search=""
                  data-rail-page-focus-target=""
                  density="compact"
                  surface="background"
                  inset="leadingIcon"
                  adornment={searchInput === '' ? 'shortcut' : 'none'}
                />
              </div>
            </RailPageSearch>
          </>
        }
      />

      <RailPageNotice>{notice}</RailPageNotice>

      <RailPageBody>
        {/* Top one-line today summary: Total, Done, Needs you, Failed, Running */}
        <div
          data-unified-runs-today-summary=""
          className={cn(
            'my-2.5 flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1.5 rounded-lg border border-border/60 bg-card px-3.5 py-2 text-xs text-card-foreground',
            RAIL_PAGE_GUTTER_X
          )}
        >
          <span className="font-medium text-muted-foreground">
            {t('automations.unifiedRuns.todayLabel', 'Today')}
          </span>
          <span className="tabular-nums">
            {t('automations.unifiedRuns.summaryTotal', 'Total {{count}}', {
              count: todaySummary.total
            })}
          </span>
          <span className="text-status-success tabular-nums">
            {t('automations.unifiedRuns.summaryDone', 'Done {{count}}', {
              count: todaySummary.done
            })}
          </span>
          <span className="text-status-warning-text tabular-nums">
            {t('automations.unifiedRuns.summaryNeedsYou', 'Needs you {{count}}', {
              count: todaySummary.needsOwner
            })}
          </span>
          <span className="text-destructive tabular-nums">
            {t('automations.unifiedRuns.summaryFailed', 'Failed {{count}}', {
              count: todaySummary.failed
            })}
          </span>
          <span className="text-primary tabular-nums">
            {t('automations.unifiedRuns.summaryRunning', 'Running {{count}}', {
              count: todaySummary.running
            })}
          </span>
        </div>

        {sourceErrors.length > 0 ? (
          <RailPageNotice>
            <div
              role="alert"
              data-unified-runs-source-errors=""
              className="mb-2 flex items-start gap-2 rounded-md border border-status-warning-border bg-status-warning-background px-3 py-2 text-xs text-status-warning-text"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <ul className="flex flex-col gap-1">
                  {sourceErrors.map((err, index) => (
                    <li
                      key={`${err.hostId ?? 'local'}-${err.source}-${index}`}
                      className="flex flex-col gap-0.5"
                    >
                      <span className="font-medium">
                        {err.hostLabel ? `[${err.hostLabel}] ` : ''}
                        {t(
                          'automations.unifiedRuns.sourceLoadFailed',
                          'Could not load {{source}} records; other records are still shown.',
                          { source: unifiedRunKindLabel(err.source, t) }
                        )}
                      </span>
                      {err.message ? (
                        <details className="text-2xs text-muted-foreground">
                          <summary className="cursor-pointer select-none">
                            {t('automations.unifiedRuns.sourceLoadFailedDetails', 'Technical details')}
                          </summary>
                          <div className="mt-0.5 break-words font-mono">{err.message}</div>
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </RailPageNotice>
        ) : null}

        <UnifiedRunsTable
          items={items}
          loading={loading}
          loadingMore={loadingMore}
          hasMore={hasMore}
          hasSourceErrors={sourceErrors.length > 0}
          hasActiveFilters={hasAnyFilter}
          onLoadMore={onLoadMore}
          onOpenRun={onOpenRun}
        />
      </RailPageBody>
    </>
  )
}
