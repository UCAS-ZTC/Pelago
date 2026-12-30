// Validates worksheet chart ranges/values and builds OOXML drawing + chart package parts.
import { cellName, columnIndex, columnLetters, type WorkbookSheet } from './pelago-xlsx-cells'
import {
  buildExcelChartXml,
  CHART_NS,
  DRAWING_NS,
  XDR_NS,
  type ChartCellPoint
} from './pelago-xlsx-chart-xml'
import type { FormulaCell } from './pelago-xlsx-formula-eval'
import type { ChartInput, ChartType } from './pelago-xlsx-options'
import { ExcelError } from './pelago-xlsx-values'
import {
  escapeOfficeXml,
  OFFICE_REL_NS,
  OFFICE_XML_HEADER,
  OfficeInputError,
  officeRelationships
} from './pelago-office-xml'

export const DRAWING_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.drawing+xml'
export const CHART_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml'

const CHART_SPAN_COLS = 9
const CHART_SPAN_ROWS = 16
const CHART_STACK_GAP_ROWS = 2
const PLACE_CELL_RE = /^([A-Za-z]{1,3})(\d{1,7})$/
const RANGE_REF_RE =
  /^(?:(?:'((?:[^']|'')+)'|([^'!]+))!)?\$?([A-Za-z]{1,3})\$?(\d{1,7})(?::\$?([A-Za-z]{1,3})\$?(\d{1,7}))?$/

export type XlsxChartReport = {
  type: ChartType
  title: string
  place: string
  categories: string
  series: { name: string; values: string }[]
}

export type BuiltSheetCharts = {
  drawingPath: string
  drawingXml: string
  drawingRelsPath: string
  drawingRelsXml: string
  sheetRelsPath: string
  sheetRelsXml: string
  charts: { path: string; xml: string }[]
  reports: XlsxChartReport[]
}

type ResolvedRange = {
  sheetIndex: number
  top: number
  bottom: number
  left: number
  right: number
  length: number
  formula: string
  raw: string
}

export function quoteExcelSheetName(name: string): string {
  return `'${name.replaceAll("'", "''")}'`
}

function parseVectorRange(
  raw: string,
  defaultSheetIndex: number,
  sheets: readonly WorkbookSheet[],
  contextLabel: string
): ResolvedRange {
  const m = RANGE_REF_RE.exec(raw.trim())
  if (!m) {
    throw new OfficeInputError(
      `${contextLabel}: "${raw}" is not a valid cell range. Use A1 notation such as "A3:A33".`
    )
  }
  let sheetIndex = defaultSheetIndex
  if (m[1] !== undefined || m[2] !== undefined) {
    const targetName = (m[1]?.replaceAll("''", "'") ?? m[2]!).trim()
    sheetIndex = sheets.findIndex((s) => s.name.toLowerCase() === targetName.toLowerCase())
    if (sheetIndex < 0) {
      throw new OfficeInputError(
        `${contextLabel}: sheet "${targetName}" does not exist in this workbook.`
      )
    }
  }
  const c1 = columnIndex(m[3]!)
  const r1 = Number.parseInt(m[4]!, 10) - 1
  const c2 = m[5] ? columnIndex(m[5]) : c1
  const r2 = m[6] ? Number.parseInt(m[6], 10) - 1 : r1
  const top = Math.min(r1, r2)
  const bottom = Math.max(r1, r2)
  const left = Math.min(c1, c2)
  const right = Math.max(c1, c2)
  if (top < 0 || left < 0 || bottom > 1_048_575 || right > 16_383) {
    throw new OfficeInputError(`${contextLabel}: "${raw}" lies outside an Excel worksheet.`)
  }
  if (top !== bottom && left !== right) {
    throw new OfficeInputError(
      `${contextLabel}: "${raw}" covers multiple rows and multiple columns. Pass a single column or single row such as "A3:A33".`
    )
  }
  const target = sheets[sheetIndex]!
  if (
    target.rows.length === 0 ||
    target.columnCount === 0 ||
    bottom >= target.rows.length ||
    right >= target.columnCount
  ) {
    const bounds =
      target.rows.length > 0 && target.columnCount > 0
        ? `rows 1-${target.rows.length}, columns A-${columnLetters(target.columnCount - 1)}`
        : 'no data cells'
    throw new OfficeInputError(
      `${contextLabel}: range "${raw}" does not exist on sheet "${target.name}" (sheet has ${bounds}).`
    )
  }
  const length = (bottom - top + 1) * (right - left + 1)
  const startRef = `$${columnLetters(left)}$${top + 1}`
  const endRef = `$${columnLetters(right)}$${bottom + 1}`
  const formula = `${quoteExcelSheetName(target.name)}!${startRef}:${endRef}`
  return { sheetIndex, top, bottom, left, right, length, formula, raw }
}

function readRangePoints(
  range: ResolvedRange,
  sheets: readonly WorkbookSheet[],
  formulas: ReadonlyMap<string, FormulaCell>
): ChartCellPoint[] {
  const sheet = sheets[range.sheetIndex]!
  const points: ChartCellPoint[] = []
  for (let r = range.top; r <= range.bottom; r += 1) {
    for (let c = range.left; c <= range.right; c += 1) {
      const cell = sheet.rows[r]?.[c]
      const format = sheet.formats.get(c)
      if (!cell || cell.kind === 'blank') {
        points.push({ kind: 'blank', format })
        continue
      }
      if (cell.kind === 'formula') {
        const val = formulas.get(`${range.sheetIndex}:${r}:${c}`)?.value
        if (val === undefined) {
          points.push({ kind: 'uncalculated', format })
        } else if (val instanceof ExcelError) {
          points.push({ kind: 'error', text: val.code, format })
        } else if (typeof val === 'number') {
          points.push({ kind: 'number', num: val, format })
        } else {
          points.push({ kind: 'text', text: String(val), format })
        }
        continue
      }
      if (cell.kind === 'number') {
        points.push({ kind: 'number', num: cell.value, format })
      } else if (cell.kind === 'boolean') {
        points.push({ kind: 'text', text: String(cell.value).toUpperCase(), format })
      } else {
        points.push({ kind: 'text', text: cell.value, format })
      }
    }
  }
  return points
}

function parseAnchorCell(place: string, contextLabel: string): { row: number; col: number } {
  const m = PLACE_CELL_RE.exec(place)
  if (!m) {
    throw new OfficeInputError(
      `${contextLabel}: invalid place "${place}". Use a cell address such as "M2".`
    )
  }
  const col = columnIndex(m[1]!)
  const row = Number.parseInt(m[2]!, 10) - 1
  if (col < 0 || col > 16_300 || row < 0 || row > 1_048_000) {
    throw new OfficeInputError(`${contextLabel}: place "${place}" is outside the worksheet bounds.`)
  }
  return { row, col }
}

/** Validates and compiles all charts on one worksheet into DrawingML XML parts and reports. */
export function buildSheetCharts(args: {
  sheetIndex: number
  sheetNumber?: number
  sheets: readonly WorkbookSheet[]
  formulas: ReadonlyMap<string, FormulaCell>
  drawingNumber: number
  firstChartNumber: number
}): BuiltSheetCharts | null {
  const { sheetIndex, sheets, formulas, drawingNumber, firstChartNumber } = args
  const sheet = sheets[sheetIndex]!
  if (sheet.charts.length === 0) {
    return null
  }
  const anchors: string[] = []
  const drawingRels: { id: string; type: string; target: string }[] = []
  const charts: { path: string; xml: string }[] = []
  const reports: XlsxChartReport[] = []
  let nextAutoRow = sheet.headerRowIndex >= 0 ? sheet.headerRowIndex : 0
  const defaultCol = sheet.columnCount + 1

  sheet.charts.forEach((chart: ChartInput, idx: number) => {
    const label = `Chart "${chart.title || `#${idx + 1}`}" on sheet "${sheet.name}"`
    const catRange = parseVectorRange(chart.categories, sheetIndex, sheets, `${label} categories`)
    const catPoints = readRangePoints(catRange, sheets, formulas)
    if (catPoints.every((p) => p.kind === 'blank')) {
      throw new OfficeInputError(`${label}: categories "${chart.categories}" is completely empty.`)
    }
    const resolvedSeries = chart.series.map((s) => {
      const valRange = parseVectorRange(
        s.values,
        sheetIndex,
        sheets,
        `${label} series "${s.name}" values`
      )
      if (valRange.length !== catRange.length) {
        throw new OfficeInputError(
          `${label}: series "${s.name}" values "${s.values}" has ${valRange.length} cell(s), but categories "${chart.categories}" has ${catRange.length} cell(s). Both ranges must have the same length.`
        )
      }
      const valPoints = readRangePoints(valRange, sheets, formulas)
      if (valPoints.every((p) => p.kind === 'blank')) {
        throw new OfficeInputError(
          `${label}: series "${s.name}" values "${s.values}" is completely empty.`
        )
      }
      if (!valPoints.some((p) => p.kind === 'number' || p.kind === 'uncalculated')) {
        throw new OfficeInputError(
          `${label}: series "${s.name}" values "${s.values}" contains only text (no numeric values). Point "values" to a numeric column.`
        )
      }
      return { name: s.name, formula: valRange.formula, raw: valRange.raw, points: valPoints }
    })

    let anchor: { row: number; col: number }
    if (chart.place) {
      anchor = parseAnchorCell(chart.place, label)
    } else {
      anchor = { row: nextAutoRow, col: defaultCol }
      nextAutoRow += CHART_SPAN_ROWS + CHART_STACK_GAP_ROWS
    }
    const chartNumber = firstChartNumber + idx
    const relId = `rId${idx + 1}`
    charts.push({
      path: `xl/charts/chart${chartNumber}.xml`,
      xml: buildExcelChartXml({
        type: chart.type,
        title: chart.title,
        catFormula: catRange.formula,
        catPoints,
        series: resolvedSeries
      })
    })
    drawingRels.push({
      id: relId,
      type: `${OFFICE_REL_NS}/chart`,
      target: `../charts/chart${chartNumber}.xml`
    })
    anchors.push(
      '<xdr:twoCellAnchor>' +
        `<xdr:from><xdr:col>${anchor.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${anchor.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
        `<xdr:to><xdr:col>${anchor.col + CHART_SPAN_COLS}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${anchor.row + CHART_SPAN_ROWS}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
        `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${idx + 2}" name="${escapeOfficeXml(chart.title || `Chart ${idx + 1}`)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
        '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>' +
        `<a:graphic><a:graphicData uri="${CHART_NS}"><c:chart xmlns:c="${CHART_NS}" xmlns:r="${OFFICE_REL_NS}" r:id="${relId}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`
    )
    reports.push({
      type: chart.type,
      title: chart.title,
      place: cellName(anchor.row, anchor.col),
      categories: catRange.raw,
      series: resolvedSeries.map((s) => ({ name: s.name, values: s.raw }))
    })
  })

  const sheetNum = args.sheetNumber ?? sheetIndex + 1
  return {
    drawingPath: `xl/drawings/drawing${drawingNumber}.xml`,
    drawingXml: `${OFFICE_XML_HEADER}<xdr:wsDr xmlns:xdr="${XDR_NS}" xmlns:a="${DRAWING_NS}">${anchors.join('')}</xdr:wsDr>`,
    drawingRelsPath: `xl/drawings/_rels/drawing${drawingNumber}.xml.rels`,
    drawingRelsXml: officeRelationships(drawingRels),
    sheetRelsPath: `xl/worksheets/_rels/sheet${sheetNum}.xml.rels`,
    sheetRelsXml: officeRelationships([
      {
        id: 'rId1',
        type: `${OFFICE_REL_NS}/drawing`,
        target: `../drawings/drawing${drawingNumber}.xml`
      }
    ]),
    charts,
    reports
  }
}
