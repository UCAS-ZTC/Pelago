// Declarative Hark-style card block renderer: markdown, metrics, charts, sortable tables, progress, live summaries.
import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, Minus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { uiCollator } from '@/i18n/ui-intl-formatters'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  ZtcCardBlock,
  ZtcDrillDown,
  ZtcDrillDownBlock,
  ZtcLeafTableColumn,
  ZtcTableRow
} from '../../../../shared/ztc-cards/ztc-card-types'
import { BotItemMarkdown } from '../bots/items/BotItemMarkdown'
import { localizeDelegationNotesIn } from '../pelago-org/pelago-delegation-localized-messages'
import { buildSparklinePath } from './ZtcChartGeometry'
import { ZtcInteractiveChart } from './ZtcInteractiveChart'
import { ZtcLiveRoutinesBlock, ZtcLiveTasksBlock } from './ZtcLiveSummaryBlocks'
import { cardStatusBadgeVariant, type ZtcCardsRuntimeTarget } from './ztc-cards-client'

type SortState = { key: string; dir: 'asc' | 'desc' } | null

function SortableTableBlock({
  title,
  columns,
  rows,
  onSelectDrillDown
}: {
  title?: string
  columns: readonly ZtcLeafTableColumn[]
  rows: readonly ZtcTableRow[]
  onSelectDrillDown?: (drillDown: ZtcDrillDown) => void
}): React.JSX.Element {
  const [sort, setSort] = useState<SortState>(null)
  const locale = useIntlLocale()

  const sortedRows = useMemo(() => {
    if (!sort) {
      return rows
    }
    const collator = uiCollator({ numeric: true }, locale)
    return rows.toSorted((a, b) => {
      const av = a.cells[sort.key]
      const bv = b.cells[sort.key]
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : collator.compare(String(av ?? ''), String(bv ?? ''))
      return sort.dir === 'asc' ? cmp : -cmp
    })
  }, [locale, rows, sort])

  const toggleSort = (key: string) => {
    setSort((prev) =>
      prev?.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }
    )
  }

  return (
    <div className="flex flex-col gap-1.5">
      {title ? <div className="text-xs font-medium text-foreground">{title}</div> : null}
      <div className="scrollbar-sleek overflow-x-auto rounded-xl border border-border/70">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-border/70 bg-muted/40 text-2xs text-muted-foreground">
              {columns.map((col) => (
                <th
                  key={col.key}
                  aria-sort={
                    col.sortable === false
                      ? undefined
                      : sort?.key === col.key
                        ? sort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                  }
                  className={cn(
                    'px-2.5 py-1.5 font-medium whitespace-nowrap',
                    col.align === 'right' ? 'text-right' : 'text-left'
                  )}
                >
                  {col.sortable !== false ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      className="inline-flex items-center gap-1 rounded-xs hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span>{col.label}</span>
                      {sort?.key === col.key ? (
                        sort.dir === 'asc' ? (
                          <ArrowUp className="size-3" />
                        ) : (
                          <ArrowDown className="size-3" />
                        )
                      ) : null}
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50">
            {sortedRows.map((row) => {
              const clickable = Boolean(row.drillDown && onSelectDrillDown)
              return (
                <tr
                  key={row.id}
                  tabIndex={clickable ? 0 : undefined}
                  role={clickable ? 'button' : undefined}
                  onClick={clickable ? () => onSelectDrillDown?.(row.drillDown!) : undefined}
                  onKeyDown={
                    clickable
                      ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            onSelectDrillDown?.(row.drillDown!)
                          }
                        }
                      : undefined
                  }
                  className={cn(
                    'transition-colors',
                    clickable &&
                      'cursor-pointer hover:bg-muted/45 focus-visible:outline-2 focus-visible:outline-ring'
                  )}
                >
                  {columns.map((col) => {
                    const value = row.cells[col.key]
                    const display = value === null || value === undefined ? '—' : String(value)
                    const isBadge = row.badge?.column === col.key
                    return (
                      <td
                        key={col.key}
                        className={cn(
                          'px-2.5 py-1.5 text-foreground tabular-nums',
                          col.align === 'right' ? 'text-right' : 'text-left'
                        )}
                      >
                        {isBadge ? (
                          <Badge variant={cardStatusBadgeVariant(row.badge!.tone)}>{display}</Badge>
                        ) : (
                          <span>{display}</span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function stableBlockKey(block: ZtcCardBlock | ZtcDrillDownBlock): string {
  if (block.id) {
    return block.id
  }
  if (block.type === 'markdown') {
    return `md:${block.content.slice(0, 40)}`
  }
  if (block.type === 'chart') {
    return `chart:${block.title ?? block.series.map((s) => s.id).join(',')}`
  }
  if (block.type === 'table') {
    return `table:${block.title ?? block.columns.map((c) => c.key).join(',')}`
  }
  if (block.type === 'metrics') {
    return `metrics:${block.items.map((i) => i.label).join(',')}`
  }
  if (block.type === 'progress') {
    return `progress:${block.items.map((i) => i.label).join(',')}`
  }
  return `${block.type}:${block.botId ?? 'all'}`
}

export function ZtcCardBlocks({
  blocks,
  compact = false,
  target,
  onSelectDrillDown
}: {
  blocks: readonly (ZtcCardBlock | ZtcDrillDownBlock)[]
  compact?: boolean
  target?: ZtcCardsRuntimeTarget
  onSelectDrillDown?: (drillDown: ZtcDrillDown) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="@container flex flex-col gap-3">
      {blocks.map((block) => {
        const key = stableBlockKey(block)
        if (block.type === 'markdown') {
          return <BotItemMarkdown key={key} text={localizeDelegationNotesIn(t, block.content)} />
        }
        if (block.type === 'metrics') {
          return (
            <div
              key={key}
              className={cn('grid gap-2', compact ? 'grid-cols-2' : 'grid-cols-2 @md:grid-cols-3')}
            >
              {block.items.map((item) => {
                const itemKey = `${item.label}:${item.value}`
                const detail = 'drillDown' in item ? item.drillDown : undefined
                const spark = item.sparkline ? buildSparklinePath(item.sparkline, 64, 20) : ''
                const clickable = Boolean(detail && onSelectDrillDown)
                const content = (
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex min-w-0 items-center justify-between gap-1 text-2xs text-muted-foreground">
                      <span className="truncate">{item.label}</span>
                      {clickable ? <ChevronRight className="size-3 shrink-0" /> : null}
                    </div>
                    <div className="flex min-w-0 items-end justify-between gap-2">
                      <div className="min-w-0 truncate text-base font-semibold tracking-tight text-foreground tabular-nums">
                        {item.value}
                      </div>
                      {spark ? (
                        <svg width={64} height={20} viewBox="0 0 64 20" className="shrink-0" aria-hidden>
                          <path
                            d={spark}
                            fill="none"
                            stroke="var(--ztc-chart-1)"
                            strokeWidth={1.75}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      ) : null}
                    </div>
                    {item.delta ? (
                      <div className="inline-flex min-w-0 max-w-full items-center gap-0.5 text-2xs text-muted-foreground tabular-nums">
                        {item.trend === 'up' ? (
                          <ArrowUp className="size-3 shrink-0 text-status-success" />
                        ) : item.trend === 'down' ? (
                          <ArrowDown className="size-3 shrink-0 text-destructive" />
                        ) : item.trend === 'flat' ? (
                          <Minus className="size-3 shrink-0" />
                        ) : null}
                        <span className="truncate">{item.delta}</span>
                      </div>
                    ) : null}
                  </div>
                )
                return clickable ? (
                  <button
                    key={itemKey}
                    type="button"
                    onClick={() => onSelectDrillDown?.(detail!)}
                    className="min-w-0 rounded-md border border-border/70 bg-muted/25 p-2.5 text-left transition-colors hover:bg-muted/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {content}
                  </button>
                ) : (
                  <div
                    key={itemKey}
                    className="min-w-0 rounded-md border border-border/70 bg-muted/20 p-2.5"
                  >
                    {content}
                  </div>
                )
              })}
            </div>
          )
        }
        if (block.type === 'chart') {
          return (
            <ZtcInteractiveChart
              key={key}
              title={block.title}
              chartType={block.chartType}
              height={compact ? Math.min(block.height ?? 170, 180) : block.height}
              compact={compact}
              xLabel={block.xLabel}
              yLabel={block.yLabel}
              unit={block.unit}
              series={block.series}
              onSelectPoint={
                onSelectDrillDown ? (sel) => onSelectDrillDown(sel.drillDown) : undefined
              }
            />
          )
        }
        if (block.type === 'table') {
          return (
            <SortableTableBlock
              key={key}
              title={block.title}
              columns={block.columns}
              rows={block.rows}
              onSelectDrillDown={onSelectDrillDown}
            />
          )
        }
        if (block.type === 'progress') {
          return (
            <div key={key} className="flex flex-col gap-2">
              {block.items.map((item) => {
                const max = item.max ?? 100
                const pct = Math.max(0, Math.min(100, (item.value / max) * 100))
                const detail = 'drillDown' in item ? item.drillDown : undefined
                const clickable = Boolean(detail && onSelectDrillDown)
                const itemKey = `${item.label}:${item.value}`
                const body = (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-foreground">{item.label}</span>
                      <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                        {item.detail ?? `${Math.round(pct)}%`}
                      </span>
                    </div>
                    <Progress value={pct} />
                  </div>
                )
                return clickable ? (
                  <button
                    key={itemKey}
                    type="button"
                    onClick={() => onSelectDrillDown?.(detail!)}
                    className="w-full min-w-0 rounded-md p-1 text-left transition-colors hover:bg-muted/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {body}
                  </button>
                ) : (
                  <div key={itemKey}>{body}</div>
                )
              })}
            </div>
          )
        }
        if (block.type === 'live-tasks') {
          return (
            <ZtcLiveTasksBlock
              key={key}
              botId={block.botId}
              limit={block.limit}
              onSelectDrillDown={onSelectDrillDown}
            />
          )
        }
        if (block.type === 'live-routines') {
          return (
            <ZtcLiveRoutinesBlock
              key={key}
              botId={block.botId}
              limit={block.limit}
              target={target}
            />
          )
        }
        return null
      })}
    </div>
  )
}
