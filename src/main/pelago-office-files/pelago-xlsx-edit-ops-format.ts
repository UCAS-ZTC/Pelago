// Number format, column width, and merged-title edits on an EditWorkbookState.
import { OfficeInputError } from './pelago-office-xml'
import { columnLetters } from './pelago-xlsx-cells'
import { parseDateTextToExcelSerial, parseNumberOrDateFormat } from './pelago-xlsx-dates'
import { parseA1Bounds, setColWidthInList } from './pelago-xlsx-edit-cols'
import { writeEditedCellValue } from './pelago-xlsx-edit-ops'
import type { EditableCell } from './pelago-xlsx-edit-sheet'
import {
  formatCellBrief,
  isRecord,
  resolveSheetColumnIndex,
  resolveTargetSheet,
  type EditWorkbookState
} from './pelago-xlsx-edit-state'
import { MAX_EXPLICIT_WIDTH, MIN_EXPLICIT_WIDTH } from './pelago-xlsx-options'

export function applyNumberFormatChange(
  state: EditWorkbookState,
  change: Record<string, unknown>,
  stepLabel: string
): void {
  const sheet = resolveTargetSheet(state, change.sheet, stepLabel)
  const spec = change.number_format
  if (!isRecord(spec)) {
    throw new OfficeInputError(`${stepLabel}: "number_format" must be an object like {"column":"B","format":"#,##0.00"} or {"range":"B2:B10","format":"0.0%"}.`)
  }
  const parsed = parseNumberOrDateFormat(spec.format)
  if (!parsed) {
    throw new OfficeInputError(
      `${stepLabel}: number format "${String(spec.format ?? '')}" is not supported. Use e.g. 0, 0.00, #,##0, #,##0.00, 0%, 0.0%, \u00a5#,##0.00, yyyy-mm-dd, yyyy\u5e74m\u6708d\u65e5, m/d.`
    )
  }
  const isDate = parsed.kind === 'date'
  const applyToCell = (row1: number, col0: number, createIfEmpty: boolean): void => {
    const existing = sheet.getCell(row1, col0)
    if (!existing && !createIfEmpty) { return }
    const row = sheet.ensureRow(row1)
    const cell: EditableCell = existing ?? { col: col0, extraAttrs: '', kind: 'blank', value: undefined }
    cell.styleIdx = state.styles.cloneWithNumberFormat(cell.styleIdx, parsed.code, isDate)
    if (isDate && cell.kind === 'text' && typeof cell.value === 'string') {
      const serial = parseDateTextToExcelSerial(cell.value, state.date1904)
      if (serial !== null) {
        cell.kind = 'number'
        cell.value = serial
        cell.sharedStringIdx = undefined
        cell.inlineStrXml = undefined
      }
    }
    row.cells.set(col0, cell)
    sheet.dirty = true
  }

  if (spec.range !== undefined && spec.range !== null) {
    const bounds = typeof spec.range === 'string' ? parseA1Bounds(spec.range) : null
    if (!bounds) {
      throw new OfficeInputError(`${stepLabel}: invalid range "${String(spec.range)}" for number_format.`)
    }
    const total = (bounds.bottom - bounds.top + 1) * (bounds.right - bounds.left + 1)
    if (total > 50_000) {
      throw new OfficeInputError(`${stepLabel}: range "${String(spec.range)}" is too large (${total} cells). Use "column" instead.`)
    }
    for (let r = bounds.top; r <= bounds.bottom; r += 1) {
      for (let c = bounds.left; c <= bounds.right; c += 1) { applyToCell(r, c, true) }
    }
    state.changeSummaries.push(`Formatted ${sheet.name}!${String(spec.range).trim().toUpperCase()} as ${parsed.code}`)
    return
  }

  if (spec.column !== undefined && spec.column !== null) {
    const col0 = resolveSheetColumnIndex(sheet, spec.column, stepLabel, true)
    const headerRow = sheet.detectHeaderRow()
    for (const rowNum of sheet.rows.keys()) {
      if (rowNum > headerRow) { applyToCell(rowNum, col0, false) }
    }
    if (isDate) {
      sheet.forcedDateColStyles.set(col0, state.styles.cloneWithNumberFormat(undefined, parsed.code, true))
    }
    sheet.dirty = true
    state.changeSummaries.push(`Formatted column ${columnLetters(col0)} on "${sheet.name}" as ${parsed.code}`)
    return
  }
  throw new OfficeInputError(`${stepLabel}: "number_format" needs either "range" or "column".`)
}

export function applyColumnWidthChange(
  state: EditWorkbookState,
  change: Record<string, unknown>,
  stepLabel: string
): void {
  const sheet = resolveTargetSheet(state, change.sheet, stepLabel)
  const spec = change.column_width
  if (!isRecord(spec)) {
    throw new OfficeInputError(`${stepLabel}: "column_width" must be an object like {"column":"D","width":20}.`)
  }
  const col0 = resolveSheetColumnIndex(sheet, spec.column, stepLabel, true)
  const width = spec.width
  if (typeof width !== 'number' || !Number.isFinite(width) || width < MIN_EXPLICIT_WIDTH || width > MAX_EXPLICIT_WIDTH) {
    throw new OfficeInputError(
      `${stepLabel}: width must be a number between ${MIN_EXPLICIT_WIDTH} and ${MAX_EXPLICIT_WIDTH} (got ${String(width)}).`
    )
  }
  sheet.cols = setColWidthInList(sheet.cols, col0 + 1, width)
  sheet.colsDirty = true
  sheet.dirty = true
  state.changeSummaries.push(`Set column ${columnLetters(col0)} width on "${sheet.name}" to ${width}`)
}

export function applyTitleChange(
  state: EditWorkbookState,
  change: Record<string, unknown>,
  stepLabel: string
): void {
  const sheet = resolveTargetSheet(state, change.sheet, stepLabel)
  if (typeof change.title !== 'string' || !change.title.trim()) {
    throw new OfficeInputError(`${stepLabel}: "title" must be non-empty text.`)
  }
  const hasMergedTitle = sheet.merges.some((ref) => {
    const b = parseA1Bounds(ref)
    return b !== null && b.top === 1 && b.left === 0 && (b.right > 0 || b.bottom > 1)
  })
  if (!hasMergedTitle) {
    const cur = formatCellBrief(sheet.getCell(1, 0))
    throw new OfficeInputError(
      `${stepLabel}: sheet "${sheet.name}" has no merged title banner at A1 (A1 currently holds ${cur}). To edit A1 directly, use {"cell":"A1","value":"..."}.`
    )
  }
  const { before, after } = writeEditedCellValue({
    state, sheet, row1: 1, col0: 0, value: change.title.trim(), stepLabel
  })
  state.changeSummaries.push(`Updated title on "${sheet.name}" (A1): ${before} -> ${after}`)
}
