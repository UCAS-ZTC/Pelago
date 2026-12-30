// Row structural edits: insert_rows, append_rows, delete_rows.
import { OfficeInputError } from './pelago-office-xml'
import { cellName, columnIndex } from './pelago-xlsx-cells'
import { parseA1Bounds } from './pelago-xlsx-edit-cols'
import { writeEditedCellValue } from './pelago-xlsx-edit-ops'
import { assertNotBlockedByPivot } from './pelago-xlsx-edit-pivot-table'
import type { EditableRow, EditableSheet } from './pelago-xlsx-edit-sheet'
import {
  broadcastRefShift,
  resolveTargetSheet,
  type EditWorkbookState
} from './pelago-xlsx-edit-state'

function insertRowsAt(args: {
  state: EditWorkbookState
  sheet: EditableSheet
  atRow1: number
  count: number
  values?: readonly unknown[][]
  copyStyleFromRow: number
  expandEndRow?: number
  stepLabel: string
  summaryPrefix: string
}): void {
  const { state, sheet, atRow1, count, values, copyStyleFromRow, expandEndRow, stepLabel } = args
  if (atRow1 + count - 1 > 1_048_576 || sheet.maxRowNum() + count > 1_048_576) {
    throw new OfficeInputError(`${stepLabel}: inserting ${count} row(s) would exceed Excel's 1048576-row limit.`)
  }
  assertNotBlockedByPivot(state.pivotGuards, sheet.name, 'structural')

  const templateRow = copyStyleFromRow >= 1 ? sheet.rows.get(copyStyleFromRow) : undefined
  const templateStyles = new Map<number, number>()
  const templateRowAttrs = templateRow?.extraAttrs ?? ''
  if (templateRow) {
    for (const [col, cell] of templateRow.cells) {
      if (cell.styleIdx !== undefined) { templateStyles.set(col, cell.styleIdx) }
    }
  }

  const shiftedRows = new Map<number, EditableRow>()
  for (const [r, row] of sheet.rows) {
    if (r >= atRow1) {
      row.rowNum = r + count
      shiftedRows.set(row.rowNum, row)
    } else {
      shiftedRows.set(r, row)
    }
  }
  sheet.rows.clear()
  for (const [r, row] of shiftedRows) { sheet.rows.set(r, row) }
  sheet.dirty = true

  broadcastRefShift(
    state,
    { kind: 'insert_rows', sheet: sheet.name, at: atRow1, count, ...(expandEndRow !== undefined ? { expandEndRow } : {}) },
    sheet.path
  )

  for (let i = 0; i < count; i += 1) {
    const targetRow1 = atRow1 + i
    const row: EditableRow = { rowNum: targetRow1, extraAttrs: templateRowAttrs, cells: new Map() }
    for (const [col, sIdx] of templateStyles) {
      row.cells.set(col, { col, styleIdx: sIdx, extraAttrs: '', kind: 'blank', value: undefined })
    }
    sheet.rows.set(targetRow1, row)
    const rowVals = values?.[i]
    if (rowVals) {
      for (let c = 0; c < rowVals.length; c += 1) {
        writeEditedCellValue({
          state,
          sheet,
          row1: targetRow1,
          col0: c,
          value: rowVals[c],
          stepLabel,
          inheritedStyle: templateStyles.get(c),
          skipMergeFollowerIfBlank: true
        })
      }
    }
  }
  const endRow1 = atRow1 + count - 1
  const rangeLabel = count === 1 ? `row ${atRow1}` : `rows ${atRow1}-${endRow1}`
  state.changeSummaries.push(`${args.summaryPrefix} ${rangeLabel} on "${sheet.name}"`)
}

export function applyInsertRowsChange(
  state: EditWorkbookState,
  change: Record<string, unknown>,
  stepLabel: string
): void {
  const sheet = resolveTargetSheet(state, change.sheet, stepLabel)
  const atRow1 = change.insert_rows
  if (typeof atRow1 !== 'number' || !Number.isInteger(atRow1) || atRow1 < 1 || atRow1 > 1_048_576) {
    throw new OfficeInputError(`${stepLabel}: "insert_rows" must be a 1-based row number >= 1.`)
  }
  let values: unknown[][] | undefined
  if (change.values !== undefined && change.values !== null) {
    if (!Array.isArray(change.values) || !change.values.every(Array.isArray)) {
      throw new OfficeInputError(`${stepLabel}: "values" must be a list of rows, e.g. [["A", 1]].`)
    }
    values = change.values as unknown[][]
  }
  let count: number
  if (change.count !== undefined && change.count !== null) {
    if (typeof change.count !== 'number' || !Number.isInteger(change.count) || change.count < 1 || change.count > 10_000) {
      throw new OfficeInputError(`${stepLabel}: "count" must be an integer between 1 and 10000.`)
    }
    count = change.count
    if (values && values.length > count) {
      throw new OfficeInputError(`${stepLabel}: "values" has ${values.length} rows, more than count=${count}.`)
    }
  } else {
    count = values ? Math.max(1, values.length) : 1
  }
  // Right under the header the new row looks like the data below it, not like the header.
  const isUnderHeader = atRow1 - 1 === sheet.detectHeaderRow() && sheet.rows.has(atRow1)
  const copyStyleFromRow = isUnderHeader ? atRow1 : atRow1 > 1 ? atRow1 - 1 : sheet.rows.has(1) ? 1 : 0
  insertRowsAt({
    state, sheet, atRow1, count, values, copyStyleFromRow, stepLabel, summaryPrefix: 'Inserted'
  })
  const left = formulasThatLeaveOut(sheet, atRow1, count)
  if (left.length > 0) {
    state.changeSummaries.push(
      `Note: as in Excel, ${left.join(', ')} start below the new ${count === 1 ? 'row' : 'rows'} and do not count ${count === 1 ? 'it' : 'them'}. Write those formulas again if they should.`
    )
  }
}

const OWN_RANGE_RE = /(?<![\w!'"$])\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$?(\d+)(?![\w(])/g

/** Totals over the rows right below new ones that hold amounts: they looked complete before and are not any more. */
function formulasThatLeaveOut(sheet: EditableSheet, atRow1: number, count: number): string[] {
  const filled = new Set<number>()
  for (let r = atRow1; r < atRow1 + count; r += 1) {
    for (const [col, cell] of sheet.rows.get(r)?.cells ?? []) {
      if (cell.kind === 'number' || cell.kind === 'formula') { filled.add(col) }
    }
  }
  const found: string[] = []
  for (const row of sheet.rows.values()) {
    for (const [col, cell] of row.cells) {
      const formula = cell.kind === 'formula' ? (cell.formula ?? '') : ''
      const leavesOut = [...formula.matchAll(OWN_RANGE_RE)].some(
        ([, from, top, to, bottom]) =>
          Number(top) === atRow1 + count &&
          Number(bottom) > Number(top) &&
          [...filled].some((c) => c >= columnIndex(from!) && c <= columnIndex(to!))
      )
      if (leavesOut) { found.push(`${cellName(row.rowNum - 1, col)} (=${formula})`) }
    }
  }
  return found.slice(0, 8)
}

export function applyAppendRowsChange(
  state: EditWorkbookState,
  change: Record<string, unknown>,
  stepLabel: string
): void {
  const sheet = resolveTargetSheet(state, change.sheet, stepLabel)
  if (!Array.isArray(change.append_rows) || change.append_rows.length === 0 || !change.append_rows.every(Array.isArray)) {
    throw new OfficeInputError(`${stepLabel}: "append_rows" must be a non-empty list of rows, e.g. [["2026-12-30", 500]].`)
  }
  const target = sheet.detectAppendTarget()
  if (target.kind === 'ambiguous') {
    throw new OfficeInputError(`${stepLabel}: ${target.reason}`)
  }
  insertRowsAt({
    state,
    sheet,
    atRow1: target.insertAt,
    count: change.append_rows.length,
    values: change.append_rows as unknown[][],
    copyStyleFromRow: target.copyStyleFromRow,
    ...(target.expandEndRow > 0 ? { expandEndRow: target.expandEndRow } : {}),
    stepLabel,
    summaryPrefix: target.beforeTotalRow ? 'Appended (before total row)' : 'Appended'
  })
}

export function applyDeleteRowsChange(
  state: EditWorkbookState,
  change: Record<string, unknown>,
  stepLabel: string
): void {
  const sheet = resolveTargetSheet(state, change.sheet, stepLabel)
  assertNotBlockedByPivot(state.pivotGuards, sheet.name, 'structural')
  if (!Array.isArray(change.delete_rows) || change.delete_rows.length === 0) {
    throw new OfficeInputError(`${stepLabel}: "delete_rows" must be a non-empty list of 1-based row numbers, e.g. [5, 6].`)
  }
  const unique = new Set<number>()
  for (const r of change.delete_rows) {
    if (typeof r !== 'number' || !Number.isInteger(r) || r < 1 || r > 1_048_576) {
      throw new OfficeInputError(`${stepLabel}: every row in "delete_rows" must be a whole number >= 1.`)
    }
    unique.add(r)
  }
  const sorted = [...unique].sort((a, b) => a - b)
  const maxExisting = sheet.maxRowNum()
  const maxDeleted = sorted.at(-1)!
  if (maxExisting === 0 || maxDeleted > maxExisting) {
    throw new OfficeInputError(
      `${stepLabel}: row ${maxDeleted} does not exist on sheet "${sheet.name}" (sheet has rows 1-${maxExisting}).`
    )
  }

  for (const ref of sheet.merges) {
    const b = parseA1Bounds(ref)
    if (!b || !unique.has(b.top) || b.bottom <= b.top) { continue }
    for (let r = b.top + 1; r <= b.bottom; r += 1) {
      if (!unique.has(r)) {
        const anchor = sheet.getCell(b.top, b.left)
        if (anchor && anchor.kind !== 'blank') {
          sheet.ensureRow(r).cells.set(b.left, { ...anchor })
        }
        break
      }
    }
  }

  const nextRows = new Map<number, EditableRow>()
  for (const [r, row] of sheet.rows) {
    if (unique.has(r)) { continue }
    let before = 0
    for (const d of sorted) { if (d < r) { before += 1 } }
    row.rowNum = r - before
    nextRows.set(row.rowNum, row)
  }
  sheet.rows.clear()
  for (const [r, row] of nextRows) { sheet.rows.set(r, row) }
  sheet.dirty = true

  broadcastRefShift(state, { kind: 'delete_rows', sheet: sheet.name, rows: sorted }, sheet.path)
  state.changeSummaries.push(`Deleted row${sorted.length === 1 ? '' : 's'} ${sorted.join(', ')} on "${sheet.name}"`)
}
