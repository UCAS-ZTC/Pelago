// Formulas that are plainly off by what the table itself shows: a product that takes the row above, a sum that leaves out
// the last item or counts a part twice, a formula unlike both its neighbours, a cell that shows an error. An employee gave
// its owner a table whose amounts were all one row off; every cell had a value, and nobody saw it.
//
// Only what can hardly be meant is told. Whoever made the table decides.
import { cellName } from '../pelago-office-files/pelago-xlsx-cells'

export type SlipCell = {
  formula?: string
  /** It shows a number. */
  isNumber: boolean
  isError: boolean
  shown: string
}

export type SlipSheet = {
  name: string
  cells: ReadonlyMap<string, SlipCell>
  labelOf: (row: number) => string
}

export type FormulaSlip = {
  /** Where: "E4:E7". */
  cells: string
  /** What is off, for whoever can put it right. */
  words: string
  /** Excel itself shows that something is wrong. */
  isError?: true
}

type Ref = { row: number; column: number; rowFixed: boolean; columnFixed: boolean; elsewhere: boolean }
type Read = { place: string; row: number; column: number; text: string; refs: Ref[]; shape: string; hasRange: boolean }

const REF = /("(?:[^"]|"")*")|('(?:[^']|'')*'!|[\p{L}_][\p{L}\p{N}_.]*!)?(\$?)([A-Z]{1,3})(\$?)([1-9]\d{0,6})(?![\p{L}\p{N}_(!])/gu
const ONE_SUM = /^SUM\(([A-Z]{1,3}\d+):([A-Z]{1,3}\d+)\)$/
const ONLY_ADDS = /^[A-Z]{1,3}\d+(?:\+[A-Z]{1,3}\d+)+$/
/** "Total without the chairs" leaves something out on purpose. */
const LEAVES_OUT = new RegExp('不含|不包括|未含|未计|除|不計|excl|without|except', 'i')
const MAX_TOLD = 6

const keyOf = (row: number, column: number): string => `${row}:${column}`
const columnOf = (letters: string): number => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1

function read(place: string, text: string): Read {
  const [row = 0, column = 0] = place.split(':').map(Number)
  const refs: Ref[] = []
  const plain = text.replace(/\s+/g, '').toUpperCase()
  const shape = plain.replace(REF, (whole, quoted: string | undefined, sheet: string | undefined, columnMark: string, letters: string, rowMark: string, number: string) => {
    if (quoted !== undefined) {
      return whole
    }
    refs.push({ row: Number(number) - 1, column: columnOf(letters), rowFixed: rowMark === '$', columnFixed: columnMark === '$', elsewhere: sheet !== undefined })
    return `${sheet ?? ''}#`
  })
  return { place, row, column, text: plain, refs, shape, hasRange: /#:#/.test(shape) }
}

/** The same formula as Excel would fill it down or across. */
const filled = ({ row, column, refs, shape }: Read): string =>
  `${shape}|${refs.map((ref) => `${ref.rowFixed ? `=${ref.row}` : ref.row - row},${ref.columnFixed ? `=${ref.column}` : ref.column - column}`).join(';')}`

const nameOf = ({ row, column }: { row: number; column: number }): string => cellName(row, column)

/** "E4 = C3*D3" where E4 has its own C4 and D4: the row it takes, else null. */
function takesOtherRow({ row, refs, shape, hasRange }: Read, sheet: SlipSheet): number | null {
  const [first] = refs
  const isProduct = /#\*#/.test(shape) && !hasRange && new Set(refs.map(({ column }) => column)).size >= 2
  return first && isProduct && first.row !== row &&
    refs.every((ref) => ref.row === first.row && !ref.rowFixed && !ref.elsewhere && sheet.cells.get(keyOf(row, ref.column))?.isNumber === true)
    ? first.row
    : null
}

/** What a total adds up: one column without a gap. */
function addedCells({ text, refs }: Read): { column: number; top: number; bottom: number } | null {
  const rows = refs.map((ref) => ref.row).toSorted((a, b) => a - b)
  const [top, bottom] = [rows[0], rows.at(-1)]
  if (top === undefined || bottom === undefined || bottom <= top || refs.some((ref) => ref.column !== refs[0]!.column)) {
    return null
  }
  const isRun = ONLY_ADDS.test(text) && refs.length > 2 && rows.every((row, index) => row === top + index)
  return ONE_SUM.test(text) || isRun ? { column: refs[0]!.column, top, bottom } : null
}

function slipsOfTotals(formulas: readonly Read[], sheet: SlipSheet): FormulaSlip[] {
  const byPlace = new Map(formulas.map((one) => [one.place, one]))
  const totals = formulas.flatMap((one) => {
    const added = addedCells(one)
    return added ? [{ one, added }] : []
  })
  const isAdded = (row: number, column: number): boolean =>
    totals.some(({ added }) => added.column === column && row >= added.top && row <= added.bottom)
  /** As the cells of the sum are made: both typed in, or the same formula filled down. */
  const isOfOneKind = (place: string, other: string): boolean => {
    const [a, b] = [byPlace.get(place), byPlace.get(other)]
    return a && b ? a.shape === b.shape : !a && !b
  }
  return totals.flatMap(({ one, added }): FormulaSlip[] => {
    const told = `${nameOf(one)} =${one.text}`
    const twice = totals.find(
      ({ one: part, added: below }) =>
        part.column === added.column && part.row > added.top && part.row <= added.bottom &&
        below.column === added.column && below.top >= added.top && below.bottom < part.row && below.top <= below.bottom
    )
    if (twice) {
      return [{ cells: nameOf(one), words: `${told} counts some cells twice: ${nameOf(twice.one)} in it is their sum already` }]
    }
    if (LEAVES_OUT.test(sheet.labelOf(one.row))) {
      return []
    }
    const left = [added.top - 1, added.bottom + 1].filter((row) => {
      const inside = row < added.top ? added.top : added.bottom
      return (
        row >= 0 && !(row === one.row && added.column === one.column) && !isAdded(row, added.column) &&
        sheet.cells.get(keyOf(row, added.column))?.isNumber === true &&
        sheet.cells.get(keyOf(inside, added.column))?.isNumber === true &&
        isOfOneKind(keyOf(row, added.column), keyOf(inside, added.column)) &&
        !LEAVES_OUT.test(sheet.labelOf(row))
      )
    })
    return left.length > 0
      ? [{ cells: nameOf(one), words: `${told} leaves out ${left.map((row) => `${cellName(row, added.column)} (${sheet.cells.get(keyOf(row, added.column))!.shown})`).join(' and ')}` }]
      : []
  })
}

function slipsOfProducts(formulas: readonly Read[], sheet: SlipSheet): { slips: FormulaSlip[]; places: Set<string> } {
  const shifted = formulas.flatMap((one) => {
    const from = takesOtherRow(one, sheet)
    return from === null ? [] : [{ one, by: from - one.row }]
  })
  const groups: { one: Read; by: number }[][] = []
  for (const next of shifted.toSorted((a, b) => a.one.column - b.one.column || a.one.row - b.one.row)) {
    const last = groups.at(-1)?.at(-1)
    if (last && last.one.column === next.one.column && last.one.row + 1 === next.one.row && last.by === next.by) {
      groups.at(-1)!.push(next)
    } else {
      groups.push([next])
    }
  }
  return {
    places: new Set(shifted.map(({ one }) => one.place)),
    slips: groups.map((group) => {
      const [first, last] = [group[0]!.one, group.at(-1)!.one]
      const cells = group.length > 1 ? `${nameOf(first)}:${nameOf(last)}` : nameOf(first)
      const own = first.text.replace(/\d+(?=\*|$|[),])/g, String(first.row + 1))
      return {
        cells,
        words: `${cells} ${group.length > 1 ? 'multiply' : 'multiplies'} the numbers of another row: ${nameOf(first)} is =${first.text}, its own row would be =${own}`
      }
    })
  }
}

/** One that was filled down with its neighbours and points elsewhere; another way to work something out is left alone. */
function slipsBetweenNeighbours(formulas: readonly Read[], known: ReadonlySet<string>): FormulaSlip[] {
  const byPlace = new Map(formulas.map((one) => [one.place, one]))
  return formulas.flatMap((one) => {
    const above = byPlace.get(keyOf(one.row - 1, one.column))
    const below = byPlace.get(keyOf(one.row + 1, one.column))
    return above && below && !known.has(one.place) && !known.has(above.place) &&
      filled(above) === filled(below) && above.shape === one.shape && one.refs.length >= 2 && filled(one) !== filled(above)
      ? [{ cells: nameOf(one), words: `${nameOf(one)} =${one.text} takes other cells than the formulas above and below it (${nameOf(above)} =${above.text})` }]
      : []
  })
}

export function findFormulaSlips(sheets: readonly SlipSheet[]): FormulaSlip[] {
  const found = sheets.flatMap((sheet) => {
    const formulas = [...sheet.cells].flatMap(([place, { formula }]) => (formula ? [read(place, formula)] : []))
    const products = slipsOfProducts(formulas, sheet)
    const errors = [...sheet.cells].flatMap(([place, { isError, shown, formula }]): FormulaSlip[] => {
      const [row = 0, column = 0] = place.split(':').map(Number)
      const at = cellName(row, column)
      return isError ? [{ cells: at, words: `${at}${formula ? ` =${formula}` : ''} shows ${shown || 'an error'}`, isError: true }] : []
    })
    const slips = [...products.slips, ...slipsOfTotals(formulas, sheet), ...slipsBetweenNeighbours(formulas, products.places), ...errors]
    return sheets.length > 1 ? slips.map((slip) => ({ ...slip, cells: `${sheet.name}!${slip.cells}`, words: `${sheet.name}: ${slip.words}` })) : slips
  })
  return found.length > MAX_TOLD
    ? [...found.slice(0, MAX_TOLD), { cells: `+${found.length - MAX_TOLD}`, words: `and ${found.length - MAX_TOLD} more like these` }]
    : found
}
