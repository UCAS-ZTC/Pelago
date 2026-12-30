// Serializes one worksheet XML (xl/worksheets/sheetN.xml) and shared strings table (xl/sharedStrings.xml).
import { cellName, columnLetters, type CellInput, type WorkbookSheet } from './pelago-xlsx-cells'
import { dateFormatDisplayWidth } from './pelago-xlsx-dates'
import type { FormulaCell } from './pelago-xlsx-formula-eval'
import { SHEET_NS, type CellLook, type XlsxStyleTable } from './pelago-xlsx-styles'
import { ExcelError } from './pelago-xlsx-values'
import {
  escapeOfficeXml,
  OFFICE_REL_NS,
  OFFICE_XML_HEADER,
  textDisplayWidth
} from './pelago-office-xml'

const MIN_COLUMN_WIDTH = 8
const MAX_COLUMN_WIDTH = 60
/** Excel shows about eleven digits of an unformatted number. */
const LONGEST_PLAIN_NUMBER = 12
/** Wider than this, a sheet reads better on a page turned sideways. */
const PORTRAIT_WIDTH = 100
/** "Total" and the Chinese words for it, alone or before a colon or bracket. */
const TOTAL_LABEL_RE = /^(?:(?:grand |sub)?totals?|sum|[\u5408\u603b\u7e3d\u5c0f][\u8ba1\u8a08])(?=$|[\s:\uff1a(\uff08])/i
/** Excel reads `_x0041_` inside a text as a character code. */
const CHARACTER_CODE_RE = /_x[0-9A-Fa-f]{4}_/g
/** Excel only needs `xml:space="preserve"` on `<t>` when leading or trailing whitespace must be kept. */
const EDGE_SPACE_RE = /^\s|\s$/

export type SheetValue = number | string | boolean | ExcelError | undefined

export function shownSheetValue(value: SheetValue): string {
  return value instanceof ExcelError
    ? value.code
    : typeof value === 'boolean'
      ? String(value).toUpperCase()
      : String(value ?? '')
}

export class SharedStrings {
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
    const items = [...this.index.keys()].map((text) => {
      const spaceAttr = EDGE_SPACE_RE.test(text) ? ' xml:space="preserve"' : ''
      return `<si><t${spaceAttr}>${escapeOfficeXml(text.replace(CHARACTER_CODE_RE, '_x005F$&'))}</t></si>`
    })
    return `${OFFICE_XML_HEADER}<sst xmlns="${SHEET_NS}" count="${this.uses}" uniqueCount="${items.length}">${items.join('')}</sst>`
  }
}

function numberWidth(value: number, format: string | undefined, isDate: boolean): number {
  if (isDate && format) {
    return dateFormatDisplayWidth(format)
  }
  if (!format) {
    return Math.min(String(value).length, LONGEST_PLAIN_NUMBER)
  }
  const decimals = /\.(0+)/.exec(format)?.[1]?.length ?? 0
  const shown = Math.abs(format.includes('%') ? value * 100 : value).toFixed(decimals)
  const separators = format.includes(',') ? Math.floor((shown.split('.')[0]!.length - 1) / 3) : 0
  const literal = format.replace(/[#,0.]/g, '').replaceAll('"', '')
  return shown.length + separators + textDisplayWidth(literal) + (value < 0 ? 1 : 0)
}

function resolveTotalRowCount(sheet: WorkbookSheet): number {
  if (sheet.explicitTotalRows !== undefined) {
    return sheet.explicitTotalRows
  }
  const last = sheet.rows.length - 1
  const label = sheet.rows[last]?.find((cell) => cell.kind !== 'blank')
  return last > sheet.titleRowCount && label?.kind === 'text' && TOTAL_LABEL_RE.test(label.value.trim())
    ? 1
    : 0
}

export class SheetWriter {
  private readonly widths: number[]
  readonly totalRowCount: number
  readonly totalStartRow: number
  readonly filterRange: string | undefined

  constructor(
    private readonly sheet: WorkbookSheet,
    private readonly sheetIndex: number,
    private readonly formulas: ReadonlyMap<string, FormulaCell>,
    private readonly styles: Pick<XlsxStyleTable, 'indexOf'>,
    private readonly strings: Pick<SharedStrings, 'add'>
  ) {
    this.widths = Array.from({ length: sheet.columnCount }, () => 0)
    this.totalRowCount = resolveTotalRowCount(sheet)
    this.totalStartRow = this.totalRowCount > 0 ? sheet.rows.length - this.totalRowCount : -1
    if (sheet.filter && sheet.headerRowIndex >= 0 && sheet.columnCount > 0) {
      const filterEnd = Math.max(sheet.headerRowIndex, sheet.rows.length - 1 - this.totalRowCount)
      this.filterRange = `${cellName(sheet.headerRowIndex, 0)}:${cellName(filterEnd, sheet.columnCount - 1)}`
    }
  }

  toXml(isFirst: boolean, hasDrawing: boolean): string {
    const rows = this.sheet.rows.map((cells, row) => this.rowXml(cells, row)).join('')
    const last = cellName(
      Math.max(this.sheet.rows.length, 1) - 1,
      Math.max(this.sheet.columnCount, 1) - 1
    )
    const freezeRow = this.sheet.header ? this.sheet.headerRowIndex + 1 : 0
    const pane =
      freezeRow > 0
        ? `<pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${freezeRow + 1}" sqref="A${freezeRow + 1}"/>`
        : ''
    const chars = this.widths.map((width, col) => {
      const explicit = this.sheet.columnWidths.get(col)
      return explicit ?? Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width + 2))
    })
    const columns = chars
      .map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
      .join('')
    const isWide = chars.reduce((sum, width) => sum + width, 0) > PORTRAIT_WIDTH
    const autoFilterXml = this.filterRange ? `<autoFilter ref="${this.filterRange}"/>` : ''
    const merges: string[] = []
    if (this.sheet.titleRowCount > 0 && this.sheet.columnCount > 1) {
      const lastCol = columnLetters(this.sheet.columnCount - 1)
      for (let r = 0; r < this.sheet.titleRowCount; r += 1) {
        merges.push(`<mergeCell ref="A${r + 1}:${lastCol}${r + 1}"/>`)
      }
    }
    const mergeXml =
      merges.length > 0 ? `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>` : ''
    const drawingXml = hasDrawing ? '<drawing r:id="rId1"/>' : ''
    const rootNs = hasDrawing
      ? ` xmlns="${SHEET_NS}" xmlns:r="${OFFICE_REL_NS}"`
      : ` xmlns="${SHEET_NS}"`
    const fitToWidthAttr = this.sheet.enhanced ? ' fitToWidth="1"' : ''
    return (
      `${OFFICE_XML_HEADER}<worksheet${rootNs}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}"/>` +
      `<sheetViews><sheetView${isFirst ? ' tabSelected="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="16.5"/>${columns ? `<cols>${columns}</cols>` : ''}<sheetData>${rows}</sheetData>` +
      `${autoFilterXml}${mergeXml}` +
      // Printed on A4 with every column on the page, however many pages long.
      `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9"${fitToWidthAttr} fitToHeight="0" orientation="${isWide ? 'landscape' : 'portrait'}"/>${drawingXml}</worksheet>`
    )
  }

  private rowXml(cells: readonly CellInput[], row: number): string {
    const isTitle = row < this.sheet.titleRowCount
    const isHeader = row === this.sheet.headerRowIndex
    const isTotal = this.totalStartRow >= 0 && row >= this.totalStartRow
    const spanFullRow = this.sheet.enhanced && (isHeader || isTotal)
    const count = spanFullRow ? Math.max(cells.length, this.sheet.columnCount) : cells.length
    let body = ''
    for (let col = 0; col < count; col += 1) {
      const cell = cells[col] ?? { kind: 'blank' as const }
      if (cell.kind === 'blank' && spanFullRow) {
        const style = this.styles.indexOf({ header: isHeader, total: isTotal })
        body += `<c r="${cellName(row, col)}" s="${style}"/>`
      } else {
        body += this.cell(cell, row, col, isTitle, isHeader, isTotal)
      }
    }
    if (!body) {
      return ''
    }
    const heightAttr = isTitle
      ? ` ht="${row === 0 ? 28 : 20}" customHeight="1"`
      : this.sheet.enhanced && isHeader
        ? ' ht="22" customHeight="1"'
        : ''
    return `<row r="${row + 1}"${heightAttr}>${body}</row>`
  }

  private cell(
    cell: CellInput,
    row: number,
    column: number,
    isTitle: boolean,
    isHeader: boolean,
    isTotal: boolean
  ): string {
    if (cell.kind === 'blank') {
      return ''
    }
    if (isTitle && cell.kind === 'text') {
      if (this.sheet.columnCount <= 1) {
        this.widths[column] = Math.max(this.widths[column]!, textDisplayWidth(cell.value))
      }
      const style = this.styles.indexOf({ title: row === 0 ? 'main' : 'sub' })
      return `<c r="${cellName(row, column)}" s="${style}" t="s"><v>${this.strings.add(cell.value)}</v></c>`
    }
    const formula =
      cell.kind === 'formula' ? this.formulas.get(`${this.sheetIndex}:${row}:${column}`) : undefined
    const value: SheetValue = cell.kind === 'formula' ? formula?.value : cell.value
    const look: CellLook = { header: isHeader, total: isTotal }
    const format = isHeader ? undefined : this.sheet.formats.get(column)
    const isDateCol = !isHeader && this.sheet.dateColumns.has(column)
    const explicitWrap = !isHeader && this.sheet.wrapColumns.has(column)
    let width: number
    if (typeof value === 'number' || value === undefined) {
      look.numberFormat = format
      width =
        value === undefined
          ? LONGEST_PLAIN_NUMBER
          : numberWidth(value, format, isDateCol) + (this.sheet.enhanced && isTotal && format ? 1 : 0)
    } else {
      const lines = shownSheetValue(value).split('\n')
      width =
        Math.max(...lines.map(textDisplayWidth)) +
        (isHeader ? 1 + (this.sheet.filter ? 2 : 0) : 0)
      look.wrap = explicitWrap || lines.length > 1 || width + 2 > MAX_COLUMN_WIDTH
      look.literal = cell.kind === 'text' && cell.value.startsWith('=')
    }
    if (explicitWrap) {
      look.wrap = true
      look.valign = 'top'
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
      : `<v>${typeof value === 'boolean' ? Number(value) : escapeOfficeXml(shownSheetValue(value))}</v>`
  }
}
