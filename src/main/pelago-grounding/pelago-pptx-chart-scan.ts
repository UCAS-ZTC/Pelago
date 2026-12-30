// Linear DrawingML chart XML parser & formatter for PPTX read_file (index, type, series, categories, <=24 points).
import { posix } from 'node:path'
import { decodeXmlEntities, extractXmlAttr, scanXmlElements } from './pelago-ooxml-xml-scan'

export const MAX_PPTX_CHART_DISPLAY_POINTS = 24

const CHART_SPACE_CHILD_TAGS = new Set(['chart', 'externalData'])
const CHART_CHILD_TAGS = new Set(['title', 'plotArea'])
const PLOT_CHART_TAGS = new Set([
  'barChart',
  'bar3DChart',
  'lineChart',
  'line3DChart',
  'areaChart',
  'area3DChart',
  'pieChart',
  'pie3DChart',
  'doughnutChart',
  'scatterChart',
  'bubbleChart',
  'radarChart',
  'surfaceChart',
  'surface3DChart',
  'stockChart',
  'ofPieChart'
])
const BAR_DIR_TAGS = new Set(['barDir'])
const SER_TAGS = new Set(['ser'])
const SER_CHILD_TAGS = new Set(['tx', 'cat', 'val', 'xVal', 'yVal'])
const CACHE_TAGS = new Set(['strCache', 'numCache', 'strLit', 'numLit', 'multiLvlStrCache'])
const LVL_TAGS = new Set(['lvl'])
const PT_COUNT_TAGS = new Set(['ptCount'])
const PT_TAGS = new Set(['pt'])
const V_TAGS = new Set(['v'])
const TEXT_TAGS = new Set(['t', 'v'])
const F_TAGS = new Set(['f'])

export type PptxChartSeriesSummary = {
  name: string
  values: (number | null)[]
}

export type PptxChartSummary = {
  index: number
  shapeId: string
  name: string
  chartType: string
  title: string
  categories: string[]
  categoryCount: number
  series: PptxChartSeriesSummary[]
  hasWorkbook: boolean
}

function cleanText(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\p{Cc}/gu, '').trim()
}

function extractInlineText(xml: string): string {
  let out = ''
  scanXmlElements(xml, TEXT_TAGS, (el) => {
    if (el.inner) {
      out += decodeXmlEntities(el.inner)
    }
  })
  return cleanText(out)
}

function extractFirstFormula(xml: string): string {
  let found = ''
  scanXmlElements(xml, F_TAGS, (el) => {
    if (el.inner) {
      found = cleanText(decodeXmlEntities(el.inner))
      return false
    }
    return true
  })
  return found
}

function readIndexedPoints(cacheInner: string): { count: number; map: Map<number, string> } {
  let count = 0
  scanXmlElements(cacheInner, PT_COUNT_TAGS, (el) => {
    const n = Number.parseInt(extractXmlAttr(el.attrs, 'val') ?? '', 10)
    if (Number.isFinite(n) && n >= 0) {
      count = n
    }
    return false
  })
  const map = new Map<number, string>()
  scanXmlElements(cacheInner, PT_TAGS, (pt) => {
    const idx = Number.parseInt(extractXmlAttr(pt.attrs, 'idx') ?? '', 10)
    if (!Number.isInteger(idx) || idx < 0 || !pt.inner) {
      return
    }
    let val = ''
    scanXmlElements(pt.inner, V_TAGS, (v) => {
      if (v.inner) {
        val = cleanText(decodeXmlEntities(v.inner))
      }
      return false
    })
    map.set(idx, val)
    if (idx + 1 > count) {
      count = idx + 1
    }
  })
  return { count, map }
}

function extractCategoryLabels(catInner: string): string[] {
  let labels: string[] = []
  scanXmlElements(catInner, CACHE_TAGS, (cache) => {
    if (!cache.inner) {
      return true
    }
    if (cache.localName === 'multiLvlStrCache') {
      const levels: { count: number; map: Map<number, string> }[] = []
      scanXmlElements(cache.inner, LVL_TAGS, (lvl) => {
        if (lvl.inner) {
          levels.push(readIndexedPoints(lvl.inner))
        }
      })
      const count = levels.reduce((m, l) => Math.max(m, l.count), 0)
      labels = Array.from({ length: count }, (_, i) =>
        levels
          .map((l) => l.map.get(i) ?? '')
          .filter(Boolean)
          .toReversed()
          .join(' / ')
      )
      return false
    }
    const { count, map } = readIndexedPoints(cache.inner)
    labels = Array.from({ length: count }, (_, i) => map.get(i) ?? '')
    return false
  })
  return labels
}

function extractNumericValues(valInner: string): (number | null)[] {
  let values: (number | null)[] = []
  scanXmlElements(valInner, CACHE_TAGS, (cache) => {
    if (!cache.inner) {
      return true
    }
    const { count, map } = readIndexedPoints(cache.inner)
    values = Array.from({ length: count }, (_, i) => {
      const raw = map.get(i)
      if (raw === undefined || raw === '') {
        return null
      }
      const num = Number(raw)
      return Number.isFinite(num) ? num : null
    })
    return false
  })
  return values
}

function detectPlotType(localName: string, plotInner: string): string {
  if (localName === 'barChart' || localName === 'bar3DChart') {
    let dir = 'col'
    scanXmlElements(plotInner, BAR_DIR_TAGS, (el) => {
      const val = extractXmlAttr(el.attrs, 'val')
      if (val) {
        dir = val
      }
      return false
    })
    return dir === 'bar' ? 'bar' : 'column'
  }
  if (localName === 'lineChart' || localName === 'line3DChart') { return 'line' }
  if (localName === 'areaChart' || localName === 'area3DChart') { return 'area' }
  if (localName === 'pieChart' || localName === 'pie3DChart') { return 'pie' }
  if (localName === 'doughnutChart') { return 'doughnut' }
  if (localName === 'scatterChart') { return 'scatter' }
  if (localName === 'bubbleChart') { return 'bubble' }
  if (localName === 'radarChart') { return 'radar' }
  if (localName === 'surfaceChart' || localName === 'surface3DChart') { return 'surface' }
  if (localName === 'stockChart') { return 'stock' }
  if (localName === 'ofPieChart') { return 'ofPie' }
  return 'chart'
}

/** Parses one `ppt/charts/chartN.xml` part into structured type, series, categories, and cached values. */
export function parsePptxChartXml(
  xml: string,
  meta: { shapeId?: string; name?: string } = {}
): Omit<PptxChartSummary, 'index'> | null {
  let title = ''
  let hasWorkbook = false
  const plotTypes: string[] = []
  let categories: string[] = []
  const series: PptxChartSeriesSummary[] = []

  scanXmlElements(xml, CHART_SPACE_CHILD_TAGS, (top) => {
    if (top.localName === 'externalData') {
      if (extractXmlAttr(top.attrs, 'r:id')) {
        hasWorkbook = true
      }
      return
    }
    if (top.localName !== 'chart' || !top.inner) {
      return
    }
    scanXmlElements(top.inner, CHART_CHILD_TAGS, (child) => {
      if (child.localName === 'title' && child.inner && !title) {
        title = extractInlineText(child.inner)
      } else if (child.localName === 'plotArea' && child.inner) {
        scanXmlElements(child.inner, PLOT_CHART_TAGS, (plot) => {
          if (!plot.inner) {
            return
          }
          plotTypes.push(detectPlotType(plot.localName, plot.inner))
          scanXmlElements(plot.inner, SER_TAGS, (ser) => {
            if (!ser.inner) {
              return
            }
            let serName = ''
            let serVals: (number | null)[] = []
            scanXmlElements(ser.inner, SER_CHILD_TAGS, (part) => {
              if (!part.inner) {
                return
              }
              if (part.localName === 'tx') {
                serName = extractInlineText(part.inner) || extractFirstFormula(part.inner)
              } else if (part.localName === 'cat' || part.localName === 'xVal') {
                const cats = extractCategoryLabels(part.inner)
                if (cats.length > categories.length) {
                  categories = cats
                }
              } else if (part.localName === 'val' || part.localName === 'yVal') {
                serVals = extractNumericValues(part.inner)
              }
            })
            series.push({ name: serName || `Series ${series.length + 1}`, values: serVals })
          })
        })
      }
    })
  })

  if (plotTypes.length === 0 && series.length === 0 && !title) {
    return null
  }
  const chartType = plotTypes.length > 1 ? 'combo' : (plotTypes[0] ?? 'chart')
  const categoryCount = Math.max(categories.length, ...series.map((s) => s.values.length), 0)
  return {
    shapeId: meta.shapeId ?? '',
    name: meta.name ?? '',
    chartType,
    title,
    categories,
    categoryCount,
    series,
    hasWorkbook
  }
}

const FRAME_CHART_CHILD_TAGS = new Set(['nvGraphicFramePr', 'graphic'])
const CNVPR_TAG = new Set(['cNvPr'])
const CHART_REF_TAG = new Set(['chart'])

function resolveRelTargetPath(ownerPath: string, rawTarget: string): string | null {
  const slashed = rawTarget.replace(/\\/g, '/').trim()
  if (!slashed) {
    return null
  }
  const baseDir = posix.dirname(ownerPath)
  const joined = slashed.startsWith('/') ? slashed.slice(1) : posix.join(baseDir === '.' ? '' : baseDir, slashed)
  const norm = posix.normalize(joined).replace(/^\/+/, '')
  return norm && norm !== '.' && !norm.startsWith('..') ? norm : null
}

/** Extracts chart metadata from one `<p:graphicFrame>` inner XML, resolving and parsing its chart XML part. */
export function extractSlideGraphicFrameChart(
  frameInner: string,
  relTargets: ReadonlyMap<string, string>,
  options?: { slidePath?: string; readPartXml?: (partPath: string) => string | null }
): Omit<PptxChartSummary, 'index'> | null {
  let shapeId = ''
  let name = ''
  let chartRelId = ''
  scanXmlElements(frameInner, FRAME_CHART_CHILD_TAGS, (child) => {
    if (!child.inner) {
      return
    }
    if (child.localName === 'nvGraphicFramePr') {
      scanXmlElements(child.inner, CNVPR_TAG, (el) => {
        shapeId = (extractXmlAttr(el.attrs, 'id') ?? '').trim()
        name = (extractXmlAttr(el.attrs, 'name') ?? '').trim()
        return false
      })
    } else if (child.localName === 'graphic') {
      scanXmlElements(child.inner, CHART_REF_TAG, (el) => {
        chartRelId = (extractXmlAttr(el.attrs, 'r:id') ?? '').trim()
        return false
      })
    }
  })
  if (!chartRelId) {
    return null
  }
  const rawTarget = relTargets.get(chartRelId)
  const chartPath = rawTarget ? resolveRelTargetPath(options?.slidePath ?? 'ppt/slides/slide1.xml', rawTarget) : null
  const chartXml = chartPath && options?.readPartXml ? options.readPartXml(chartPath) : null
  return (
    (chartXml ? parsePptxChartXml(chartXml, { shapeId, name }) : null) ?? {
      shapeId,
      name,
      chartType: 'chart',
      title: '',
      categories: [],
      categoryCount: 0,
      series: [],
      hasWorkbook: false
    }
  )
}
