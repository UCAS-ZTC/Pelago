// Extracts worksheet structural metadata (merges, autoFilter, frozen panes, charts) and formats map lines.
import { posix } from 'node:path'
import { extractXmlAttr, scanXmlElements } from './pelago-ooxml-xml-scan'
import type { OoxmlZipReader } from './pelago-ooxml-zip'
import {
  parseChartAnchorPlace,
  parseXlsxChartXml,
  type XlsxExtractedChart
} from './pelago-xlsx-chart-reader'

export type { XlsxExtractedChart }

const MERGE_CELLS_TAGS = new Set(['mergeCells'])
const MERGE_CELL_TAGS = new Set(['mergeCell'])
const AUTO_FILTER_TAGS = new Set(['autoFilter'])
const PANE_TAGS = new Set(['pane'])
const DRAWING_TAGS = new Set(['drawing'])
const REL_TAGS = new Set(['Relationship'])
const ANCHOR_TAGS = new Set(['twoCellAnchor', 'oneCellAnchor', 'absoluteAnchor'])
const CHART_REF_TAGS = new Set(['chart'])

const MAX_DISPLAY_MERGES = 20
const MAX_EXTRACTED_CHARTS = 20

export type XlsxWorksheetExtras = {
  merges: string[]
  totalMerges: number
  autoFilter?: string
  frozenRows?: number
  frozenCols?: number
  charts: XlsxExtractedChart[]
}

function resolveRelTarget(partPath: string, rawTarget: string): string | null {
  const slashed = rawTarget.replace(/\\/g, '/').trim()
  if (!slashed) {
    return null
  }
  const joined = slashed.startsWith('/') ? slashed.slice(1) : posix.join(posix.dirname(partPath), slashed)
  const normalized = posix.normalize(joined).replace(/^\/+/, '')
  return !normalized || normalized === '.' || normalized.startsWith('..') ? null : normalized
}

function readPartRels(zip: OoxmlZipReader, partPath: string): Map<string, string> {
  const relsPath = posix.join(posix.dirname(partPath), '_rels', `${posix.basename(partPath)}.rels`)
  const relsXml = zip.readXmlEntry(relsPath)
  const map = new Map<string, string>()
  if (!relsXml) {
    return map
  }
  scanXmlElements(relsXml, REL_TAGS, (el) => {
    const id = extractXmlAttr(el.attrs, 'Id')
    const target = extractXmlAttr(el.attrs, 'Target')
    if (id && target) {
      const resolved = resolveRelTarget(partPath, target)
      if (resolved) { map.set(id, resolved) }
    }
  })
  return map
}

/** Extracts merges, autoFilter, frozen panes, and embedded charts for one worksheet. */
export function extractWorksheetExtras(
  zip: OoxmlZipReader,
  sheetPath: string,
  sheetXml: string
): XlsxWorksheetExtras {
  const merges: string[] = []
  let totalMerges = 0
  if (sheetXml.includes('mergeCell')) {
    scanXmlElements(sheetXml, MERGE_CELLS_TAGS, (block) => {
      if (!block.inner) { return false }
      scanXmlElements(block.inner, MERGE_CELL_TAGS, (el) => {
        const ref = extractXmlAttr(el.attrs, 'ref')
        if (ref) {
          totalMerges += 1
          if (merges.length < MAX_DISPLAY_MERGES) { merges.push(ref.trim()) }
        }
        return true
      })
      return false
    }, 2)
  }

  let autoFilter: string | undefined
  if (sheetXml.includes('autoFilter')) {
    scanXmlElements(sheetXml, AUTO_FILTER_TAGS, (el) => {
      const ref = extractXmlAttr(el.attrs, 'ref')?.trim()
      if (ref) { autoFilter = ref; return false }
      return true
    }, 4)
  }

  let frozenRows: number | undefined
  let frozenCols: number | undefined
  if (sheetXml.includes('pane')) {
    scanXmlElements(sheetXml, PANE_TAGS, (el) => {
      const state = extractXmlAttr(el.attrs, 'state')
      if (state === 'frozen' || state === 'frozenSplit') {
        const y = Number.parseInt(extractXmlAttr(el.attrs, 'ySplit') ?? '', 10)
        const x = Number.parseInt(extractXmlAttr(el.attrs, 'xSplit') ?? '', 10)
        if (Number.isInteger(y) && y > 0) { frozenRows = y }
        if (Number.isInteger(x) && x > 0) { frozenCols = x }
        return false
      }
      return true
    }, 4)
  }

  const charts: XlsxExtractedChart[] = []
  if (sheetXml.includes('drawing')) {
    const sheetRels = readPartRels(zip, sheetPath)
    scanXmlElements(sheetXml, DRAWING_TAGS, (drawingEl) => {
      const rId = extractXmlAttr(drawingEl.attrs, 'r:id') ?? extractXmlAttr(drawingEl.attrs, 'id')
      const drawingPath = rId ? sheetRels.get(rId) : undefined
      if (!drawingPath) { return true }
      const drawingXml = zip.readXmlEntry(drawingPath)
      if (!drawingXml) { return true }
      const drawingRels = readPartRels(zip, drawingPath)
      scanXmlElements(drawingXml, ANCHOR_TAGS, (anchor) => {
        if (!anchor.inner || charts.length >= MAX_EXTRACTED_CHARTS) {
          return charts.length < MAX_EXTRACTED_CHARTS
        }
        const place = parseChartAnchorPlace(anchor.inner)
        scanXmlElements(anchor.inner, CHART_REF_TAGS, (chartRef) => {
          const cId = extractXmlAttr(chartRef.attrs, 'r:id') ?? extractXmlAttr(chartRef.attrs, 'id')
          const chartPath = cId ? drawingRels.get(cId) : undefined
          const chartXml = chartPath ? zip.readXmlEntry(chartPath) : null
          const parsed = chartXml ? parseXlsxChartXml(chartXml, place) : null
          if (parsed) { charts.push(parsed) }
          return false
        })
        return true
      })
      return charts.length < MAX_EXTRACTED_CHARTS
    }, 4)
  }

  return {
    merges,
    totalMerges,
    ...(autoFilter ? { autoFilter } : {}),
    ...(frozenRows ? { frozenRows } : {}),
    ...(frozenCols ? { frozenCols } : {}),
    charts
  }
}

/** Formats indented layout and chart metadata lines for one worksheet in the XLSX Document Map. */
export function formatXlsxSheetExtrasLines(extras: {
  merges?: readonly string[]
  totalMerges?: number
  autoFilter?: string
  frozenRows?: number
  frozenCols?: number
  charts?: readonly XlsxExtractedChart[]
}): string[] {
  const out: string[] = []
  const layoutParts: string[] = []
  if (extras.merges && extras.merges.length > 0) {
    const more =
      extras.totalMerges && extras.totalMerges > extras.merges.length
        ? ` (+${extras.totalMerges - extras.merges.length} more)`
        : ''
    layoutParts.push(`Merges: ${extras.merges.join(', ')}${more}`)
  }
  if (extras.autoFilter) { layoutParts.push(`Filter: ${extras.autoFilter}`) }
  if (extras.frozenRows || extras.frozenCols) {
    const parts = [
      ...(extras.frozenRows ? [extras.frozenRows === 1 ? 'row 1' : `rows 1-${extras.frozenRows}`] : []),
      ...(extras.frozenCols ? [extras.frozenCols === 1 ? 'col 1' : `cols 1-${extras.frozenCols}`] : [])
    ]
    layoutParts.push(`Frozen: ${parts.join(', ')}`)
  }
  if (layoutParts.length > 0) {
    out.push(`  Layout: ${layoutParts.join(' | ')}`)
  }
  if (extras.charts && extras.charts.length > 0) {
    const chartDescs = extras.charts.map((c, idx) => {
      const title = c.title ? ` "${c.title}"` : ''
      const place = c.place ? ` at ${c.place}` : ''
      const dataParts = [
        ...(c.categories ? [`categories ${c.categories}`] : []),
        ...(c.series.length > 0
          ? [
              `series ${c.series
                .map((ser) => `${ser.name ? `"${ser.name}"=` : ''}${ser.values ?? '?'}`)
                .join(', ')}`
            ]
          : [])
      ]
      return `[${idx + 1}] ${c.type}${title}${place}${dataParts.length > 0 ? ` (${dataParts.join('; ')})` : ''}`
    })
    out.push(`  Charts (${extras.charts.length}): ${chartDescs.join(' | ')}`)
  }
  return out
}
