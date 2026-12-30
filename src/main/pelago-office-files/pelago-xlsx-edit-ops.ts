// Cell and range value edit operations on an EditWorkbookState.
import { OfficeInputError } from './pelago-office-xml'
import { cellName, columnIndex } from './pelago-xlsx-cells'
import { parseDateTextToExcelSerial } from './pelago-xlsx-dates'
import { parseA1Bounds } from './pelago-xlsx-edit-cols'
import { assertNotBlockedByPivot, syncTableHeaderNameXml } from './pelago-xlsx-edit-pivot-table'
import type { EditableCell, EditableSheet } from './pelago-xlsx-edit-sheet'
import {
  formatCellBrief,
  resolveTargetSheet,
  type EditWorkbookState
} from './pelago-xlsx-edit-state'
import { parseFormula } from './pelago-xlsx-formula-parser'

const MAX_CELL_CHARS = 32_767
const MAX_RANGE_CELLS = 50_000
const LONGEST_WHOLE_NUMBER = 1e15
const SINGLE_CELL_RE = /^([A-Za-z]{1,3})([1-9]\d{0,6})$/
const RANGE_CELL_RE = /^([A-Za-z]{1,3})([1-9]\d{0,6})(?::([A-Za-z]{1,3})([1-9]\d{0,6}))?$/

export function parseCellAddr(raw: unknown, stepLabel: string): { row1: number; col0: number } {
  const text = typeof raw === 'string' ? raw.trim().toUpperCase() : ''
  const m = SINGLE_CELL_RE.exec(text)
  if (!m) {
    throw new OfficeInputError(`${stepLabel}: "${String(raw ?? '')}" is not a valid cell address (expected e.g. "C5").`)
  }
  const col0 = columnIndex(m[1]!)
  const row1 = Number.parseInt(m[2]!, 10)
  if (col0 < 0 || col0 > 16_383 || row1 < 1 || row1 > 1_048_576) {
    throw new OfficeInputError(`${stepLabel}: cell "${text}" is outside Excel sheet bounds.`)
  }
  return { row1, col0 }
}

function findEnclosingMergeAnchor(
  sheet: EditableSheet,
  row1: number,
  col0: number
): { ref: string; anchor: string } | null {
  for (const ref of sheet.merges) {
    const b = parseA1Bounds(ref)
    if (!b) { continue }
    if (row1 >= b.top && row1 <= b.bottom && col0 >= b.left && col0 <= b.right) {
      if (row1 !== b.top || col0 !== b.left) {
        return { ref, anchor: cellName(b.top - 1, b.left) }
      }
    }
  }
  return null
}

/** Writes one user-supplied value/formula into `(row1, col0)` preserving cell style and date-column semantics. */
export function writeEditedCellValue(args: {
  state: EditWorkbookState
  sheet: EditableSheet
  row1: number
  col0: number
  value: unknown
  stepLabel: string
  inheritedStyle?: number
  skipMergeFollowerIfBlank?: boolean
}): { before: string; after: string } {
  const { state, sheet, row1, col0, value, stepLabel } = args
  const addr = cellName(row1 - 1, col0)
  const isBlankInput = value === null || value === undefined || value === ''
  const mergeHit = findEnclosingMergeAnchor(sheet, row1, col0)
  if (mergeHit) {
    if (isBlankInput && args.skipMergeFollowerIfBlank) {
      return { before: '(merged)', after: '(merged)' }
    }
    throw new OfficeInputError(
      `${stepLabel}: cell ${addr} is inside merged range ${mergeHit.ref}; edit its top-left cell ${mergeHit.anchor} instead.`
    )
  }

  const row = sheet.ensureRow(row1)
  const existing = row.cells.get(col0)
  const before = formatCellBrief(existing)
  let styleIdx = existing?.styleIdx ?? args.inheritedStyle
  const extraAttrs = existing?.extraAttrs ?? ''

  const cell: EditableCell = {
    col: col0,
    ...(styleIdx !== undefined ? { styleIdx } : {}),
    extraAttrs,
    kind: 'blank',
    value: undefined
  }

  if (isBlankInput) {
    cell.kind = 'blank'
    cell.value = undefined
  } else if (typeof value === 'boolean') {
    cell.kind = 'boolean'
    cell.value = value
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new OfficeInputError(`${stepLabel}: cell ${addr} is not a finite number.`)
    }
    if (Number.isInteger(value) && Math.abs(value) >= LONGEST_WHOLE_NUMBER) {
      throw new OfficeInputError(
        `${stepLabel}: cell ${addr} (${value}) has more digits than Excel keeps. Send a long ID or card number as text in quotes.`
      )
    }
    cell.kind = 'number'
    cell.value = value
  } else if (typeof value === 'string') {
    if (value.length > MAX_CELL_CHARS) {
      throw new OfficeInputError(
        `${stepLabel}: cell ${addr} has ${value.length} characters; Excel allows ${MAX_CELL_CHARS}.`
      )
    }
    if (value.startsWith("'=")) {
      cell.kind = 'text'
      cell.value = value.slice(1)
      cell.styleIdx = state.styles.cloneWithQuotePrefix(styleIdx)
    } else if (value.startsWith('=') && value.trim().length > 1) {
      const sheetIdx = state.sheets.indexOf(sheet)
      const parsed = parseFormula(value, {
        sheet: sheetIdx,
        sheetNames: state.sheets.map((s) => s.name),
        cell: addr
      })
      cell.kind = 'formula'
      cell.formula = parsed.text
      cell.value = undefined
      cell.userFormula = true
      cell.cacheStale = true
    } else {
      const dateStyle =
        styleIdx !== undefined && state.styles.isDateStyle(styleIdx)
          ? styleIdx
          : row1 > sheet.detectHeaderRow()
            ? sheet.detectDateColumnStyle(col0, state.styles)
            : null
      const serial = dateStyle !== null ? parseDateTextToExcelSerial(value, state.date1904) : null
      if (serial !== null) {
        cell.kind = 'number'
        cell.value = serial
        if (cell.styleIdx === undefined && dateStyle !== null) {
          cell.styleIdx = dateStyle
        }
      } else {
        cell.kind = 'text'
        cell.value = value
      }
    }
  } else {
    throw new OfficeInputError(
      `${stepLabel}: cell ${addr} must be text, a number, true, false, or null.`
    )
  }

  row.cells.set(col0, cell)
  sheet.dirty = true
  // Keep Excel Table header names synchronized with worksheet header cell text.
  if (cell.kind === 'text' && typeof cell.value === 'string') {
    for (const tbl of state.tablesBySheetPath.get(sheet.path) ?? []) {
      const synced = syncTableHeaderNameXml(tbl.xml, row1, col0, cell.value)
      if (synced.changed) { tbl.xml = synced.xml; tbl.dirty = true }
    }
  }
  return { before, after: formatCellBrief(cell) }
}

export function applySingleCellChange(
  state: EditWorkbookState,
  change: Record<string, unknown>,
  stepLabel: string
): void {
  const sheet = resolveTargetSheet(state, change.sheet, stepLabel)
  if (!Object.hasOwn(change, 'value')) {
    throw new OfficeInputError(`${stepLabel}: missing "value" for cell edit.`)
  }
  const { row1, col0 } = parseCellAddr(change.cell, stepLabel)
  assertNotBlockedByPivot(state.pivotGuards, sheet.name, 'cells', {
    top: row1, bottom: row1, left: col0, right: col0
  })
  const { before, after } = writeEditedCellValue({
    state, sheet, row1, col0, value: change.value, stepLabel
  })
  const addr = cellName(row1 - 1, col0)
  const prefix = state.sheets.length > 1 ? `${sheet.name}!` : ''
  state.changeSummaries.push(`${prefix}${addr}: ${before} -> ${after}`)
}

export function applyRangeChange(
  state: EditWorkbookState,
  change: Record<string, unknown>,
  stepLabel: string
): void {
  const sheet = resolveTargetSheet(state, change.sheet, stepLabel)
  const rawRange = typeof change.range === 'string' ? change.range.trim().toUpperCase() : ''
  const m = RANGE_CELL_RE.exec(rawRange)
  if (!m) {
    throw new OfficeInputError(`${stepLabel}: "${String(change.range ?? '')}" is not a valid cell or range (e.g. "A5" or "A5:C6").`)
  }
  if (!Array.isArray(change.values) || change.values.length === 0) {
    throw new OfficeInputError(`${stepLabel}: "values" must be a non-empty 2D list of rows, e.g. [[1, 2], [3, 4]].`)
  }
  const startCol = columnIndex(m[1]!)
  const startRow = Number.parseInt(m[2]!, 10)
  const endCol = m[3] ? columnIndex(m[3]) : null
  const endRow = m[4] ? Number.parseInt(m[4], 10) : null
  if (
    startCol < 0 ||
    startCol > 16_383 ||
    startRow < 1 ||
    startRow > 1_048_576 ||
    (endCol !== null && (endCol < 0 || endCol > 16_383)) ||
    (endRow !== null && (endRow < 1 || endRow > 1_048_576))
  ) {
    throw new OfficeInputError(`${stepLabel}: range "${rawRange}" is outside Excel sheet bounds.`)
  }
  let maxRowWidth = 0
  let totalCells = 0
  for (let r = 0; r < change.values.length; r += 1) {
    const rowArr = change.values[r]
    if (!Array.isArray(rowArr)) {
      throw new OfficeInputError(`${stepLabel}: values[${r}] must be a list of cells.`)
    }
    if (rowArr.length > maxRowWidth) { maxRowWidth = rowArr.length }
    totalCells += rowArr.length
    if (totalCells > MAX_RANGE_CELLS) {
      throw new OfficeInputError(`${stepLabel}: range edit exceeds limit of ${MAX_RANGE_CELLS} cells.`)
    }
  }
  if (endRow !== null && endCol !== null) {
    const maxR = Math.max(startRow, endRow)
    const maxC = Math.max(startCol, endCol)
    const minR = Math.min(startRow, endRow)
    const minC = Math.min(startCol, endCol)
    if (change.values.length > maxR - minR + 1 || maxRowWidth > maxC - minC + 1) {
      throw new OfficeInputError(
        `${stepLabel}: values (${change.values.length}x${maxRowWidth}) exceed the specified range "${rawRange}".`
      )
    }
  }
  const topRow = endRow !== null ? Math.min(startRow, endRow) : startRow
  const leftCol = endCol !== null ? Math.min(startCol, endCol) : startCol
  if (topRow + change.values.length - 1 > 1_048_576 || leftCol + Math.max(0, maxRowWidth - 1) > 16_383) {
    throw new OfficeInputError(`${stepLabel}: range values exceed Excel sheet bounds.`)
  }
  assertNotBlockedByPivot(state.pivotGuards, sheet.name, 'cells', {
    top: topRow,
    bottom: topRow + change.values.length - 1,
    left: leftCol,
    right: leftCol + Math.max(0, maxRowWidth - 1)
  })
  const samples: string[] = []
  let writtenCount = 0
  for (let r = 0; r < change.values.length; r += 1) {
    const rowArr = change.values[r] as unknown[]
    for (let c = 0; c < rowArr.length; c += 1) {
      const r1 = topRow + r
      const c0 = leftCol + c
      const diff = writeEditedCellValue({
        state, sheet, row1: r1, col0: c0, value: rowArr[c], stepLabel, skipMergeFollowerIfBlank: true
      })
      writtenCount += 1
      if (samples.length < 6) {
        samples.push(`${cellName(r1 - 1, c0)}: ${diff.before} -> ${diff.after}`)
      }
    }
  }
  const endRef = cellName(topRow + change.values.length - 2, leftCol + Math.max(0, maxRowWidth - 1))
  const startRef = cellName(topRow - 1, leftCol)
  const prefix = state.sheets.length > 1 ? `${sheet.name}!` : ''
  const extra = writtenCount > samples.length ? ` (+${writtenCount - samples.length} more)` : ''
  state.changeSummaries.push(`Updated ${prefix}${startRef}:${endRef} (${writtenCount} cells): ${samples.join('; ')}${extra}`)
}
