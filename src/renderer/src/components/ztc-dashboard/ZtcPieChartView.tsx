// Interactive pie & donut SVG chart view with clickable slice drill-down.
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcChartPoint, ZtcChartSeries } from '../../../../shared/ztc-cards/ztc-card-types'
import { buildPieArcs, chartSeriesColor, formatAxisNumber } from './ZtcChartGeometry'

export function ZtcPieChartView({
  title,
  chartType,
  vbWidth,
  vbHeight,
  unit,
  series,
  hoveredX,
  onHover,
  onSelect
}: {
  title?: string
  chartType: 'pie' | 'donut'
  vbWidth: number
  vbHeight: number
  unit?: string
  series: ZtcChartSeries
  hoveredX: string | null
  onHover: (item: { color: string; point: ZtcChartPoint; pct: number } | null) => void
  onSelect: (point: ZtcChartPoint) => void
}): React.JSX.Element {
  const t = useTranslate()
  const cx = vbWidth * 0.34
  const cy = vbHeight * 0.5
  const r = Math.min(vbWidth * 0.26, vbHeight * 0.42)
  const innerR = chartType === 'donut' ? r * 0.56 : 0
  const segments = buildPieArcs(
    series.points.map((p) => p.y),
    cx,
    cy,
    r,
    innerR
  )

  if (segments.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-border/70 px-3 py-6 text-center text-2xs text-muted-foreground">
        {t('ztc.cards.chart.noPositiveData', 'No positive data points to display.')}
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-4">
      <svg
        viewBox={`0 0 ${vbWidth} ${vbHeight}`}
        className="w-full max-w-[min(460px,100%)] overflow-visible select-none"
        role="group"
        aria-label={title ?? t('ztc.cards.chart.ariaChart', 'Chart')}
      >
        {segments.map((seg) => {
          const pt = series.points[seg.index]!
          const color = chartSeriesColor(undefined, seg.index)
          const active = hoveredX === pt.x
          const commonProps = {
            fill: color,
            opacity: hoveredX && !active ? 0.55 : 0.92,
            stroke: 'var(--card)',
            strokeWidth: 1.5,
            className:
              'cursor-pointer transition-opacity focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none',
            role: 'button' as const,
            tabIndex: 0,
            'aria-label': `${pt.x}: ${pt.y}${unit ? ` ${unit}` : ''}`,
            onMouseEnter: () => onHover({ color, point: pt, pct: seg.percentage }),
            onMouseLeave: () => onHover(null),
            onClick: () => onSelect(pt),
            onKeyDown: (e: React.KeyboardEvent) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onSelect(pt)
              }
            }
          }
          if (seg.fullCircle) {
            return (
              <g key={`${series.id}-${seg.index}-${pt.x}`}>
                <circle cx={cx} cy={cy} r={r} {...commonProps} />
                {innerR > 0 ? <circle cx={cx} cy={cy} r={innerR} fill="var(--card)" /> : null}
              </g>
            )
          }
          return <path key={`${series.id}-${seg.index}-${pt.x}`} d={seg.path} {...commonProps} />
        })}
      </svg>
      <div className="flex min-w-36 flex-1 flex-col gap-1">
        {series.points.map((pt, idx) => (
          <button
            key={`${series.id}-legend-${pt.x}-${pt.y}`}
            type="button"
            onClick={() => onSelect(pt)}
            className="flex items-center justify-between gap-2 rounded px-1.5 py-0.5 text-left text-2xs transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="flex min-w-0 items-center gap-1.5 truncate text-foreground">
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: chartSeriesColor(undefined, idx) }}
              />
              <span className="truncate">{pt.label ?? pt.x}</span>
            </span>
            <span className="shrink-0 font-medium text-muted-foreground tabular-nums">
              {formatAxisNumber(pt.y)}
              {unit ? ` ${unit}` : ''}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
