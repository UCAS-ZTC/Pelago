// The list itself: its head, its rows, and what it says while it is read or when nothing fits the search.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { ToolsRow } from './tools-list-rows'
import { TOOLS_COLUMNS, ToolsTableRow } from './ToolsTableRow'
import type { RowSteps } from './use-row-step'

/** More rows come on request, so that a very long list opens at once. */
const PAGE = 100

function SkeletonRows(): React.JSX.Element {
  return (
    <div aria-busy="true" className="flex flex-col">
      {['a', 'b', 'c', 'd'].map((row) => (
        <div key={row} className="flex min-h-19.5 items-center gap-3.5 border-t border-border/70 px-4">
          <span className="size-4.5 rounded bg-muted" />
          <span className="h-3.5 w-40 rounded bg-muted" />
          <span className="ml-auto h-3.5 w-1/3 rounded bg-muted" />
        </div>
      ))}
    </div>
  )
}

export function ToolsTable({
  rows,
  isLoading,
  bots,
  workOf,
  steps,
  selectedKey,
  isOffline,
  readAt,
  query,
  onClear,
  onAdd
}: {
  rows: readonly ToolsRow[]
  isLoading: boolean
  bots: readonly Bot[]
  /** What is being done with a row, in words. */
  workOf: (row: ToolsRow) => string | null
  steps: RowSteps
  selectedKey: string | null
  isOffline: boolean
  readAt: number
  query: string
  /** Takes search and filter away. */
  onClear: () => void
  onAdd: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [shown, setShown] = useState(PAGE)
  return (
    <div className="rounded-2xl border border-border bg-card px-4 pt-2 pb-3.5 shadow-xs">
      <div role="table" aria-label={t('pelago.tools.title', 'Tools')} className="flex min-w-0 flex-col">
        <div
          role="row"
          className={cn(
            'sticky top-0 z-20 hidden h-10 items-center gap-x-4 bg-card px-4 text-[13px] text-muted-foreground @[46rem]/tools:grid',
            TOOLS_COLUMNS
          )}
        >
          <span role="columnheader">{t('pelago.tools.column.tool', 'Tool')}</span>
          <span role="columnheader">{t('pelago.tools.column.state', 'State')}</span>
          <span role="columnheader">{t('pelago.tools.scope.label', 'Used by')}</span>
          <span role="columnheader">{t('pelago.tools.column.approval', 'Approval')}</span>
          <span role="columnheader">{t('pelago.tools.column.lastUse', 'Last used')}</span>
          <span role="columnheader" className="sr-only">
            {t('pelago.companyTool.table.actions', 'Actions')}
          </span>
        </div>
        {isLoading && rows.length === 0 ? <SkeletonRows /> : null}
        {rows.slice(0, shown).map((row) => (
          <ToolsTableRow
            key={row.key}
            row={row}
            bots={bots}
            work={workOf(row)}
            isSelected={row.key === selectedKey}
            isOffline={isOffline}
            readAt={readAt}
            steps={steps}
          />
        ))}
      </div>
      {rows.length > shown ? (
        <div className="flex justify-center border-t border-border/70 pt-3">
          <Button type="button" variant="link" size="inline" onClick={() => setShown((count) => count + PAGE)}>
            {t('pelago.tools.showMore', 'Show {{count}} more', { count: Math.min(PAGE, rows.length - shown) })}
          </Button>
        </div>
      ) : null}
      {!isLoading && rows.length === 0 ? (
        <div role="status" className="flex flex-col items-center gap-3 border-t border-border/70 py-14 text-sm text-muted-foreground">
          <p>
            {query.trim()
              ? t('pelago.tools.noMatch', 'No tool matches “{{query}}”.', { query: query.trim() })
              : t('pelago.tools.noneOfKind', 'No tool of this kind.')}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClear}>
              {t('pelago.tools.clear', 'Clear')}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onAdd}>
              {t('pelago.companyTool.add', 'Add a tool')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
