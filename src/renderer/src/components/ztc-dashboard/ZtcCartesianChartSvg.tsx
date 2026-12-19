// Cartesian SVG plot renderer (line, area, bar, stacked-bar) for ZtcInteractiveChart.
import type {
  ZtcChartPoint,
  ZtcChartSeries,
  ZtcChartType
} from '../../../../shared/ztc-cards/ztc-card-types'
import { buildAreaPath, buildPolylinePath, formatAxisNumber } from './ZtcChartGeometry'

export type CartesianHoverState = {
  seriesId: string
  seriesName: string
  color: string
  point: ZtcChartPoint
  pct?: number
}

function onKeyActivate(event: React.KeyboardEvent, action: () => void): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    action()
  }
}

export function ZtcCartesianChartSvg({
  title,
  chartType,
  vbWidth,
  vbHeight,
  pad,
  plotW,
  plotH,
  xLabel,
  unit,
  categories,
  xLabelIndices,
  visibleSeries,
  scale,
  hovered,
  onHover,
  onSelect
}: {
  title?: string
  chartType: Exclude<ZtcChartType, 'pie' | 'donut'>
  vbWidth: number
  vbHeight: number
  pad: { top: number; right: number; bottom: number; left: number }
  plotW: number
  plotH: number
  xLabel?: string
  unit?: string
  categories: readonly string[]
  xLabelIndices: readonly number[]
  visibleSeries: readonly { entry: ZtcChartSeries; color: string }[]
  scale: { min: number; max: number; ticks: readonly number[] }
  hovered: CartesianHoverState | null
  onHover: (item: CartesianHoverState | null) => void
  onSelect: (entry: ZtcChartSeries, point: ZtcChartPoint) => void
}): React.JSX.Element {
  const yRange = scale.max - scale.min || 1
  const yOf = (val: number) => pad.top + (1 - (val - scale.min) / yRange) * plotH
  const zeroBaselineVal = Math.min(scale.max, Math.max(scale.min, 0))
  const zeroBaselineY = yOf(zeroBaselineVal)
  const xStep = categories.length > 1 ? plotW / (categories.length - 1) : plotW / 2
  const xOfIndex = (idx: number) =>
    categories.length > 1 ? pad.left + idx * xStep : pad.left + plotW / 2

  return (
    <svg
      viewBox={`0 0 ${vbWidth} ${vbHeight}`}
      style={{ maxHeight: vbHeight }}
      className="mx-auto w-full overflow-visible select-none"
      role="img"
      aria-label={title ?? 'Chart'}
    >
      {scale.ticks.map((tick, idx) => {
        const y = yOf(tick)
        return (
          <g key={`tick-${tick.toFixed(4)}`}>
            <line
              x1={pad.left}
              x2={vbWidth - pad.right}
              y1={y}
              y2={y}
              stroke="var(--color-ztc-chart-grid)"
              strokeDasharray={idx === 0 ? undefined : '3 3'}
              strokeWidth={1}
            />
            <text
              x={pad.left - 6}
              y={y + 3}
              textAnchor="end"
              fill="var(--muted-foreground)"
              fontSize={10}
            >
              {formatAxisNumber(tick)}
            </text>
          </g>
        )
      })}

      {chartType === 'bar' || chartType === 'stacked-bar'
        ? categories.map((cat, catIdx) => {
            const slotW = plotW / Math.max(1, categories.length)
            const groupPad = Math.min(8, slotW * 0.14)
            const availW = Math.max(2, slotW - groupPad * 2)
            const seriesCount = Math.max(1, visibleSeries.length)
            const gap = seriesCount > 1 && availW > seriesCount * 4 ? 2 : 0.5
            const rawBarW = Math.max(
              1.5,
              (availW - gap * Math.max(0, seriesCount - 1)) / seriesCount
            )
            const groupedBarW = Math.min(40, rawBarW)
            const stackedBarW = Math.min(48, availW)
            const totalGroupW =
              chartType === 'stacked-bar'
                ? stackedBarW
                : groupedBarW * seriesCount + gap * Math.max(0, seriesCount - 1)
            const groupStart = pad.left + catIdx * slotW + (slotW - totalGroupW) / 2
            let posAcc = 0
            let negAcc = 0
            return visibleSeries.map(({ entry, color }, sIdx) => {
              const pt = entry.points.find((p) => p.x === cat)
              if (!pt) {
                return null
              }
              const barW = chartType === 'stacked-bar' ? stackedBarW : groupedBarW
              const x =
                chartType === 'stacked-bar' ? groupStart : groupStart + sIdx * (groupedBarW + gap)
              let y1: number
              let y2: number
              if (chartType === 'stacked-bar') {
                if (pt.y >= 0) {
                  const next = posAcc + pt.y
                  y1 = yOf(next)
                  y2 = yOf(posAcc)
                  posAcc = next
                } else {
                  const next = negAcc + pt.y
                  y1 = yOf(negAcc)
                  y2 = yOf(next)
                  negAcc = next
                }
              } else {
                y1 = yOf(pt.y)
                y2 = zeroBaselineY
              }
              const isZero = pt.y === 0
              const rectY = isZero ? zeroBaselineY - 1.5 : Math.min(y1, y2)
              const rectH = isZero ? 1.5 : Math.max(1.5, Math.abs(y2 - y1))
              return (
                <rect
                  key={`${entry.id}-${cat}`}
                  x={x}
                  y={rectY}
                  width={barW}
                  height={rectH}
                  rx={barW >= 4 ? 2 : 0.5}
                  fill={color}
                  opacity={
                    hovered && (hovered.seriesId !== entry.id || hovered.point.x !== cat)
                      ? 0.48
                      : 0.9
                  }
                  className="cursor-pointer transition-opacity focus-visible:outline-2 focus-visible:outline-ring"
                  role="button"
                  tabIndex={0}
                  aria-label={`${entry.name} ${cat}: ${pt.y}${unit ? ` ${unit}` : ''}`}
                  onMouseEnter={() =>
                    onHover({ seriesId: entry.id, seriesName: entry.name, color, point: pt })
                  }
                  onMouseLeave={() => onHover(null)}
                  onClick={() => onSelect(entry, pt)}
                  onKeyDown={(e) => onKeyActivate(e, () => onSelect(entry, pt))}
                />
              )
            })
          })
        : visibleSeries.map(({ entry, color }) => {
            const coords = entry.points.map((pt, ptIdx) => ({
              x: xOfIndex(Math.max(0, categories.indexOf(pt.x))),
              y: yOf(pt.y),
              pt,
              key: `${entry.id}-${pt.x}-${pt.y}-${ptIdx}`
            }))
            const linePath = buildPolylinePath(coords)
            const areaPath = chartType === 'area' ? buildAreaPath(coords, zeroBaselineY) : ''
            return (
              <g key={entry.id}>
                {areaPath ? <path d={areaPath} fill={color} fillOpacity={0.14} /> : null}
                {linePath ? (
                  <path
                    d={linePath}
                    fill="none"
                    stroke={color}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                ) : null}
                {coords.map(({ x, y, pt, key }) => {
                  const active = hovered?.seriesId === entry.id && hovered.point.x === pt.x
                  const hasDetail = Boolean(pt.drillDown)
                  return (
                    <circle
                      key={key}
                      cx={x}
                      cy={y}
                      r={active ? 5.5 : hasDetail ? 4 : 3}
                      fill={hasDetail ? 'var(--card)' : color}
                      stroke={color}
                      strokeWidth={hasDetail ? 2.25 : 1.5}
                      className="cursor-pointer focus-visible:outline-2 focus-visible:outline-ring"
                      role="button"
                      tabIndex={0}
                      aria-label={`${entry.name} ${pt.x}: ${pt.y}${unit ? ` ${unit}` : ''}`}
                      onMouseEnter={() =>
                        onHover({ seriesId: entry.id, seriesName: entry.name, color, point: pt })
                      }
                      onMouseLeave={() => onHover(null)}
                      onClick={() => onSelect(entry, pt)}
                      onKeyDown={(e) => onKeyActivate(e, () => onSelect(entry, pt))}
                    />
                  )
                })}
              </g>
            )
          })}

      {xLabelIndices.map((idx) => {
        const cat = categories[idx]!
        const x =
          chartType === 'bar' || chartType === 'stacked-bar'
            ? pad.left + (idx + 0.5) * (plotW / Math.max(1, categories.length))
            : xOfIndex(idx)
        return (
          <text
            key={`x-${cat}`}
            x={x}
            y={vbHeight - (xLabel ? 16 : 6)}
            textAnchor="middle"
            fill="var(--muted-foreground)"
            fontSize={10}
          >
            {cat.length > 12 ? `${cat.slice(0, 11)}…` : cat}
          </text>
        )
      })}
      {xLabel ? (
        <text
          x={pad.left + plotW / 2}
          y={vbHeight - 2}
          textAnchor="middle"
          fill="var(--muted-foreground)"
          fontSize={10}
        >
          {xLabel}
        </text>
      ) : null}
    </svg>
  )
}
