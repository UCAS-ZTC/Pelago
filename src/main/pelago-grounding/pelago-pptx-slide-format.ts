// Formatting helpers for per-slide PPTX picture, table, chart, and speaker notes summaries.
import { MAX_PPTX_CHART_DISPLAY_POINTS, type PptxChartSummary } from './pelago-pptx-chart-scan'
import type { PptxPictureSummary, PptxTableSummary } from './pelago-pptx-slide-scan'

function clipLabel(raw: string): string {
  return raw.length > 36 ? `${raw.slice(0, 35)}\u2026` : raw
}

function formatPicTag(pic: PptxPictureSummary): string {
  const size = pic.widthCm !== null && pic.heightCm !== null ? ` (${pic.widthCm} x ${pic.heightCm} cm)` : ''
  const name = clipLabel(pic.name)
  const alt = clipLabel(pic.alt)
  const named =
    name && alt && name.toLowerCase() !== alt.toLowerCase()
      ? ` "${name}" (alt: ${alt})`
      : name || alt
        ? ` "${name || alt}"`
        : pic.targetName
          ? ` "${clipLabel(pic.targetName)}"`
          : ''
  const file =
    pic.targetName &&
    pic.targetName.toLowerCase() !== name.toLowerCase() &&
    pic.targetName.toLowerCase() !== alt.toLowerCase()
      ? ` [${clipLabel(pic.targetName)}]`
      : ''
  return `#${pic.index}${named}${size}${file}`
}

function formatChartTag(ch: PptxChartSummary): string {
  const names = ch.series.slice(0, 4).map((s) => clipLabel(s.name)).join(', ')
  const more = ch.series.length > 4 ? ` +${ch.series.length - 4}` : ''
  const detail = [ch.chartType, `${ch.categoryCount} cat${ch.categoryCount === 1 ? '' : 's'}`, names ? `series: ${names}${more}` : '']
    .filter(Boolean)
    .join(', ')
  return `#${ch.index} (${detail})`
}

/** Formats concise per-slide picture, table, chart, and speaker-notes metadata for Document Map output. */
export function formatPptxSlideExtras(slide: {
  pictures?: readonly PptxPictureSummary[]
  tables?: readonly PptxTableSummary[]
  charts?: readonly PptxChartSummary[]
  hasNotes?: boolean
}): string {
  const parts: string[] = []
  if (slide.pictures && slide.pictures.length > 0) {
    const shown = slide.pictures.slice(0, 6).map(formatPicTag).join(', ')
    const extra = slide.pictures.length > 6 ? ` (+${slide.pictures.length - 6} more)` : ''
    parts.push(`Pictures: ${shown}${extra}`)
  }
  if (slide.tables && slide.tables.length > 0) {
    const shown = slide.tables.slice(0, 6).map((t) => `#${t.index} (${t.rows}x${t.cols})`).join(', ')
    const extra = slide.tables.length > 6 ? ` (+${slide.tables.length - 6} more)` : ''
    parts.push(`Tables: ${shown}${extra}`)
  }
  if (slide.charts && slide.charts.length > 0) {
    const shown = slide.charts.slice(0, 6).map(formatChartTag).join(', ')
    const extra = slide.charts.length > 6 ? ` (+${slide.charts.length - 6} more)` : ''
    parts.push(`Charts: ${shown}${extra}`)
  }
  if (slide.hasNotes !== undefined) {
    parts.push(`Notes: ${slide.hasNotes ? 'yes' : 'no'}`)
  }
  return parts.join(' | ')
}

function formatChartNumber(v: number | null): string {
  if (v === null) {
    return '(empty)'
  }
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(6)))
}

/** Formats per-slide chart lines for `read_file` text output, capping values at 24 points per chart. */
export function formatPptxSlideChartLines(charts: readonly PptxChartSummary[]): string[] {
  const lines: string[] = []
  for (const ch of charts) {
    const titlePart = ch.title ? ` "${ch.title.slice(0, 60)}"` : ''
    const seriesNames = ch.series.map((s) => s.name).join(', ')
    lines.push(
      `[Chart #${ch.index} (${ch.chartType})${titlePart} | ${ch.categoryCount} categories | Series: ${seriesNames || '(none)'}]`
    )
    let remaining = MAX_PPTX_CHART_DISPLAY_POINTS
    let omittedTotal = 0
    for (const s of ch.series) {
      if (s.values.length === 0) {
        lines.push(`  ${s.name}: (no cached values)`)
        continue
      }
      if (remaining <= 0) {
        omittedTotal += s.values.length
        continue
      }
      const take = Math.min(remaining, s.values.length)
      const pairs: string[] = []
      for (let i = 0; i < take; i += 1) {
        const label = ch.categories[i] || `#${i + 1}`
        pairs.push(`${label}=${formatChartNumber(s.values[i] ?? null)}`)
      }
      remaining -= take
      const skipped = s.values.length - take
      omittedTotal += skipped
      const suffix = skipped > 0 ? `, ... (+${skipped} more)` : ''
      lines.push(`  ${s.name}: ${pairs.join(', ')}${suffix}`)
    }
    if (omittedTotal > 0 && remaining <= 0) {
      const totalPts = ch.series.reduce((acc, s) => acc + s.values.length, 0)
      if (totalPts > MAX_PPTX_CHART_DISPLAY_POINTS) {
        lines.push(`  (${MAX_PPTX_CHART_DISPLAY_POINTS} of ${totalPts} data points shown)`)
      }
    }
  }
  return lines
}
