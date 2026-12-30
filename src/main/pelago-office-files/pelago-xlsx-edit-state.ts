// Shared mutable workbook state, sheet/column resolvers, and workbook-wide ref-shift broadcast.
import { OfficeInputError } from './pelago-office-xml'
import { cellName, columnIndex, columnLetters } from './pelago-xlsx-cells'
import {
  shiftChartFormulasXml,
  shiftDefinedNames,
  type DefinedNameEntry
} from './pelago-xlsx-edit-charts'
import {
  shiftCommentsPartXml,
  shiftDrawingAnchorsXml,
  shiftVmlCommentsXml
} from './pelago-xlsx-edit-drawings'
import {
  shiftTablePartXml,
  type PivotTableGuard
} from './pelago-xlsx-edit-pivot-table'
import type { EditableCell, EditableSheet } from './pelago-xlsx-edit-sheet'
import type { EditableSharedStrings } from './pelago-xlsx-edit-strings'
import type { EditableStyleSheet } from './pelago-xlsx-edit-styles'
import type { RefShiftOp } from './pelago-xlsx-ref-shift'
import { ExcelError } from './pelago-xlsx-values'

export type MutableXmlPart = { path: string; xml: string; dirty: boolean }

export type AddedSheetRecord = {
  name: string
  path: string
  sheetId: number
  rId: string
  extraParts: { path: string; data: string }[]
  extraContentTypes: (readonly [string, string])[]
}

export type EditWorkbookState = {
  date1904: boolean
  sheets: EditableSheet[]
  styles: EditableStyleSheet
  sharedStrings: EditableSharedStrings
  definedNames: DefinedNameEntry[]
  definedNamesDirty: boolean
  pivotGuards: PivotTableGuard[]
  tablesBySheetPath: Map<string, MutableXmlPart[]>
  commentsBySheetPath: Map<string, MutableXmlPart[]>
  threadedCommentsBySheetPath: Map<string, MutableXmlPart[]>
  vmlBySheetPath: Map<string, MutableXmlPart[]>
  drawingsBySheetPath: Map<string, MutableXmlPart[]>
  charts: MutableXmlPart[]
  sheetRenames: Map<string, string>
  originalSheetNamesByPath: Map<string, string>
  addedSheets: AddedSheetRecord[]
  usedEntryPathsLower: Set<string>
  maxSheetId: number
  maxWbRelId: number
  allowRefErrors: boolean
  nonCellRefErrors: string[]
  changeSummaries: string[]
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function resolveTargetSheet(
  state: EditWorkbookState,
  rawSheet: unknown,
  stepLabel: string
): EditableSheet {
  if (rawSheet === undefined || rawSheet === null || (typeof rawSheet === 'string' && !rawSheet.trim())) {
    if (state.sheets.length === 1) { return state.sheets[0]! }
    throw new OfficeInputError(
      `${stepLabel}: this workbook has ${state.sheets.length} sheets (${state.sheets.map((s) => `"${s.name}"`).join(', ')}). Specify "sheet".`
    )
  }
  if (typeof rawSheet !== 'string') {
    throw new OfficeInputError(`${stepLabel}: "sheet" must be a sheet name string.`)
  }
  const wanted = rawSheet.trim()
  const found = state.sheets.find((s) => s.name.toLowerCase() === wanted.toLowerCase())
  if (!found) {
    throw new OfficeInputError(
      `${stepLabel}: sheet "${wanted}" was not found. Available sheets: ${state.sheets.map((s) => `"${s.name}"`).join(', ')}.`
    )
  }
  return found
}

/** Resolves a column letter (`"D"`) or header name (`"备注"`) to a 0-based column index. */
export function resolveSheetColumnIndex(
  sheet: EditableSheet,
  rawCol: unknown,
  stepLabel: string,
  allowBeyondExisting = false
): number {
  const place = typeof rawCol === 'string' ? rawCol.trim() : ''
  if (!place) {
    throw new OfficeInputError(`${stepLabel}: column must be a column letter (like "D") or header name.`)
  }
  const maxCol = sheet.maxColCount()
  if (/^[A-Za-z]{1,3}$/.test(place)) {
    const idx = columnIndex(place)
    if (idx >= 0 && idx <= 16_383 && (allowBeyondExisting || idx < Math.max(maxCol, 1))) {
      return idx
    }
  }
  const headerRow = sheet.rows.get(sheet.detectHeaderRow())
  if (headerRow) {
    for (const [col, cell] of headerRow.cells) {
      if (cell.kind === 'text' && typeof cell.value === 'string' && cell.value.trim() === place) {
        return col
      }
    }
  }
  const headers = headerRow
    ? [...headerRow.cells.values()]
        .sort((a, b) => a.col - b.col)
        .filter((c) => c.kind === 'text' && typeof c.value === 'string' && c.value.trim())
        .map((c) => `${columnLetters(c.col)}="${String(c.value).trim()}"`)
        .slice(0, 8)
    : []
  throw new OfficeInputError(
    `${stepLabel}: column "${place}" was not found on sheet "${sheet.name}"${headers.length > 0 ? ` (headers: ${headers.join(', ')})` : ''}.`
  )
}

export function formatCellBrief(cell: EditableCell | undefined): string {
  if (!cell || cell.kind === 'blank') { return '(empty)' }
  const raw =
    cell.kind === 'formula'
      ? `=${cell.formula ?? ''}`
      : cell.value instanceof ExcelError
        ? cell.value.code
        : typeof cell.value === 'boolean'
          ? String(cell.value).toUpperCase()
          : String(cell.value ?? '')
  const clean = raw.replace(/[\r\n\t]+/g, ' ')
  return clean.length > 36 ? `${clean.slice(0, 35)}\u2026` : clean
}

/** Broadcasts a structural or rename operation across all sheets, tables, comments, drawings, charts, definedNames. */
export function broadcastRefShift(
  state: EditWorkbookState,
  op: RefShiftOp,
  targetSheetPath: string | null,
  options: {
    expandTitleBanner?: boolean
    expandAutoFilterRight?: boolean
    insertedColHeader?: string
    expandRightAt?: number
  } = {}
): void {
  const sheetOrder = state.sheets.map((s) => s.name)
  for (const sheet of state.sheets) {
    const errs = sheet.applyRefShift(op, sheetOrder, {
      expandTitleBanner: options.expandTitleBanner,
      expandAutoFilterRight: options.expandAutoFilterRight
    })
    // Cell formula ref errors are tracked on cells themselves (cleared if later fixed); keep CF/DV errors here.
    for (const err of errs) {
      if (err.includes('conditionalFormatting') || err.includes('dataValidation')) {
        state.nonCellRefErrors.push(err)
      }
    }
  }

  for (const [sheetPath, tables] of state.tablesBySheetPath) {
    const host = state.sheets.find((s) => s.path === sheetPath)
    if (!host) { continue }
    for (const tbl of tables) {
      const res = shiftTablePartXml(tbl.xml, host.name, op, sheetOrder, {
        insertedColHeader: sheetPath === targetSheetPath ? options.insertedColHeader : undefined,
        expandRightAt: sheetPath === targetSheetPath ? options.expandRightAt : undefined
      })
      if (res.changed) { tbl.xml = res.xml; tbl.dirty = true }
      state.nonCellRefErrors.push(...res.refErrors)
    }
  }

  if (op.kind !== 'rename_sheet' && targetSheetPath) {
    for (const c of state.commentsBySheetPath.get(targetSheetPath) ?? []) {
      const res = shiftCommentsPartXml(c.xml, op, false)
      if (res.changed) { c.xml = res.xml; c.dirty = true }
    }
    for (const tc of state.threadedCommentsBySheetPath.get(targetSheetPath) ?? []) {
      const res = shiftCommentsPartXml(tc.xml, op, true)
      if (res.changed) { tc.xml = res.xml; tc.dirty = true }
    }
    for (const vml of state.vmlBySheetPath.get(targetSheetPath) ?? []) {
      const res = shiftVmlCommentsXml(vml.xml, op)
      if (res.changed) { vml.xml = res.xml; vml.dirty = true }
    }
    for (const dr of state.drawingsBySheetPath.get(targetSheetPath) ?? []) {
      const res = shiftDrawingAnchorsXml(dr.xml, op)
      if (res.changed) { dr.xml = res.xml; dr.dirty = true }
    }
  }

  for (const chart of state.charts) {
    const res = shiftChartFormulasXml(chart.xml, op, sheetOrder)
    if (res.changed) { chart.xml = res.xml; chart.dirty = true }
    state.nonCellRefErrors.push(...res.refErrors)
  }

  if (state.definedNames.length > 0) {
    const dn = shiftDefinedNames(state.definedNames, op, sheetOrder, {
      expandFilterRightAt: options.expandAutoFilterRight ? options.expandRightAt : undefined
    })
    if (dn.changed) {
      state.definedNames = dn.entries
      state.definedNamesDirty = true
    }
    state.nonCellRefErrors.push(...dn.refErrors)
  }
}

export function collectSurvivingCellRefErrors(state: EditWorkbookState): string[] {
  const out: string[] = []
  for (const sheet of state.sheets) {
    for (const [rowNum, row] of sheet.rows) {
      for (const cell of row.cells.values()) {
        if (cell.kind === 'formula' && cell.introducedRefError && cell.formula?.includes('#REF!')) {
          out.push(`${sheet.name}!${cellName(rowNum - 1, cell.col)} (=${cell.formula})`)
        }
      }
    }
  }
  return out
}
