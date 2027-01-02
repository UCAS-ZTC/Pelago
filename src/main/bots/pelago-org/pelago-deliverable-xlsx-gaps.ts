// Where a table holds typed-in numbers, and where a cell is empty or left open. Only what the cells themselves show: a
// gap between two filled cells of a column, a typed number between two formulas.
import type { ParsedWorksheet, ParsedWorksheetCell } from '../../pelago-grounding/pelago-xlsx-cell-reader'
import { columnLetters } from '../../pelago-office-files/pelago-xlsx-cells'
import { isOpenPlace } from '../pelago-claims/claims-open-places'

export type PelagoXlsxGaps = {
  /** Columns whose numbers are typed in: "D4:D8 (quantity)". */
  typedColumns?: string[]
  /** A typed number where the cells above and below are formulas, and typed totals. */
  typedAmongFormulas?: string[]
  emptyCells?: string[]
  openCells?: string[]
}

const MAX_SHOWN = 6
/** A column that only counts the rows. */
const ROW_NUMBERS = new RegExp('^(?:\u5e8f\u53f7|\u5e8f\u865f|\u7f16\u53f7|\u7de8\u865f|no\\.?|#)$', 'i')

/** The formula without the cells it names: the same for one that was filled down. */
const shapeOf = (cell: ParsedWorksheetCell | undefined): string | null =>
  cell?.kind === 'formula' ? (cell.formula ?? '').replace(/\$?[A-Z]{1,3}\$?\d+/g, '#') : null
const LEAST_FILLED_IN_ROW = 3

const isNumber = (cell: ParsedWorksheetCell | undefined): boolean => cell?.kind === 'number' && cell.mergedFrom === undefined
const isFilled = (cell: ParsedWorksheetCell | undefined): boolean => cell !== undefined && (cell.kind === 'formula' || cell.displayText.trim() !== '')

/** The cells of a sheet by column and row, without those a merge only covers. */
function columnsOf(sheet: ParsedWorksheet): Map<number, Map<number, ParsedWorksheetCell>> {
  const columns = new Map<number, Map<number, ParsedWorksheetCell>>()
  for (const [place, cell] of sheet.rawCells) {
    const [row, column] = place.split(':').map(Number)
    if (row !== undefined && column !== undefined && Number.isInteger(row) && Number.isInteger(column)) {
      const cells = columns.get(column) ?? new Map<number, ParsedWorksheetCell>()
      cells.set(row, cell)
      columns.set(column, cells)
    }
  }
  return columns
}

/** The nearest words above the first number of a column. */
function headingOf(cells: ReadonlyMap<number, ParsedWorksheetCell>, firstRow: number): string {
  for (let row = firstRow - 1; row >= 0 && row >= firstRow - 20; row -= 1) {
    const cell = cells.get(row)
    if (isFilled(cell) && cell!.kind !== 'number' && cell!.kind !== 'formula') {
      return cell!.displayText.replace(/\s+/g, ' ').trim().slice(0, 16)
    }
  }
  return ''
}

export function findXlsxGaps(sheets: readonly ParsedWorksheet[], isTotalLabel: (label: string) => boolean): PelagoXlsxGaps {
  const found: Required<PelagoXlsxGaps> = { typedColumns: [], typedAmongFormulas: [], emptyCells: [], openCells: [] }
  for (const sheet of sheets) {
    const prefix = sheets.length > 1 ? `${sheet.safeName}!` : ''
    const columns = columnsOf(sheet)
    const filledInRow = new Map<number, number>()
    for (const cells of columns.values()) {
      for (const [row, cell] of cells) {
        filledInRow.set(row, (filledInRow.get(row) ?? 0) + (isFilled(cell) ? 1 : 0))
      }
    }
    const covered = new Set(
      sheet.rows.flatMap(({ excelRowNum, cells }) => [...cells].flatMap(([column, cell]) => (cell.mergedFrom ? [`${excelRowNum - 1}:${column}`] : [])))
    )
    for (const [column, cells] of [...columns].toSorted(([a], [b]) => a - b)) {
      const at = (row: number): string => `${prefix}${columnLetters(column)}${row + 1}`
      const rows = [...cells.keys()].toSorted((a, b) => a - b)
      const typed = rows.filter((row) => isNumber(cells.get(row)))
      const formulas = rows.filter((row) => cells.get(row)!.kind === 'formula')
      const isTypedTotal = (row: number): boolean => formulas.length + typed.length > 2 && isTotalLabel(sheet.rowLabels.get(row) ?? '')
      found.typedAmongFormulas.push(
        ...typed
          .filter((row) => (shapeOf(cells.get(row - 1)) !== null && shapeOf(cells.get(row - 1)) === shapeOf(cells.get(row + 1))) || isTypedTotal(row))
          .map(at)
      )
      if (typed.length >= 2 && formulas.length <= 1) {
        const heading = headingOf(cells, typed[0]!)
        found.typedColumns.push(...(ROW_NUMBERS.test(heading) ? [] : [`${at(typed[0]!)}:${columnLetters(column)}${typed.at(-1)! + 1}${heading ? ` (${heading})` : ''}`]))
      }
      found.openCells.push(
        ...rows.filter((row) => isOpenPlace(cells.get(row)!.displayText)).map((row) => `${at(row)} ${cells.get(row)!.displayText.trim().slice(0, 12)}`)
      )
      for (let row = (rows[0] ?? 0) + 1; row < (rows.at(-1) ?? 0); row += 1) {
        if (
          !isFilled(cells.get(row)) && !covered.has(`${row}:${column}`) &&
          isFilled(cells.get(row - 1)) && isFilled(cells.get(row + 1)) &&
          cells.get(row - 1)!.kind === cells.get(row + 1)!.kind &&
          (filledInRow.get(row) ?? 0) >= LEAST_FILLED_IN_ROW
        ) {
          found.emptyCells.push(at(row))
        }
      }
    }
  }
  return Object.fromEntries(
    Object.entries(found).flatMap(([key, places]) => (places.length === 0 ? [] : [[key, shown(places)]]))
  )
}

const shown = (places: readonly string[]): string[] =>
  places.length > MAX_SHOWN ? [...places.slice(0, MAX_SHOWN), `and ${places.length - MAX_SHOWN} more`] : [...places]

/** Typed-in columns are told only where the order speaks of formulas: a price list is typed in everywhere. */
export function xlsxGapWords(gaps: PelagoXlsxGaps, asksForFormulas: boolean, scrub: (words: string) => string): string {
  const say = (what: string, places: readonly string[] | undefined): string =>
    places && places.length > 0 ? `; ${what}: ${scrub(places.join(', '))}` : ''
  return [
    asksForFormulas ? say('numbers typed in, no formulas', gaps.typedColumns) : '',
    say('typed number where a formula would be expected', gaps.typedAmongFormulas),
    say('empty between filled cells', gaps.emptyCells),
    say('left open', gaps.openCells)
  ].join('')
}
