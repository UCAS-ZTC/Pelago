// Linear O(N) DrawingML chart XML parser for XLSX read-back (type, title, anchor, data ranges).
import { cellName } from '../pelago-office-files/pelago-xlsx-cells'
import { decodeXmlEntities, extractXmlAttr, scanXmlElements } from './pelago-ooxml-xml-scan'

const FROM_TAGS = new Set(['from'])
const COL_ROW_TAGS = new Set(['col', 'row'])
const CHART_ROOT_TAGS = new Set(['chart'])
const CHART_CHILD_TAGS = new Set(['title', 'plotArea'])
const PLOT_CHART_TAGS = new Set([
  'barChart',
  'bar3DChart',
  'lineChart',
  'line3DChart',
  'pieChart',
  'pie3DChart',
  'doughnutChart',
  'areaChart',
  'scatterChart'
])
const BAR_DIR_TAGS = new Set(['barDir'])
const SER_TAGS = new Set(['ser'])
const SER_PART_TAGS = new Set(['tx', 'cat', 'val', 'xVal', 'yVal'])
const TEXT_VAL_TAGS = new Set(['t', 'v'])
const FORMULA_TAG = new Set(['f'])

export type XlsxExtractedChart = {
  type: string
  title?: string
  place?: string
  categories?: string
  series: { name?: string; values?: string }[]
}

function cleanText(text: string): string {
  return text.replace(/[\r\n\t]+/g, ' ').replace(/\p{Cc}/gu, '').trim()
}

function extractFirstFormula(xml: string): string | undefined {
  let found: string | undefined
  scanXmlElements(xml, FORMULA_TAG, (el) => {
    if (el.inner) {
      found = cleanText(decodeXmlEntities(el.inner))
      return false
    }
    return true
  })
  return found
}

function extractInlineText(xml: string): string {
  let out = ''
  scanXmlElements(xml, TEXT_VAL_TAGS, (el) => {
    if (el.inner) {
      out += decodeXmlEntities(el.inner)
    }
  })
  return cleanText(out)
}

/** Extracts top-left anchor cell (e.g. "M2") from a DrawingML `<xdr:twoCellAnchor>` or `<xdr:oneCellAnchor>`. */
export function parseChartAnchorPlace(anchorXml: string): string | undefined {
  let col: number | null = null
  let row: number | null = null
  scanXmlElements(anchorXml, FROM_TAGS, (fromEl) => {
    if (!fromEl.inner) {
      return false
    }
    scanXmlElements(fromEl.inner, COL_ROW_TAGS, (el) => {
      if (!el.inner) {
        return true
      }
      const n = Number.parseInt(el.inner.trim(), 10)
      if (Number.isInteger(n) && n >= 0) {
        if (el.localName === 'col') { col = n }
        else if (el.localName === 'row') { row = n }
      }
      return true
    })
    return false
  })
  return col !== null && row !== null ? cellName(row, col) : undefined
}

/** Extracts chart type, title, category range, and series names/ranges from `xl/charts/chartN.xml`. */
export function parseXlsxChartXml(xml: string, place?: string): XlsxExtractedChart | null {
  let title: string | undefined
  let chartType = 'chart'
  let categories: string | undefined
  const series: { name?: string; values?: string }[] = []

  scanXmlElements(xml, CHART_ROOT_TAGS, (chartEl) => {
    if (!chartEl.inner) {
      return false
    }
    scanXmlElements(chartEl.inner, CHART_CHILD_TAGS, (child) => {
      if (child.localName === 'title' && child.inner && !title) {
        const extracted = extractInlineText(child.inner)
        if (extracted) { title = extracted }
      } else if (child.localName === 'plotArea' && child.inner) {
        scanXmlElements(child.inner, PLOT_CHART_TAGS, (plot) => {
          if (!plot.inner) { return true }
          if (plot.localName === 'barChart' || plot.localName === 'bar3DChart') {
            chartType = 'column'
            scanXmlElements(plot.inner, BAR_DIR_TAGS, (dir) => {
              if (extractXmlAttr(dir.attrs, 'val') === 'bar') { chartType = 'bar' }
              return false
            })
          } else if (plot.localName === 'lineChart' || plot.localName === 'line3DChart') {
            chartType = 'line'
          } else if (
            plot.localName === 'pieChart' ||
            plot.localName === 'pie3DChart' ||
            plot.localName === 'doughnutChart'
          ) {
            chartType = 'pie'
          } else if (plot.localName === 'areaChart') {
            chartType = 'area'
          } else if (plot.localName === 'scatterChart') {
            chartType = 'scatter'
          }
          scanXmlElements(plot.inner, SER_TAGS, (ser) => {
            if (!ser.inner) { return true }
            let name: string | undefined
            let values: string | undefined
            scanXmlElements(ser.inner, SER_PART_TAGS, (part) => {
              if (!part.inner) { return true }
              if (part.localName === 'tx') {
                const txt = extractInlineText(part.inner) || extractFirstFormula(part.inner)
                if (txt) { name = txt }
              } else if ((part.localName === 'cat' || part.localName === 'xVal') && !categories) {
                categories = extractFirstFormula(part.inner)
              } else if (part.localName === 'val' || part.localName === 'yVal') {
                values = extractFirstFormula(part.inner)
              }
              return true
            })
            series.push({ ...(name ? { name } : {}), ...(values ? { values } : {}) })
            return true
          })
          return false
        })
      }
      return true
    })
    return false
  })

  if (series.length === 0 && !title && chartType === 'chart') {
    return null
  }
  return {
    type: chartType,
    ...(title ? { title } : {}),
    ...(place ? { place } : {}),
    ...(categories ? { categories } : {}),
    series
  }
}
