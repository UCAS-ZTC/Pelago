// Writes an Excel workbook (.xlsx) from rows of values, without any other program.
import {
  cellName,
  columnLetters,
  readSheets,
  type CellInput,
  type SheetInput
} from './pelago-xlsx-cells'
import { calculateWorkbook, type FormulaCell } from './pelago-xlsx-formula-eval'
import { SHEET_NS, XlsxStyleTable, type CellLook } from './pelago-xlsx-styles'
import { ExcelError } from './pelago-xlsx-values'
import {
  buildOfficePackage,
  escapeOfficeXml,
  OFFICE_REL_NS,
  OFFICE_XML_HEADER,
  officeRelationships,
  textDisplayWidth
} from './pelago-office-xml'

const MIN_COLUMN_WIDTH = 8
const MAX_COLUMN_WIDTH = 60
/** Excel shows about eleven digits of an unformatted number. */
const LONGEST_PLAIN_NUMBER = 12
const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
/** Excel reads `_x0041_` inside a text as a character code. */
const CHARACTER_CODE_RE = /_x[0-9A-Fa-f]{4}_/g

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

export type XlsxResult = {
  bytes: Buffer
  sheets: { name: string; rows: number; columns: number }[]
  formulas: XlsxFormulaReport[]
  textNumbers: { sheet: string; cell: string }[]
}

class SharedStrings {
  private readonly index = new Map<string, number>()
  private uses = 0

  add(text: string): number {
    this.uses += 1
    const known = this.index.get(text)
    if (known !== undefined) {
      return known
    }
    this.index.set(text, this.index.size)
    return this.index.size - 1
  }

  toXml(): string {
    const items = [...this.index.keys()].map(
      (text) =>
        `<si><t xml:space="preserve">${escapeOfficeXml(text.replace(CHARACTER_CODE_RE, '_x005F$&'))}</t></si>`
    )
    return `${OFFICE_XML_HEADER}<sst xmlns="${SHEET_NS}" count="${this.uses}" uniqueCount="${items.length}">${items.join('')}</sst>`
  }
}

type SheetValue = number | string | boolean | ExcelError | undefined

function shownText(value: SheetValue): string {
  return value instanceof ExcelError
    ? value.code
    : typeof value === 'boolean'
      ? String(value).toUpperCase()
      : String(value ?? '')
}

function numberWidth(value: number, format: string | undefined): number {
  if (!format) {
    return Math.min(String(value).length, LONGEST_PLAIN_NUMBER)
  }
  const decimals = /\.(0+)/.exec(format)?.[1]?.length ?? 0
  const shown = Math.abs(format.includes('%') ? value * 100 : value).toFixed(decimals)
  const separators = format.includes(',') ? Math.floor((shown.split('.')[0]!.length - 1) / 3) : 0
  const literal = format.replace(/[#,0.]/g, '').replaceAll('"', '')
  return shown.length + separators + textDisplayWidth(literal) + (value < 0 ? 1 : 0)
}

class SheetWriter {
  private readonly widths: number[]

  constructor(
    private readonly sheet: SheetInput,
    private readonly sheetIndex: number,
    private readonly formulas: ReadonlyMap<string, FormulaCell>,
    private readonly styles: XlsxStyleTable,
    private readonly strings: SharedStrings
  ) {
    this.widths = Array.from({ length: sheet.columnCount }, () => 0)
  }

  toXml(isFirst: boolean): string {
    const rows = this.sheet.rows
      .map((cells, row) => {
        const body = cells.map((cell, column) => this.cell(cell, row, column)).join('')
        return body ? `<row r="${row + 1}">${body}</row>` : ''
      })
      .join('')
    const last = cellName(
      Math.max(this.sheet.rows.length, 1) - 1,
      Math.max(this.sheet.columnCount, 1) - 1
    )
    const pane = this.sheet.header
      ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>'
      : ''
    const columns = this.widths
      .map((width, index) => {
        const chars = Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width + 2))
        return `<col min="${index + 1}" max="${index + 1}" width="${chars}" customWidth="1"/>`
      })
      .join('')
    return (
      `${OFFICE_XML_HEADER}<worksheet xmlns="${SHEET_NS}"><dimension ref="A1:${last}"/>` +
      `<sheetViews><sheetView${isFirst ? ' tabSelected="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="16.5"/>${columns ? `<cols>${columns}</cols>` : ''}<sheetData>${rows}</sheetData></worksheet>`
    )
  }

  private cell(cell: CellInput, row: number, column: number): string {
    if (cell.kind === 'blank') {
      return ''
    }
    const formula =
      cell.kind === 'formula' ? this.formulas.get(`${this.sheetIndex}:${row}:${column}`) : undefined
    const value: SheetValue = cell.kind === 'formula' ? formula?.value : cell.value
    const isHeader = this.sheet.header && row === 0
    const look: CellLook = { header: isHeader }
    const format = isHeader ? undefined : this.sheet.formats.get(column)
    let width: number
    if (typeof value === 'number' || value === undefined) {
      look.numberFormat = format
      width = value === undefined ? LONGEST_PLAIN_NUMBER : numberWidth(value, format)
    } else {
      const lines = shownText(value).split('\n')
      width = Math.max(...lines.map(textDisplayWidth)) + (isHeader ? 1 : 0)
      look.wrap = lines.length > 1 || width + 2 > MAX_COLUMN_WIDTH
      look.literal = cell.kind === 'text' && cell.value.startsWith('=')
    }
    this.widths[column] = Math.max(this.widths[column]!, width)
    const style = this.styles.indexOf(look)
    const head = `<c r="${cellName(row, column)}"${style ? ` s="${style}"` : ''}`
    if (formula) {
      return `${head}${this.formulaType(formula.value)}><f>${escapeOfficeXml(formula.text)}</f>${this.storedValue(formula.value)}</c>`
    }
    return typeof value === 'string'
      ? `${head} t="s"><v>${this.strings.add(value.replace(/\r\n?/g, '\n'))}</v></c>`
      : `${head}${this.formulaType(value)}>${this.storedValue(value)}</c>`
  }

  private formulaType(value: SheetValue): string {
    return value instanceof ExcelError
      ? ' t="e"'
      : typeof value === 'string'
        ? ' t="str"'
        : typeof value === 'boolean'
          ? ' t="b"'
          : ''
  }

  private storedValue(value: SheetValue): string {
    return value === undefined
      ? ''
      : `<v>${typeof value === 'boolean' ? Number(value) : escapeOfficeXml(shownText(value))}</v>`
  }
}

function reportFormulas(
  sheets: readonly SheetInput[],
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
      value: cell.value === undefined ? undefined : shownText(cell.value),
      isError: cell.value instanceof ExcelError
    }
  })
}

export function buildXlsxFromSheets(rawSheets: unknown, options: { now?: Date } = {}): XlsxResult {
  const sheets = readSheets(rawSheets)
  const calculated = calculateWorkbook(sheets)
  const formulas = reportFormulas(sheets, calculated.cells.values())
  const styles = new XlsxStyleTable()
  const strings = new SharedStrings()
  const sheetParts = sheets.map((sheet, index) => ({
    path: `xl/worksheets/sheet${index + 1}.xml`,
    data: new SheetWriter(sheet, index, calculated.cells, styles, strings).toXml(index === 0)
  }))
  const needsExcel = formulas.some((formula) => formula.value === undefined)
  const workbookXml = [
    `${OFFICE_XML_HEADER}<workbook xmlns="${SHEET_NS}" xmlns:r="${OFFICE_REL_NS}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews><sheets>`,
    sheets
      .map(
        (sheet, index) =>
          `<sheet name="${escapeOfficeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`
      )
      .join(''),
    `</sheets><calcPr calcId="191029"${needsExcel ? ' fullCalcOnLoad="1"' : ''}/></workbook>`
  ].join('')
  const bytes = buildOfficePackage({
    mainPart: 'xl/workbook.xml',
    now: options.now,
    contentTypes: [
      ['/xl/workbook.xml', `${SHEET_TYPE}.sheet.main+xml`],
      ...sheetParts.map(({ path }) => [`/${path}`, `${SHEET_TYPE}.worksheet+xml`] as const),
      ['/xl/styles.xml', `${SHEET_TYPE}.styles+xml`],
      ['/xl/sharedStrings.xml', `${SHEET_TYPE}.sharedStrings+xml`]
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
      { path: 'xl/sharedStrings.xml', data: strings.toXml() }
    ]
  })
  return {
    bytes,
    sheets: sheets.map(({ name, rows, columnCount }) => ({
      name,
      rows: rows.length,
      columns: columnCount
    })),
    formulas,
    textNumbers: calculated.textNumbers
  }
}
