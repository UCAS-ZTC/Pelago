// Writes an Excel workbook (.xlsx) from rows of values, without any other program.
import {
  collectWrittenFormulaRefWarnings,
  type XlsxFormulaRefWarning
} from './pelago-xlsx-ref-warnings'
export type { XlsxFormulaRefWarning }
import { columnLetters, readSheets, type WorkbookSheet } from './pelago-xlsx-cells'
import {
  buildSheetCharts,
  CHART_CONTENT_TYPE,
  DRAWING_CONTENT_TYPE,
  quoteExcelSheetName,
  type XlsxChartReport
} from './pelago-xlsx-charts'
export type { XlsxChartReport }
import { calculateWorkbook, type FormulaCell } from './pelago-xlsx-formula-eval'
import { SharedStrings, SheetWriter, shownSheetValue } from './pelago-xlsx-sheet-writer'
import { SHEET_NS, XlsxStyleTable } from './pelago-xlsx-styles'
import { ExcelError } from './pelago-xlsx-values'
import {
  buildOfficePackage,
  escapeOfficeXml,
  OFFICE_REL_NS,
  OFFICE_XML_HEADER,
  officeRelationships
} from './pelago-office-xml'

const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml'

export type XlsxFormulaReport = {
  sheet: string
  cell: string
  /** The first text of the row, which usually says what the number is. */
  label: string
  formula: string
  /** Undefined when Excel calculates it on opening. */
  value: string | undefined
  isError: boolean
}

export type XlsxSheetReport = {
  name: string
  rows: number
  columns: number
  /** 1-based inclusive row ranges for write-time layout feedback. */
  titleRows?: readonly [number, number]
  headerRow?: number
  dataRows?: readonly [number, number]
  totalRows?: readonly [number, number]
  filterRange?: string
  charts: XlsxChartReport[]
}

export type XlsxResult = {
  bytes: Buffer
  sheets: XlsxSheetReport[]
  formulas: XlsxFormulaReport[]
  textNumbers: { sheet: string; cell: string }[]
  formulaRefWarnings: XlsxFormulaRefWarning[]
}

function reportFormulas(
  sheets: readonly WorkbookSheet[],
  cells: Iterable<FormulaCell>
): XlsxFormulaReport[] {
  return [...cells].map((cell) => {
    const sheet = sheets[cell.sheet]!
    const label = sheet.rows[cell.row]!.find((entry) => entry.kind === 'text')
    return {
      sheet: sheet.name,
      cell: `${columnLetters(cell.column)}${cell.row + 1}`,
      label: label?.kind === 'text' ? label.value.trim().slice(0, 40) : '',
      formula: `=${cell.text}`,
      value: cell.value === undefined ? undefined : shownSheetValue(cell.value),
      isError: cell.value instanceof ExcelError
    }
  })
}

function buildSheetReport(
  sheet: WorkbookSheet,
  writer: SheetWriter,
  charts: XlsxChartReport[]
): XlsxSheetReport {
  const titleRows = sheet.titleRowCount > 0 ? ([1, sheet.titleRowCount] as const) : undefined
  const headerRow = sheet.headerRowIndex >= 0 ? sheet.headerRowIndex + 1 : undefined
  const firstData = sheet.titleRowCount + (sheet.header ? 1 : 0) + 1
  const lastData = sheet.rows.length - writer.totalRowCount
  const dataRows = firstData <= lastData ? ([firstData, lastData] as const) : undefined
  const totalRows =
    writer.totalRowCount > 0
      ? ([sheet.rows.length - writer.totalRowCount + 1, sheet.rows.length] as const)
      : undefined
  return {
    name: sheet.name,
    rows: sheet.rows.length,
    columns: sheet.columnCount,
    ...(titleRows ? { titleRows } : {}),
    ...(headerRow !== undefined ? { headerRow } : {}),
    ...(dataRows ? { dataRows } : {}),
    ...(totalRows ? { totalRows } : {}),
    ...(writer.filterRange ? { filterRange: writer.filterRange } : {}),
    charts
  }
}

function toAbsoluteRangeRef(range: string): string {
  return range.replace(/([A-Za-z]+)(\d+)/g, '$$$1$$$2')
}

export function buildXlsxFromSheets(rawSheets: unknown, options: { now?: Date } = {}): XlsxResult {
  const sheets = readSheets(rawSheets)
  const calculated = calculateWorkbook(sheets)
  const formulas = reportFormulas(sheets, calculated.cells.values())
  const formulaRefWarnings = collectWrittenFormulaRefWarnings(sheets, calculated.cells)
  const styles = new XlsxStyleTable()
  const strings = new SharedStrings()

  const extraContentTypes: (readonly [string, string])[] = []
  const extraParts: { path: string; data: string }[] = []
  const definedNames: string[] = []
  const sheetReports: XlsxSheetReport[] = []
  let nextDrawing = 1
  let nextChart = 1

  const sheetParts = sheets.map((sheet, index) => {
    const builtCharts = buildSheetCharts({
      sheetIndex: index,
      sheets,
      formulas: calculated.cells,
      drawingNumber: nextDrawing,
      firstChartNumber: nextChart
    })
    if (builtCharts) {
      nextDrawing += 1
      nextChart += builtCharts.charts.length
      extraContentTypes.push([`/${builtCharts.drawingPath}`, DRAWING_CONTENT_TYPE])
      extraParts.push(
        { path: builtCharts.sheetRelsPath, data: builtCharts.sheetRelsXml },
        { path: builtCharts.drawingPath, data: builtCharts.drawingXml },
        { path: builtCharts.drawingRelsPath, data: builtCharts.drawingRelsXml }
      )
      for (const chart of builtCharts.charts) {
        extraContentTypes.push([`/${chart.path}`, CHART_CONTENT_TYPE])
        extraParts.push({ path: chart.path, data: chart.xml })
      }
    }
    const writer = new SheetWriter(sheet, index, calculated.cells, styles, strings)
    const xml = writer.toXml(index === 0, builtCharts !== null)
    const quotedName = escapeOfficeXml(quoteExcelSheetName(sheet.name))
    if (writer.filterRange) {
      definedNames.push(
        `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">${quotedName}!${toAbsoluteRangeRef(writer.filterRange)}</definedName>`
      )
    }
    if (sheet.enhanced && sheet.headerRowIndex >= 0) {
      const hdr = sheet.headerRowIndex + 1
      definedNames.push(
        `<definedName name="_xlnm.Print_Titles" localSheetId="${index}">${quotedName}!$${hdr}:$${hdr}</definedName>`
      )
    }
    sheetReports.push(buildSheetReport(sheet, writer, builtCharts?.reports ?? []))
    return { path: `xl/worksheets/sheet${index + 1}.xml`, data: xml }
  })

  const needsExcel = formulas.some((formula) => formula.value === undefined)
  const definedNamesXml =
    definedNames.length > 0 ? `<definedNames>${definedNames.join('')}</definedNames>` : ''
  const workbookXml = [
    `${OFFICE_XML_HEADER}<workbook xmlns="${SHEET_NS}" xmlns:r="${OFFICE_REL_NS}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews><sheets>`,
    sheets
      .map(
        (sheet, index) =>
          `<sheet name="${escapeOfficeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`
      )
      .join(''),
    `</sheets>${definedNamesXml}<calcPr calcId="191029"${needsExcel ? ' fullCalcOnLoad="1"' : ''}/></workbook>`
  ].join('')

  const bytes = buildOfficePackage({
    mainPart: 'xl/workbook.xml',
    now: options.now,
    contentTypes: [
      ['/xl/workbook.xml', `${SHEET_TYPE}.sheet.main+xml`],
      ...sheetParts.map(({ path }) => [`/${path}`, `${SHEET_TYPE}.worksheet+xml`] as const),
      ['/xl/styles.xml', `${SHEET_TYPE}.styles+xml`],
      ['/xl/sharedStrings.xml', `${SHEET_TYPE}.sharedStrings+xml`],
      ...extraContentTypes
    ],
    parts: [
      { path: 'xl/workbook.xml', data: workbookXml },
      {
        path: 'xl/_rels/workbook.xml.rels',
        data: officeRelationships([
          ...sheets.map((_, index) => ({
            id: `rId${index + 1}`,
            type: `${OFFICE_REL_NS}/worksheet`,
            target: `worksheets/sheet${index + 1}.xml`
          })),
          { id: `rId${sheets.length + 1}`, type: `${OFFICE_REL_NS}/styles`, target: 'styles.xml' },
          {
            id: `rId${sheets.length + 2}`,
            type: `${OFFICE_REL_NS}/sharedStrings`,
            target: 'sharedStrings.xml'
          }
        ])
      },
      ...sheetParts,
      { path: 'xl/styles.xml', data: styles.toXml() },
      { path: 'xl/sharedStrings.xml', data: strings.toXml() },
      ...extraParts
    ]
  })
  return {
    bytes,
    sheets: sheetReports,
    formulas,
    textNumbers: calculated.textNumbers,
    formulaRefWarnings
  }
}
