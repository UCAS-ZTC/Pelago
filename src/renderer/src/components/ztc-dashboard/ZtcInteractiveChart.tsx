// Interactive SVG chart renderer (line, area, bar, stacked-bar, pie, donut) with clickable point drill-down.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  ZtcChartPoint,
  ZtcChartSeries,
  ZtcChartType,
  ZtcDrillDown
} from '../../../../shared/ztc-cards/ztc-card-types'
import { ZtcCartesianChartSvg, type CartesianHoverState } from './ZtcCartesianChartSvg'
import {
  chartSeriesColor,
  computeLinearScale,
  computeNiceCurrencyScale,
  formatAxisNumber
} from './ZtcChartGeometry'
import { ZtcPieChartView } from './ZtcPieChartView'

export type ZtcChartSelection = {
  seriesId: string
  seriesName: string
  point: ZtcChartPoint
  drillDown: ZtcDrillDown
}

function defaultPointDrillDown(
  seriesName: string,
  point: ZtcChartPoint,
  t: Translate,
  unit?: string
): ZtcDrillDown {
  const formattedVal = `${point.y}${unit ? ` ${unit}` : ''}`
  const valueLine = t('ztc.cards.chart.valueAt', 'Value at `{{x}}`: **{{value}}**', {
    x: point.x,
    value: formattedVal
  })
  return (
    point.drillDown ?? {
      title: `${seriesName} — ${point.x}`,
      subtitle: `${formatAxisNumber(point.y)}${unit ? ` ${unit}` : ''}`,
      markdown: point.label ? `**${point.label}**\n\n${valueLine}` : valueLine
    }
  )
}

export function ZtcInteractiveChart({
  title,
  chartType,
  height = 200,
  compact = false,
  xLabel,
  yLabel,
  unit,
  valuePrefix,
  formatValue,
  seriesColorVars,
  highlightCategory,
  legendPosition = 'bottom',
  hideHeaderHint = false,
  fillHeight = false,
  niceTicks = false,
  series,
  onSelectPoint
}: {
  title?: string
  chartType: ZtcChartType
  height?: number
  compact?: boolean
  xLabel?: string
  yLabel?: string
  unit?: string
  valuePrefix?: string
  formatValue?: (val: number) => string
  seriesColorVars?: readonly string[]
  highlightCategory?: string
  legendPosition?: 'bottom' | 'top'
  hideHeaderHint?: boolean
  /** Stretches the SVG viewBox 1:1 with the parent flex box via ResizeObserver so bars grow with card height. */
  fillHeight?: boolean
  /** Uses clean round 0-based 4-tick steps (e.g. $0 / $10 / $20 / $30). */
  niceTicks?: boolean
  series: readonly ZtcChartSeries[]
  onSelectPoint?: (selection: ZtcChartSelection) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [hiddenIds, setHiddenIds] = useState<string[]>([])
  const [hovered, setHovered] = useState<CartesianHoverState | null>(null)
  const plotWrapRef = useRef<HTMLDivElement | null>(null)
  const [measuredBox, setMeasuredBox] = useState<{ w: number; h: number } | null>(null)

  useEffect(() => {
    if (!fillHeight) {
      return
    }
    const el = plotWrapRef.current
    if (!el || typeof ResizeObserver === 'undefined') {
      return
    }
    const update = () => {
      const w = Math.round(el.clientWidth)
      const h = Math.round(el.clientHeight)
      if (w >= 120 && h >= 100) {
        setMeasuredBox((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }))
      }
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [fillHeight])

  const colorForIndex = (entry: ZtcChartSeries, idx: number): string =>
    seriesColorVars?.[idx] ?? chartSeriesColor(entry.colorToken, idx)

  const visibleSeries = useMemo(
    () =>
      series
        .map((entry, idx) => ({ entry, color: seriesColorVars?.[idx] ?? chartSeriesColor(entry.colorToken, idx) }))
        .filter(({ entry }) => !hiddenIds.includes(entry.id)),
    [hiddenIds, series, seriesColorVars]
  )

  const toggleSeries = (id: string) => {
    setHiddenIds((prev) =>
      prev.includes(id)
        ? prev.filter((item) => item !== id)
        : prev.length + 1 >= series.length
          ? prev
          : [...prev, id]
    )
  }

  const triggerSelect = (entry: ZtcChartSeries, point: ZtcChartPoint) => {
    if (!onSelectPoint) {
      return
    }
    onSelectPoint({
      seriesId: entry.id,
      seriesName: entry.name,
      point,
      drillDown: defaultPointDrillDown(entry.name, point, t, unit)
    })
  }

  const isPie = chartType === 'pie' || chartType === 'donut'
  const categories = useMemo(() => {
    const seen = new Set<string>()
    const ordered: string[] = []
    for (const { entry } of visibleSeries) {
      for (const point of entry.points) {
        if (!seen.has(point.x)) {
          seen.add(point.x)
          ordered.push(point.x)
        }
      }
    }
    return ordered
  }, [visibleSeries])

  const vbWidth = fillHeight && measuredBox ? measuredBox.w : compact ? 340 : 480
  const vbHeight =
    fillHeight && measuredBox
      ? Math.max(140, measuredBox.h)
      : Math.max(140, Math.min(360, height))
  const pad = {
    top: 14,
    right: 12,
    bottom: xLabel ? 36 : 28,
    left: fillHeight ? 38 : compact ? 42 : 50
  }
  const plotW = vbWidth - pad.left - pad.right
  const plotH = vbHeight - pad.top - pad.bottom

  const scaleValues = useMemo(() => {
    if (chartType === 'stacked-bar') {
      const totals: number[] = []
      for (const cat of categories) {
        let posSum = 0
        let negSum = 0
        for (const { entry } of visibleSeries) {
          const y = entry.points.find((p) => p.x === cat)?.y ?? 0
          if (y >= 0) {
            posSum += y
          } else {
            negSum += y
          }
        }
        totals.push(posSum, negSum)
      }
      return totals
    }
    return visibleSeries.flatMap(({ entry }) => entry.points.map((p) => p.y))
  }, [categories, chartType, visibleSeries])

  const scale = useMemo(
    () =>
      niceTicks
        ? computeNiceCurrencyScale(scaleValues)
        : computeLinearScale(
            scaleValues,
            chartType === 'bar' || chartType === 'stacked-bar' || chartType === 'area'
          ),
    [chartType, niceTicks, scaleValues]
  )

  const xLabelIndices = useMemo(() => {
    const stride = Math.max(1, Math.ceil(categories.length / Math.max(2, Math.floor(plotW / 56))))
    const picked: number[] = []
    for (let idx = 0; idx < categories.length; idx++) {
      if (idx % stride === 0) {
        picked.push(idx)
      }
    }
    const lastIdx = categories.length - 1
    if (lastIdx > 0 && picked.at(-1) !== lastIdx) {
      const prevIdx = picked.at(-1) ?? 0
      const pos = (i: number) =>
        chartType === 'bar' || chartType === 'stacked-bar'
          ? pad.left + (i + 0.5) * (plotW / Math.max(1, categories.length))
          : categories.length > 1
            ? pad.left + i * (plotW / (categories.length - 1))
            : pad.left + plotW / 2
      if (pos(lastIdx) - pos(prevIdx) >= 36) {
        picked.push(lastIdx)
      }
    }
    return picked
  }, [categories.length, chartType, pad.left, plotW])

  const primary = visibleSeries[0]
  const hasData = visibleSeries.some(({ entry }) => entry.points.length > 0)
  const legendNode =
    !isPie && series.length > 1 ? (
      <div
        className={cn(
          'flex flex-wrap items-center gap-2',
          legendPosition === 'top' ? 'justify-end' : 'justify-start'
        )}
      >
        {series.map((entry, idx) => {
          const hidden = hiddenIds.includes(entry.id)
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => toggleSeries(entry.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-2xs transition-opacity focus-visible:outline-2 focus-visible:outline-ring',
                hidden ? 'opacity-40' : 'opacity-100 hover:bg-muted/50'
              )}
            >
              <span
                className="size-2 rounded-xs"
                style={{ backgroundColor: colorForIndex(entry, idx) }}
              />
              <span>{entry.name}</span>
            </button>
          )
        })}
      </div>
    ) : null

  return (
    <div className={cn('flex flex-col gap-2', fillHeight && 'min-h-0 flex-1')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {title ? (
          <div className="text-xs font-medium text-foreground">{title}</div>
        ) : legendPosition === 'top' && hovered ? (
          <div className="min-h-4 text-2xs text-foreground tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block size-2 rounded-full"
                style={{ backgroundColor: hovered.color }}
              />
              <span className="font-medium">{hovered.point.label ?? hovered.point.x}</span>
              <span>
                {formatValue
                  ? formatValue(hovered.point.y)
                  : `${valuePrefix ?? ''}${formatAxisNumber(hovered.point.y)}${unit ? ` ${unit}` : ''}`}
              </span>
            </span>
          </div>
        ) : (
          <span />
        )}
        {legendPosition === 'top' ? (
          legendNode
        ) : (
          <div className="min-h-4 text-2xs text-muted-foreground tabular-nums">
            {hovered ? (
              <span className="inline-flex items-center gap-1.5 text-foreground">
                <span
                  className="inline-block size-2 rounded-full"
                  style={{ backgroundColor: hovered.color }}
                />
                <span className="font-medium">{hovered.point.label ?? hovered.point.x}</span>
                <span>
                  {formatValue
                    ? formatValue(hovered.point.y)
                    : `${valuePrefix ?? ''}${formatAxisNumber(hovered.point.y)}${unit ? ` ${unit}` : ''}`}
                  {hovered.pct !== undefined ? ` (${hovered.pct.toFixed(1)}%)` : ''}
                </span>
                {hovered.point.drillDown ? (
                  <span className="text-primary">
                    · {t('ztc.cards.chart.clickToInspect', 'Click to inspect')}
                  </span>
                ) : null}
              </span>
            ) : hideHeaderHint ? null : (
              <span>
                {yLabel ?? t('ztc.cards.chart.clickAnyPoint', 'Click any point for details')}
              </span>
            )}
          </div>
        )}
      </div>

      {!hasData ? (
        <div className="rounded-md border border-dashed border-border/70 px-3 py-6 text-center text-2xs text-muted-foreground">
          {t('ztc.cards.chart.noData', 'No chart data points yet.')}
        </div>
      ) : isPie && primary ? (
        <ZtcPieChartView
          title={title}
          chartType={chartType}
          vbWidth={vbWidth}
          vbHeight={vbHeight}
          unit={unit}
          series={primary.entry}
          hoveredX={hovered?.point.x ?? null}
          onHover={(hit) =>
            setHovered(
              hit
                ? {
                    seriesId: primary.entry.id,
                    seriesName: primary.entry.name,
                    color: hit.color,
                    point: hit.point,
                    pct: hit.pct
                  }
                : null
            )
          }
          onSelect={(pt) => triggerSelect(primary.entry, pt)}
        />
      ) : !isPie ? (
        <div
          ref={fillHeight ? plotWrapRef : undefined}
          className={fillHeight ? 'relative min-h-[140px] flex-1' : undefined}
        >
          {/* Out of the flow: a drawing that counts towards the box it is measured from makes both grow without end. */}
          <div className={fillHeight ? 'absolute inset-0' : undefined}>
            <ZtcCartesianChartSvg
              title={title}
              chartType={chartType}
              vbWidth={vbWidth}
              vbHeight={vbHeight}
              pad={pad}
              plotW={plotW}
              plotH={plotH}
              xLabel={xLabel}
              unit={unit}
              valuePrefix={valuePrefix}
              formatValue={formatValue}
              highlightCategory={highlightCategory}
              fillHeight={fillHeight}
              categories={categories}
              xLabelIndices={xLabelIndices}
              visibleSeries={visibleSeries}
              scale={scale}
              hovered={hovered}
              onHover={setHovered}
              onSelect={triggerSelect}
            />
          </div>
        </div>
      ) : null}

      {legendPosition === 'bottom' ? legendNode : null}
    </div>
  )
}
