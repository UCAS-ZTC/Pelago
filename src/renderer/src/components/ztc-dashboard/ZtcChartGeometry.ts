// Pure SVG chart scale and path geometry helpers for Hark-style interactive charts.
import type { ZtcChartColorToken } from '../../../../shared/ztc-cards/ztc-card-types'

export const ZTC_CHART_COLOR_VARS = [
  'var(--ztc-chart-1)',
  'var(--ztc-chart-2)',
  'var(--ztc-chart-3)',
  'var(--ztc-chart-4)',
  'var(--ztc-chart-5)',
  'var(--ztc-chart-6)'
] as const

export function chartSeriesColor(
  colorToken: ZtcChartColorToken | undefined,
  index: number
): string {
  if (colorToken) {
    const tokenIdx = Number(colorToken) - 1
    if (tokenIdx >= 0 && tokenIdx < ZTC_CHART_COLOR_VARS.length) {
      return ZTC_CHART_COLOR_VARS[tokenIdx]!
    }
  }
  return ZTC_CHART_COLOR_VARS[index % ZTC_CHART_COLOR_VARS.length]!
}

export function computeLinearScale(
  values: readonly number[],
  includeZero = false
): { min: number; max: number; ticks: number[] } {
  const finite = values.filter((v) => Number.isFinite(v))
  if (finite.length === 0) {
    return { min: 0, max: 1, ticks: [0, 0.5, 1] }
  }
  let min = Math.min(...finite)
  let max = Math.max(...finite)
  if (includeZero) {
    min = Math.min(0, min)
    max = Math.max(0, max)
  }
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1
    min = includeZero && min >= 0 ? 0 : min - pad
    max = includeZero && max <= 0 ? 0 : max + pad
  } else {
    const span = max - min
    if (!includeZero || min < 0) {
      min -= span * 0.08
    }
    if (!includeZero || max > 0) {
      max += span * 0.08
    }
  }
  const step = (max - min) / 3
  return {
    min,
    max,
    ticks: [min, min + step, min + step * 2, max]
  }
}

/**
 * Computes clean round 0-based 4-tick currency steps (e.g. $0 / $10 / $20 / $30 for max $24)
 * so spend comparison charts never show fractional gridlines like $8.64 / $17.28.
 */
export function computeNiceCurrencyScale(
  values: readonly number[]
): { min: number; max: number; ticks: number[] } {
  const finite = values.filter((v) => Number.isFinite(v) && v >= 0)
  const rawMax = finite.length > 0 ? Math.max(...finite) : 0
  if (rawMax <= 0) {
    return { min: 0, max: 3, ticks: [0, 1, 2, 3] }
  }
  const targetStep = (rawMax * 1.05) / 3
  const exp = Math.floor(Math.log10(targetStep))
  const mag = 10 ** exp
  const norm = targetStep / mag
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10
  const step = Math.round(niceNorm * mag * 10_000) / 10_000
  const max = Math.round(step * 3 * 10_000) / 10_000
  return {
    min: 0,
    max,
    ticks: [0, step, Math.round(step * 2 * 10_000) / 10_000, max]
  }
}

export function formatAxisNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '0'
  }
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000_000) {
    return `${(value / 1_000_000_000_000).toFixed(1)}T`
  }
  if (abs >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(1)}B`
  }
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`
  }
  if (abs >= 1_000) {
    return `${(value / 1_000).toFixed(1)}k`
  }
  if (abs > 0 && abs < 0.005) {
    return value.toExponential(1)
  }
  if (Number.isInteger(value)) {
    return String(value)
  }
  return abs < 10 ? value.toFixed(2) : value.toFixed(1)
}

export function buildPolylinePath(coords: readonly { x: number; y: number }[]): string {
  if (coords.length < 2) {
    return ''
  }
  return coords
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ')
}

export function buildAreaPath(
  coords: readonly { x: number; y: number }[],
  baselineY: number
): string {
  if (coords.length < 2) {
    return ''
  }
  const first = coords[0]!
  const last = coords.at(-1)!
  return `${buildPolylinePath(coords)} L ${last.x.toFixed(1)} ${baselineY.toFixed(1)} L ${first.x.toFixed(1)} ${baselineY.toFixed(1)} Z`
}

export function buildSparklinePath(
  values: readonly number[],
  width: number,
  height: number
): string {
  if (values.length < 2) {
    return ''
  }
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || 1
  const padY = 2
  const coords = values.map((val, idx) => ({
    x: (idx / (values.length - 1)) * width,
    y: padY + (1 - (val - min) / range) * (height - padY * 2)
  }))
  return buildPolylinePath(coords)
}

export type PieArcSegment = {
  index: number
  path: string
  percentage: number
  fullCircle?: boolean
}

function polar(cx: number, cy: number, radius: number, angleRad: number) {
  return {
    x: cx + radius * Math.cos(angleRad),
    y: cy + radius * Math.sin(angleRad)
  }
}

export function buildPieArcs(
  values: readonly number[],
  cx: number,
  cy: number,
  outerR: number,
  innerR: number
): PieArcSegment[] {
  const safe = values.map((v) => (Number.isFinite(v) ? Math.max(0, v) : 0))
  const total = safe.reduce((acc, v) => acc + v, 0)
  if (total <= 0) {
    return []
  }
  let cursor = -Math.PI / 2
  const segments: PieArcSegment[] = []
  for (let index = 0; index < safe.length; index++) {
    const val = safe[index]!
    if (val <= 0) {
      continue
    }
    const share = val / total
    if (share >= 0.9999) {
      segments.push({ index, path: '', percentage: 100, fullCircle: true })
      continue
    }
    const sweep = share * Math.PI * 2
    const start = cursor
    const end = cursor + sweep
    cursor = end
    const largeArc = sweep > Math.PI ? 1 : 0
    const p1 = polar(cx, cy, outerR, start)
    const p2 = polar(cx, cy, outerR, end)
    if (innerR <= 0) {
      const path = `M ${cx.toFixed(1)} ${cy.toFixed(1)} L ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} A ${outerR} ${outerR} 0 ${largeArc} 1 ${p2.x.toFixed(1)} ${p2.y.toFixed(1)} Z`
      segments.push({ index, path, percentage: share * 100 })
      continue
    }
    const p3 = polar(cx, cy, innerR, end)
    const p4 = polar(cx, cy, innerR, start)
    const path = [
      `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`,
      `A ${outerR} ${outerR} 0 ${largeArc} 1 ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
      `L ${p3.x.toFixed(1)} ${p3.y.toFixed(1)}`,
      `A ${innerR} ${innerR} 0 ${largeArc} 0 ${p4.x.toFixed(1)} ${p4.y.toFixed(1)}`,
      'Z'
    ].join(' ')
    segments.push({ index, path, percentage: share * 100 })
  }
  return segments
}
