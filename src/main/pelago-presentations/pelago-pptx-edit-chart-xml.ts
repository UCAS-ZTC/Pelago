// DrawingML chart XML series parsing, formula-range formatting, and in-place series rewrite helpers.
import { decodeXmlEntities, extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { upsertOrderedChild } from '../pelago-office-files/pelago-docx-xml-mutate'
import {
  applySpanEdits,
  findDirectChildSpans,
  findElementSpans,
  type XmlSpan,
  type XmlTextEdit
} from '../pelago-office-files/pelago-docx-xml-span'
import { escapeOfficeXml } from '../pelago-office-files/pelago-office-xml'
import {
  formatChartFormulaRange,
  parseChartFormulaRef,
  type ChartFormulaRef,
  type ChartSheetLayout
} from './pelago-pptx-edit-chart-xlsx'

const CHART_SER_ORDER = [
  'idx', 'order', 'tx', 'spPr', 'invertIfNegative', 'marker', 'explosion', 'pictureOptions',
  'dPt', 'dLbls', 'trendline', 'errBars', 'cat', 'xVal', 'val', 'yVal', 'bubbleSize',
  'bubble3D', 'shape', 'smooth', 'extLst'
] as const

export type ParsedSeriesSpan = {
  span: XmlSpan
  name: string
  txSpan: XmlSpan | null
  txRef: ChartFormulaRef | null
  catSpan: XmlSpan | null
  catRef: ChartFormulaRef | null
  categories: string[]
  valSpan: XmlSpan | null
  valRef: ChartFormulaRef | null
  valFormatCode: string
  values: (number | null)[]
}

function readTagInnerText(xml: string, span: XmlSpan | undefined): string {
  if (!span || span.selfClosing) {
    return ''
  }
  return decodeXmlEntities(xml.slice(span.openEnd, span.closeStart)).trim()
}

function readIndexedCacheValues(xml: string, container: XmlSpan): { count: number; map: Map<number, string> } {
  const ptCountEl = findElementSpans(xml, new Set(['ptCount']), {
    rangeStart: container.openEnd,
    rangeEnd: container.closeStart
  })[0]
  let count = ptCountEl ? Number.parseInt(extractXmlAttr(ptCountEl.attrs, 'val') ?? '0', 10) : 0
  if (!Number.isFinite(count) || count < 0) {
    count = 0
  }
  const map = new Map<number, string>()
  for (const pt of findElementSpans(xml, new Set(['pt']), {
    rangeStart: container.openEnd,
    rangeEnd: container.closeStart
  })) {
    const idx = Number.parseInt(extractXmlAttr(pt.attrs, 'idx') ?? '', 10)
    if (!Number.isInteger(idx) || idx < 0) {
      continue
    }
    const vEl = findElementSpans(xml, new Set(['v']), { rangeStart: pt.openEnd, rangeEnd: pt.closeStart })[0]
    map.set(idx, readTagInnerText(xml, vEl))
    if (idx + 1 > count) {
      count = idx + 1
    }
  }
  return { count, map }
}

/** Parses one `<c:ser>` block into its spans, formula references, categories, and cached values. */
export function parseSeriesSpan(chartXml: string, serSpan: XmlSpan, fallbackIdx: number): ParsedSeriesSpan {
  const children = findDirectChildSpans(chartXml, serSpan.openEnd, serSpan.closeStart)
  const txSpan = children.find((c) => c.localName === 'tx') ?? null
  const catSpan = children.find((c) => c.localName === 'cat') ?? null
  const valSpan = children.find((c) => c.localName === 'val') ?? null

  let name = ''
  let txRef: ChartFormulaRef | null = null
  if (txSpan) {
    const fEl = findElementSpans(chartXml, new Set(['f']), { rangeStart: txSpan.openEnd, rangeEnd: txSpan.closeStart })[0]
    txRef = parseChartFormulaRef(readTagInnerText(chartXml, fEl))
    const vEl = findElementSpans(chartXml, new Set(['v']), { rangeStart: txSpan.openEnd, rangeEnd: txSpan.closeStart })[0]
    name = readTagInnerText(chartXml, vEl)
  }

  let catRef: ChartFormulaRef | null = null
  let categories: string[] = []
  if (catSpan) {
    const fEl = findElementSpans(chartXml, new Set(['f']), { rangeStart: catSpan.openEnd, rangeEnd: catSpan.closeStart })[0]
    catRef = parseChartFormulaRef(readTagInnerText(chartXml, fEl))
    const multi = findElementSpans(chartXml, new Set(['multiLvlStrCache']), {
      rangeStart: catSpan.openEnd,
      rangeEnd: catSpan.closeStart
    })[0]
    if (multi) {
      const lvls = findElementSpans(chartXml, new Set(['lvl']), {
        rangeStart: multi.openEnd,
        rangeEnd: multi.closeStart
      }).map((lvl) => readIndexedCacheValues(chartXml, lvl))
      const count = lvls.reduce((m, l) => Math.max(m, l.count), 0)
      categories = Array.from({ length: count }, (_, i) =>
        lvls
          .map((l) => l.map.get(i) ?? '')
          .filter(Boolean)
          .toReversed()
          .join(' / ')
      )
    } else {
      const cache = findElementSpans(chartXml, new Set(['strCache', 'numCache', 'strLit', 'numLit']), {
        rangeStart: catSpan.openEnd,
        rangeEnd: catSpan.closeStart
      })[0]
      if (cache) {
        const { count, map } = readIndexedCacheValues(chartXml, cache)
        categories = Array.from({ length: count }, (_, i) => map.get(i) ?? '')
      }
    }
  }

  let valRef: ChartFormulaRef | null = null
  let valFormatCode = 'General'
  let values: (number | null)[] = []
  if (valSpan) {
    const fEl = findElementSpans(chartXml, new Set(['f']), { rangeStart: valSpan.openEnd, rangeEnd: valSpan.closeStart })[0]
    valRef = parseChartFormulaRef(readTagInnerText(chartXml, fEl))
    const fmtEl = findElementSpans(chartXml, new Set(['formatCode']), {
      rangeStart: valSpan.openEnd,
      rangeEnd: valSpan.closeStart
    })[0]
    const fmtText = readTagInnerText(chartXml, fmtEl)
    if (fmtText) {
      valFormatCode = fmtText
    }
    const cache = findElementSpans(chartXml, new Set(['numCache', 'numLit']), {
      rangeStart: valSpan.openEnd,
      rangeEnd: valSpan.closeStart
    })[0]
    if (cache) {
      const { count, map } = readIndexedCacheValues(chartXml, cache)
      values = Array.from({ length: count }, (_, i) => {
        const raw = map.get(i)
        if (!raw) {
          return null
        }
        const n = Number(raw)
        return Number.isFinite(n) ? n : null
      })
    }
  }

  return {
    span: serSpan,
    name: name || `Series ${fallbackIdx + 1}`,
    txSpan,
    txRef,
    catSpan,
    catRef,
    categories,
    valSpan,
    valRef,
    valFormatCode,
    values
  }
}

function buildStrPtsXml(items: readonly string[]): string {
  const pts = items.map((s, idx) => `<c:pt idx="${idx}"><c:v>${escapeOfficeXml(s)}</c:v></c:pt>`).join('')
  return `<c:ptCount val="${items.length}"/>${pts}`
}

function buildNumPtsXml(values: readonly (number | null)[], formatCode: string): string {
  const pts = values
    .map((v, idx) => (v !== null && Number.isFinite(v) ? `<c:pt idx="${idx}"><c:v>${v}</c:v></c:pt>` : ''))
    .join('')
  return `<c:formatCode>${escapeOfficeXml(formatCode)}</c:formatCode><c:ptCount val="${values.length}"/>${pts}`
}

export function buildChartTxXml(name: string, formula: string | null): string {
  const cache = `<c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escapeOfficeXml(name)}</c:v></c:pt></c:strCache>`
  return formula
    ? `<c:tx><c:strRef><c:f>${escapeOfficeXml(formula)}</c:f>${cache}</c:strRef></c:tx>`
    : `<c:tx><c:v>${escapeOfficeXml(name)}</c:v></c:tx>`
}

export function buildChartCatXml(categories: readonly string[], formula: string | null): string {
  const pts = buildStrPtsXml(categories)
  return formula
    ? `<c:cat><c:strRef><c:f>${escapeOfficeXml(formula)}</c:f><c:strCache>${pts}</c:strCache></c:strRef></c:cat>`
    : `<c:cat><c:strLit>${pts}</c:strLit></c:cat>`
}

export function buildChartValXml(
  values: readonly (number | null)[],
  formatCode: string,
  formula: string | null
): string {
  const pts = buildNumPtsXml(values, formatCode)
  return formula
    ? `<c:val><c:numRef><c:f>${escapeOfficeXml(formula)}</c:f><c:numCache>${pts}</c:numCache></c:numRef></c:val>`
    : `<c:val><c:numLit>${pts}</c:numLit></c:val>`
}

/** Rewrites one `<c:ser>` block in place, preserving colors, labels, trendlines, markers, and smooth flags. */
export function rewriteSeriesBlock(args: {
  serXml: string
  index: number
  name: string
  categories: readonly string[]
  values: readonly number[]
  valFormatCode: string
  txFormula: string | null
  catFormula: string | null
  valFormula: string | null
  isPieLike: boolean
  stripCloneVisuals: boolean
}): string {
  const root = findElementSpans(args.serXml, new Set(['ser']))[0]
  if (!root) {
    return args.serXml
  }
  const children = findDirectChildSpans(args.serXml, root.openEnd, root.closeStart)
  const edits: XmlTextEdit[] = []
  let hasTx = false
  let hasCat = false
  let hasVal = false

  for (const ch of children) {
    if (ch.localName === 'idx') {
      edits.push({ start: ch.start, end: ch.end, replacement: `<c:idx val="${args.index}"/>` })
    } else if (ch.localName === 'order') {
      edits.push({ start: ch.start, end: ch.end, replacement: `<c:order val="${args.index}"/>` })
    } else if (ch.localName === 'tx') {
      hasTx = true
      edits.push({ start: ch.start, end: ch.end, replacement: buildChartTxXml(args.name, args.txFormula) })
    } else if (ch.localName === 'cat') {
      hasCat = true
      edits.push({ start: ch.start, end: ch.end, replacement: buildChartCatXml(args.categories, args.catFormula) })
    } else if (ch.localName === 'val') {
      hasVal = true
      edits.push({
        start: ch.start,
        end: ch.end,
        replacement: buildChartValXml(args.values, args.valFormatCode, args.valFormula)
      })
    } else if (args.stripCloneVisuals && (ch.localName === 'spPr' || ch.localName === 'trendline')) {
      edits.push({ start: ch.start, end: ch.end, replacement: '' })
    } else if (args.isPieLike && ch.localName === 'dPt') {
      const idxEl = findElementSpans(args.serXml, new Set(['idx']), {
        rangeStart: ch.openEnd,
        rangeEnd: ch.closeStart
      })[0]
      const ptIdx = idxEl ? Number.parseInt(extractXmlAttr(idxEl.attrs, 'val') ?? '-1', 10) : -1
      if (ptIdx >= args.categories.length) {
        edits.push({ start: ch.start, end: ch.end, replacement: '' })
      }
    }
  }

  let out = applySpanEdits(args.serXml, edits)
  if (!hasTx) {
    out = upsertOrderedChild(out, root.tagName, 'tx', buildChartTxXml(args.name, args.txFormula), CHART_SER_ORDER)
  }
  if (!hasCat) {
    out = upsertOrderedChild(out, root.tagName, 'cat', buildChartCatXml(args.categories, args.catFormula), CHART_SER_ORDER)
  }
  if (!hasVal) {
    out = upsertOrderedChild(
      out,
      root.tagName,
      'val',
      buildChartValXml(args.values, args.valFormatCode, args.valFormula),
      CHART_SER_ORDER
    )
  }
  return out
}

export function seriesFormulasFor(
  layout: ChartSheetLayout,
  hasWorkbook: boolean,
  serIdx: number,
  catCount: number
): { txFormula: string | null; catFormula: string | null; valFormula: string | null } {
  if (!hasWorkbook) {
    return { txFormula: null, catFormula: null, valFormula: null }
  }
  if (layout.orientation === 'column') {
    const col = layout.dataStartCol0 + serIdx
    const endRow = layout.dataStartRow1 + catCount - 1
    return {
      txFormula: formatChartFormulaRange(layout.sheetName, col, layout.headerRow1, col, layout.headerRow1),
      catFormula: formatChartFormulaRange(layout.sheetName, layout.labelCol0, layout.dataStartRow1, layout.labelCol0, endRow),
      valFormula: formatChartFormulaRange(layout.sheetName, col, layout.dataStartRow1, col, endRow)
    }
  }
  const row = layout.dataStartRow1 + serIdx
  const endCol = layout.dataStartCol0 + catCount - 1
  return {
    txFormula: formatChartFormulaRange(layout.sheetName, layout.labelCol0, row, layout.labelCol0, row),
    catFormula: formatChartFormulaRange(layout.sheetName, layout.dataStartCol0, layout.headerRow1, endCol, layout.headerRow1),
    valFormula: formatChartFormulaRange(layout.sheetName, layout.dataStartCol0, row, endCol, row)
  }
}
