// In-place PowerPoint chart data editor (`set` partial updates & full `categories`/`series` replacement).
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { withoutZeroStartForLosses } from '../pelago-office-files/pelago-chart-scale'
import {
  applySpanEdits,
  findDirectChildSpans,
  findElementSpans,
  type XmlTextEdit
} from '../pelago-office-files/pelago-docx-xml-span'
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import { cellName } from '../pelago-office-files/pelago-xlsx-cells'
import { resolvePartTargetPath, type PptxPackage } from './pelago-pptx-edit-package'
import {
  formatChartFormulaRange,
  inferChartSheetLayout,
  resolveChartEmbeddedWorkbook,
  syncChartEmbeddedWorkbookCells,
  syncChartEmbeddedWorkbookFull
} from './pelago-pptx-edit-chart-xlsx'
import {
  buildChartValXml,
  parseSeriesSpan,
  rewriteSeriesBlock,
  seriesFormulasFor
} from './pelago-pptx-edit-chart-xml'

const SKIP_SCAN = new Set(['Fallback'])

const SUPPORTED_PLOT_TAGS = new Set([
  'barChart',
  'bar3DChart',
  'lineChart',
  'line3DChart',
  'areaChart',
  'area3DChart',
  'pieChart',
  'pie3DChart',
  'doughnutChart'
])
const PIE_LIKE_TAGS = new Set(['pieChart', 'pie3DChart', 'doughnutChart'])
const ALL_PLOT_CHART_RE = /Chart$/

export type PptxChartEditChange =
  | { kind: 'chart'; slide: number; chart: number; set: Record<string, Record<string, number>> }
  | {
      kind: 'chart'
      slide: number
      chart: number
      categories: string[]
      series: { name: string; values: number[] }[]
    }

function listSlideChartRelIds(slideXml: string): string[] {
  const spTree = findElementSpans(slideXml, new Set(['spTree']), { skipLocalNames: SKIP_SCAN })[0]
  if (!spTree) {
    return []
  }
  const relIds: string[] = []
  const walk = (start: number, end: number): void => {
    for (const child of findDirectChildSpans(slideXml, start, end)) {
      if (SKIP_SCAN.has(child.localName)) {
        continue
      }
      if (child.localName === 'AlternateContent') {
        const choice = findDirectChildSpans(slideXml, child.openEnd, child.closeStart).find(
          (c) => c.localName === 'Choice'
        )
        if (choice) {
          walk(choice.openEnd, choice.closeStart)
        }
        continue
      }
      if (child.localName === 'grpSp') {
        walk(child.openEnd, child.closeStart)
        continue
      }
      if (child.localName !== 'graphicFrame') {
        continue
      }
      const chartEl = findElementSpans(slideXml, new Set(['chart']), {
        rangeStart: child.openEnd,
        rangeEnd: child.closeStart
      })[0]
      const rid = chartEl ? (extractXmlAttr(chartEl.attrs, 'r:id') ?? '').trim() : ''
      if (rid) {
        relIds.push(rid)
      }
    }
  }
  walk(spTree.openEnd, spTree.closeStart)
  return relIds
}

function resolveIndexByNameOrOneBased(
  key: string,
  labels: readonly string[],
  kindLabel: string,
  changeNumber: number
): number {
  const trimmed = key.trim()
  const exactIdx = labels.indexOf(key)
  if (exactIdx !== -1) {
    return exactIdx
  }
  const low = trimmed.toLowerCase()
  const ciMatches = labels.map((l, i) => ({ l, i })).filter((x) => x.l.trim().toLowerCase() === low)
  if (ciMatches.length === 1) {
    return ciMatches[0]!.i
  }
  if (ciMatches.length > 1) {
    throw new OfficeInputError(
      `Change #${changeNumber} (chart): ${kindLabel} "${key}" matched multiple entries; specify its 1-based number instead.`
    )
  }
  if (/^[1-9]\d*$/.test(trimmed)) {
    const num = Number.parseInt(trimmed, 10)
    if (num >= 1 && num <= labels.length) {
      return num - 1
    }
  }
  const available = labels.map((l, i) => `#${i + 1} "${l}"`).join(', ')
  throw new OfficeInputError(
    `Change #${changeNumber} (chart): ${kindLabel} "${key}" not found. Available: ${available || '(none)'}.`
  )
}

/** Applies partial (`set`) or full (`categories`/`series`) numeric updates to a PowerPoint chart + embedded workbook. */
export function applyPptxChartEdit(
  pkg: PptxPackage,
  changeNumber: number,
  op: PptxChartEditChange
): string {
  const slideRef = pkg.getSlide(op.slide, changeNumber, 'chart')
  const slideXml = pkg.readXml(slideRef.partPath) ?? ''
  const chartRelIds = listSlideChartRelIds(slideXml)
  if (chartRelIds.length === 0) {
    throw new OfficeInputError(`Change #${changeNumber} (chart): slide ${op.slide} has no charts.`)
  }
  if (op.chart < 1 || op.chart > chartRelIds.length) {
    throw new OfficeInputError(
      `Change #${changeNumber} (chart): chart #${op.chart} does not exist on slide ${op.slide} (slide has ${chartRelIds.length} chart${chartRelIds.length === 1 ? '' : 's'}).`
    )
  }
  const chartRelId = chartRelIds[op.chart - 1]!
  const rel = pkg.readPartRels(slideRef.partPath).find((r) => r.id === chartRelId)
  if (!rel || rel.targetMode === 'External') {
    throw new OfficeInputError(`Change #${changeNumber} (chart): chart #${op.chart} relationship is missing or external.`)
  }
  const chartPath = resolvePartTargetPath(slideRef.partPath, rel.target)
  const chartXml = pkg.readXml(chartPath)
  if (!chartXml) {
    throw new OfficeInputError(`Change #${changeNumber} (chart): chart part "${chartPath}" is missing.`)
  }

  const plotArea = findElementSpans(chartXml, new Set(['plotArea']))[0]
  if (!plotArea) {
    throw new OfficeInputError(`Change #${changeNumber} (chart): chart #${op.chart} on slide ${op.slide} has no plotArea.`)
  }
  const plotCharts = findDirectChildSpans(chartXml, plotArea.openEnd, plotArea.closeStart).filter((c) =>
    ALL_PLOT_CHART_RE.test(c.localName)
  )
  if (plotCharts.length === 0) {
    throw new OfficeInputError(`Change #${changeNumber} (chart): chart #${op.chart} on slide ${op.slide} has an unrecognized chart type.`)
  }
  if (plotCharts.length > 1) {
    throw new OfficeInputError(
      `Change #${changeNumber} (chart): combo charts (${plotCharts.map((p) => p.localName).join(' + ')}) are not supported; only column, bar, line, area, pie, and doughnut charts are supported.`
    )
  }
  const plotChart = plotCharts[0]!
  if (!SUPPORTED_PLOT_TAGS.has(plotChart.localName)) {
    throw new OfficeInputError(
      `Change #${changeNumber} (chart): chart type "${plotChart.localName}" is not supported; only column, bar, line, area, pie, and doughnut charts are supported.`
    )
  }
  const isPieLike = PIE_LIKE_TAGS.has(plotChart.localName)
  const serSpans = findDirectChildSpans(chartXml, plotChart.openEnd, plotChart.closeStart).filter(
    (c) => c.localName === 'ser'
  )
  if (serSpans.length === 0) {
    throw new OfficeInputError(`Change #${changeNumber} (chart): chart #${op.chart} on slide ${op.slide} has no data series.`)
  }

  const parsedSeries = serSpans.map((sp, i) => parseSeriesSpan(chartXml, sp, i))
  const sharedCategories = parsedSeries.reduce<string[]>(
    (best, s) => (s.categories.length > best.length ? s.categories : best),
    []
  )
  const firstCatRef = parsedSeries.find((s) => s.catRef)?.catRef ?? null
  const workbook = resolveChartEmbeddedWorkbook(pkg, chartPath, chartXml, changeNumber)
  const layout = inferChartSheetLayout({
    catRef: firstCatRef,
    seriesRefs: parsedSeries.map((s) => ({ txRef: s.txRef, valRef: s.valRef })),
    oldCatCount: Math.max(sharedCategories.length, ...parsedSeries.map((s) => s.values.length), 0),
    oldSeriesCount: parsedSeries.length
  })

  if ('set' in op) {
    const serNames = parsedSeries.map((s) => s.name)
    const modifiedSerIndices = new Set<number>()
    const cellUpdates: { sheet: string; cell: string; value: number }[] = []
    const changesDesc: string[] = []

    for (const [serKey, catMap] of Object.entries(op.set)) {
      const sIdx = resolveIndexByNameOrOneBased(serKey, serNames, 'series', changeNumber)
      const ser = parsedSeries[sIdx]!
      const cats = ser.categories.length > 0 ? ser.categories : sharedCategories
      const catCount = Math.max(cats.length, ser.values.length)
      const catLabels = Array.from({ length: catCount }, (_, i) => cats[i] || `#${i + 1}`)

      for (const [catKey, newValue] of Object.entries(catMap)) {
        const cIdx = resolveIndexByNameOrOneBased(catKey, catLabels, 'category', changeNumber)
        while (ser.values.length <= cIdx) {
          ser.values.push(null)
        }
        ser.values[cIdx] = newValue
        modifiedSerIndices.add(sIdx)
        changesDesc.push(`${ser.name}[${catLabels[cIdx]}]=${newValue}`)

        if (workbook) {
          const valRef = ser.valRef
          const targetSheet = valRef?.sheetName ?? layout.sheetName
          const row1 =
            layout.orientation === 'column'
              ? (valRef?.startRow1 ?? layout.dataStartRow1) + cIdx
              : (valRef?.startRow1 ?? layout.dataStartRow1 + sIdx)
          const col0 =
            layout.orientation === 'column'
              ? (valRef?.startCol0 ?? layout.dataStartCol0 + sIdx)
              : (valRef?.startCol0 ?? layout.dataStartCol0) + cIdx
          cellUpdates.push({ sheet: targetSheet, cell: cellName(row1 - 1, col0), value: newValue })
        }
      }
    }

    const edits: XmlTextEdit[] = []
    for (const sIdx of modifiedSerIndices) {
      const ser = parsedSeries[sIdx]!
      if (!ser.valSpan) {
        throw new OfficeInputError(
          `Change #${changeNumber} (chart): series "${ser.name}" has no numeric value element to update.`
        )
      }
      const formula = ser.valRef
        ? formatChartFormulaRange(
            ser.valRef.sheetName,
            ser.valRef.startCol0,
            ser.valRef.startRow1,
            ser.valRef.endCol0,
            ser.valRef.endRow1
          )
        : null
      edits.push({
        start: ser.valSpan.start,
        end: ser.valSpan.end,
        replacement: buildChartValXml(ser.values, ser.valFormatCode, formula)
      })
    }
    pkg.writeXml(
      chartPath,
      withoutZeroStartForLosses(applySpanEdits(chartXml, edits), parsedSeries.flatMap((s) => s.values))
    )
    if (workbook) {
      syncChartEmbeddedWorkbookCells(pkg, workbook, cellUpdates)
    }
    const wbNote = workbook
      ? 'updated chart cache and embedded Excel workbook'
      : 'no embedded Excel workbook (updated chart cache only)'
    return `Updated slide ${op.slide} chart #${op.chart} (${changesDesc.slice(0, 6).join(', ')}${changesDesc.length > 6 ? ` +${changesDesc.length - 6} more` : ''}; ${wbNote})`
  }

  if (isPieLike && op.series.length !== 1) {
    throw new OfficeInputError(
      `Change #${changeNumber} (chart): pie/doughnut charts support exactly 1 series (got ${op.series.length}).`
    )
  }
  const hasFormulaBacking = Boolean(workbook) || parsedSeries.some((s) => s.valRef || s.catRef || s.txRef)
  const templateSer = parsedSeries.at(-1)!
  const templateXml = chartXml.slice(templateSer.span.start, templateSer.span.end)

  const newSeriesXmls = op.series.map((s, idx) => {
    const base = parsedSeries[idx]
    const baseXml = base ? chartXml.slice(base.span.start, base.span.end) : templateXml
    const formulas = seriesFormulasFor(layout, hasFormulaBacking, idx, op.categories.length)
    return rewriteSeriesBlock({
      serXml: baseXml,
      index: idx,
      name: s.name,
      categories: op.categories,
      values: s.values,
      valFormatCode: base?.valFormatCode ?? templateSer.valFormatCode,
      txFormula: formulas.txFormula,
      catFormula: formulas.catFormula,
      valFormula: formulas.valFormula,
      isPieLike,
      stripCloneVisuals: !base
    })
  })

  const firstSerStart = parsedSeries[0]!.span.start
  const lastSerEnd = parsedSeries.at(-1)!.span.end
  const nextXml = chartXml.slice(0, firstSerStart) + newSeriesXmls.join('') + chartXml.slice(lastSerEnd)
  pkg.writeXml(chartPath, withoutZeroStartForLosses(nextXml, op.series.flatMap((s) => s.values)))

  if (workbook) {
    syncChartEmbeddedWorkbookFull(pkg, workbook, layout, op.categories, op.series)
  }
  const wbNote = workbook
    ? 'updated chart cache and embedded Excel workbook'
    : 'no embedded Excel workbook (updated chart cache only)'
  return `Replaced slide ${op.slide} chart #${op.chart} data (${op.series.length} series x ${op.categories.length} categories; ${wbNote})`
}
