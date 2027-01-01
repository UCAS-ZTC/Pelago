// Scrollable table rendering merged automatic + delegated runs with keyset load-more.
import React, { useCallback, useEffect, useMemo, useRef } from 'react'
import { Loader2 } from 'lucide-react'
import { RailPageScroll } from '@/components/rail-page/RailPage'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { LIST_TABLE_SPAN_TRACKS_CLASS } from '@/lib/list-interaction/list-table-layout'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { UnifiedRunItem } from '../../../../../shared/automations/unified-run-history'
import { automationRowHostId } from '../automations-page-navigation'
import type { AutomationListRow } from '../listing/automation-list-row-identity'
import { formatAutomationDateTime } from '../automation-page-parts'
import { automationRunFocusKey } from './automations-reveal-run'
import { useRevealAutomationRun } from './use-reveal-automation-run'
import {
  UnifiedRunCostCell,
  UnifiedRunDeliverablesCell,
  UnifiedRunKindBadge,
  UnifiedRunOutcomeCell,
  formatUnifiedRunDuration,
  formatUnifiedRunSubtext
} from './UnifiedRunOutcomeCell'

// What | Who | When | Duration | Outcome | Cost | Deliverables
const UNIFIED_RUNS_GRID_CLASS = `grid ${LIST_TABLE_SPAN_TRACKS_CLASS} grid-cols-[minmax(12rem,1.9fr)_minmax(6rem,0.8fr)_minmax(7.5rem,0.9fr)_minmax(4.25rem,0.55fr)_minmax(6.5rem,0.85fr)_minmax(4.5rem,0.6fr)_minmax(7rem,0.95fr)] gap-3`

const EMPTY_ROWS: readonly AutomationListRow[] = []

export function UnifiedRunsTable({
  items,
  rows = EMPTY_ROWS,
  loading,
  loadingMore,
  hasMore,
  hasSourceErrors,
  hasActiveFilters,
  onLoadMore,
  onOpenRun
}: {
  items: readonly UnifiedRunItem[]
  rows?: readonly AutomationListRow[]
  loading: boolean
  loadingMore: boolean
  hasMore: boolean
  hasSourceErrors: boolean
  hasActiveFilters: boolean
  onLoadMore: () => void
  onOpenRun: (item: UnifiedRunItem) => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const loadMoreGuardRef = useRef(false)
  const listContainerRef = useRef<HTMLDivElement>(null)

  const rowKeyByHostAndAutomation = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of rows) {
      const hostId = automationRowHostId(row) ?? LOCAL_EXECUTION_HOST_ID
      map.set(`${hostId}\0${row.automation.id}`, row.key)
    }
    return map
  }, [rows])

  const focusMeta = useMemo(
    () =>
      items.map((item) => {
        if (item.openTarget.kind !== 'automation_run') {
          return { runId: undefined, runKey: undefined }
        }
        const hostId =
          (item.hostId ? normalizeExecutionHostId(item.hostId) : null) ?? LOCAL_EXECUTION_HOST_ID
        const rowKey = rowKeyByHostAndAutomation.get(`${hostId}\0${item.openTarget.automationId}`)
        return {
          runId: item.openTarget.runId,
          runKey: rowKey ? automationRunFocusKey(rowKey, item.openTarget.runId) : undefined
        }
      }),
    [items, rowKeyByHostAndAutomation]
  )

  const indexOfRun = useCallback(
    (runId: string, runKey: string | undefined) =>
      focusMeta.findIndex((meta) =>
        runKey ? meta.runKey === runKey || (meta.runKey === undefined && meta.runId === runId) : meta.runId === runId
      ),
    [focusMeta]
  )
  const scrollToRunIndex = useCallback((index: number) => {
    const button = listContainerRef.current?.querySelectorAll<HTMLButtonElement>(
      '[data-testid="unified-runs-row"]'
    )[index]
    button?.scrollIntoView?.({ block: 'nearest' })
  }, [])
  useRevealAutomationRun(indexOfRun, scrollToRunIndex)

  useEffect(() => {
    if (!loadingMore) {
      loadMoreGuardRef.current = false
    }
  }, [loadingMore])

  return (
    <div className="flex min-h-[15rem] flex-1 flex-col overflow-hidden">
      <RailPageScroll
        className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-auto"
        onScroll={(event) => {
          const { clientHeight, scrollHeight, scrollTop } = event.currentTarget
          const nearEnd = scrollHeight - scrollTop - clientHeight < 360
          if (hasMore && !loading && !loadingMore && nearEnd && !loadMoreGuardRef.current) {
            loadMoreGuardRef.current = true
            onLoadMore()
          }
        }}
      >
        <div
          className={cn(
            UNIFIED_RUNS_GRID_CLASS,
            'sticky top-0 z-10 shrink-0 border-b border-border/60 bg-background rail-page-row-gutter py-2 text-2xs font-semibold tracking-wider text-muted-foreground uppercase'
          )}
        >
          <div>{t('automations.unifiedRuns.col.what', 'Item')}</div>
          <div>{t('automations.unifiedRuns.col.who', 'Employee')}</div>
          <div>{t('automations.unifiedRuns.col.when', 'Started')}</div>
          <div>{t('automations.unifiedRuns.col.duration', 'Duration')}</div>
          <div>{t('automations.unifiedRuns.col.outcome', 'Outcome')}</div>
          <div className="text-right">{t('automations.unifiedRuns.col.cost', 'Cost')}</div>
          <div>{t('automations.unifiedRuns.col.deliverables', 'Files')}</div>
        </div>

        {loading && items.length === 0 ? (
          <div
            role="status"
            className="flex min-h-0 flex-1 items-center justify-center gap-2 py-12 text-sm text-muted-foreground"
          >
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t('auto.components.automations.AutomationRunsDashboard.loading', 'Loading runs…')}
          </div>
        ) : items.length === 0 ? (
          hasSourceErrors ? (
            <div
              data-unified-runs-partial-empty=""
              className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-6 py-12 text-center"
            >
              <div className="text-sm font-medium text-foreground">
                {t(
                  'automations.unifiedRuns.someSourcesFailedTitle',
                  'Some run records could not be loaded'
                )}
              </div>
              <div className="text-xs text-muted-foreground">
                {t(
                  'automations.unifiedRuns.someSourcesFailedBody',
                  'Check the notice above to see which records could not be loaded.'
                )}
              </div>
            </div>
          ) : (
            <div
              data-unified-runs-empty=""
              className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-6 py-12 text-center"
            >
              <div className="text-sm font-medium text-foreground">
                {hasActiveFilters
                  ? t('automations.unifiedRuns.noMatchingRuns', 'No matching runs')
                  : t('auto.components.automations.AutomationRunsDashboard.noRuns', 'No runs yet')}
              </div>
              <div className="text-xs text-muted-foreground">
                {hasActiveFilters
                  ? t(
                      'automations.unifiedRuns.noMatchingRunsHint',
                      'Try clearing a filter or broadening the time range.'
                    )
                  : t(
                      'automations.unifiedRuns.emptyDescription',
                      'Scheduled tasks, event triggers, workflows, and delegated tasks appear here as they run.'
                    )}
              </div>
            </div>
          )
        ) : (
          <div ref={listContainerRef} className="flex w-full shrink-0 flex-col">
            {items.map((item, index) => {
              const rowKey = `${item.hostId ?? 'local'}:${item.id}`
              const subtext = formatUnifiedRunSubtext(item, t)
              const focus = focusMeta[index]
              return (
                <button
                  key={rowKey}
                  type="button"
                  data-testid="unified-runs-row"
                  data-unified-run-id={item.id}
                  data-unified-run-kind={item.kind}
                  data-automation-run-id={focus?.runId}
                  data-automation-run-key={focus?.runKey}
                  className={cn(
                    UNIFIED_RUNS_GRID_CLASS,
                    'items-center border-b border-border/50 rail-page-row-gutter py-2.5 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none'
                  )}
                  onClick={() => onOpenRun(item)}
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <UnifiedRunKindBadge kind={item.kind} />
                      <span className="min-w-0 truncate font-medium text-foreground" title={item.title}>
                        {item.title}
                      </span>
                      {item.hostLabel ? (
                        <Badge variant="hostContext">{item.hostLabel}</Badge>
                      ) : null}
                    </div>
                    {subtext ? (
                      <div className="truncate text-xs text-muted-foreground" title={subtext}>
                        {subtext}
                      </div>
                    ) : null}
                  </div>

                  <div className="min-w-0 truncate text-xs text-foreground" title={item.botName ?? undefined}>
                    {item.botName || '—'}
                  </div>

                  <div className="min-w-0 truncate text-xs text-muted-foreground tabular-nums">
                    {formatAutomationDateTime(item.occurredAt, t, intlLocale)}
                  </div>

                  <div className="min-w-0 truncate text-xs text-muted-foreground tabular-nums">
                    {formatUnifiedRunDuration(item.durationMs, t, intlLocale)}
                  </div>

                  <div className="flex min-w-0 items-center">
                    <UnifiedRunOutcomeCell
                      outcome={item.outcome}
                      isAnswered={item.isAnswered}
                      waitingFor={item.waitingFor}
                      title={subtext || undefined}
                    />
                  </div>

                  <UnifiedRunCostCell cost={item.cost} />

                  <UnifiedRunDeliverablesCell deliverables={item.deliverables} />
                </button>
              )
            })}
            {hasMore ? (
              <div className="flex items-center justify-center py-4">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loadingMore}
                  data-unified-runs-load-more=""
                  onClick={onLoadMore}
                >
                  {loadingMore ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                  <span>{t('automations.unifiedRuns.loadMore', 'Load more')}</span>
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </RailPageScroll>
    </div>
  )
}
