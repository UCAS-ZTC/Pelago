// Column & sheet structural edits: insert_column, delete_column, rename_sheet, add_sheet.
import { OfficeInputError, textDisplayWidth } from './pelago-office-xml'
import { cellName, columnIndex, columnLetters, MAX_SHEETS, readSheets, type WorkbookSheet } from './pelago-xlsx-cells'
import {
  buildSheetCharts,
  CHART_CONTENT_TYPE,
  DRAWING_CONTENT_TYPE,
  quoteExcelSheetName
} from './pelago-xlsx-charts'
import { parseA1Bounds, setColWidthInList } from './pelago-xlsx-edit-cols'
import { writeEditedCellValue } from './pelago-xlsx-edit-ops'
import { assertNotBlockedByPivot } from './pelago-xlsx-edit-pivot-table'
import { EditableSheet, type EditableCell } from './pelago-xlsx-edit-sheet'
import {
  broadcastRefShift,
  isRecord,
  resolveSheetColumnIndex,
  resolveTargetSheet,
  type EditWorkbookState
} from './pelago-xlsx-edit-state'
import { calculateWorkbook } from './pelago-xlsx-formula-eval'
import { parseFormula } from './pelago-xlsx-formula-parser'
import { MAX_EXPLICIT_WIDTH, MIN_EXPLICIT_WIDTH } from './pelago-xlsx-options'
import { SheetWriter } from './pelago-xlsx-sheet-writer'

const MAX_SHEET_NAME_CHARS = 31
const FORBIDDEN_SHEET_NAME_RE = /[\\/?*[\]:\p{Cc}]/u

function validateNewSheetName(raw: unknown, existing: readonly string[], allowSameLower?: string): string {
  const name = typeof raw === 'string' ? raw.trim() : ''
  const problem = !name
    ? 'cannot be empty'
    : name.length > MAX_SHEET_NAME_CHARS
      ? `has ${name.length} characters; Excel allows ${MAX_SHEET_NAME_CHARS}`
      : FORBIDDEN_SHEET_NAME_RE.test(name)
        ? 'contains a character Excel does not allow: \\ / ? * [ ] :'
        : name.startsWith("'") || name.endsWith("'")
          ? 'may not start or end with an apostrophe'
          : name.toLowerCase() === 'history'
            ? 'is reserved by Excel'
            : existing.some(
                  (n) => n.toLowerCase() === name.toLowerCase() && n.toLowerCase() !== allowSameLower
                )
              ? 'is already used by another sheet'
              : null
  if (problem) { throw new OfficeInputError(`Sheet name "${name}" ${problem}.`) }
  return name
}

export function applyInsertColumnChange(
  state: EditWorkbookState,
  change: Record<string, unknown>,
  stepLabel: string
): void {
  const sheet = resolveTargetSheet(state, change.sheet, stepLabel)
  assertNotBlockedByPivot(state.pivotGuards, sheet.name, 'structural')
  const rawCol = typeof change.insert_column === 'string' ? change.insert_column.trim().toUpperCase() : ''
  if (!/^[A-Za-z]{1,3}$/.test(rawCol) || columnIndex(rawCol) > 16_382) {
    throw new OfficeInputError(`${stepLabel}: "insert_column" must be a column letter such as "D".`)
  }
  const col0 = columnIndex(rawCol)
  const header = change.header !== undefined && change.header !== null ? String(change.header) : undefined
  if (change.values !== undefined && change.values !== null && !Array.isArray(change.values)) {
    throw new OfficeInputError(`${stepLabel}: "values" for insert_column must be a list of cell values.`)
  }
  const values = Array.isArray(change.values) ? (change.values as unknown[]) : undefined
  let explicitWidth: number | undefined
  if (change.width !== undefined && change.width !== null) {
    if (typeof change.width !== 'number' || !Number.isFinite(change.width) || change.width < MIN_EXPLICIT_WIDTH || change.width > MAX_EXPLICIT_WIDTH) {
      throw new OfficeInputError(`${stepLabel}: "width" must be a number between ${MIN_EXPLICIT_WIDTH} and ${MAX_EXPLICIT_WIDTH}.`)
    }
    explicitWidth = change.width
  }

  const oldMaxCol = sheet.maxColCount()
  if (oldMaxCol >= 16_384) {
    throw new OfficeInputError(`${stepLabel}: inserting a column would exceed Excel's 16384-column (XFD) limit.`)
  }
  for (const row of sheet.rows.values()) {
    const nextCells = new Map<number, EditableCell>()
    for (const [c, cell] of row.cells) {
      const nextCol = c >= col0 ? c + 1 : c
      cell.col = nextCol
      nextCells.set(nextCol, cell)
    }
    row.cells.clear()
    for (const [c, cell] of nextCells) { row.cells.set(c, cell) }
  }
  const nextForced = new Map<number, number>()
  for (const [c, s] of sheet.forcedDateColStyles) { nextForced.set(c >= col0 ? c + 1 : c, s) }
  sheet.forcedDateColStyles.clear()
  for (const [c, s] of nextForced) { sheet.forcedDateColStyles.set(c, s) }
  sheet.dirty = true

  const isAppendingRightEdge = oldMaxCol > 0 && col0 === oldMaxCol
  broadcastRefShift(state, { kind: 'insert_col', sheet: sheet.name, at: col0 }, sheet.path, {
    expandTitleBanner: isAppendingRightEdge,
    expandAutoFilterRight: isAppendingRightEdge,
    insertedColHeader: header,
    expandRightAt: isAppendingRightEdge ? oldMaxCol - 1 : undefined
  })

  const neighborCol = col0 > 0 ? col0 - 1 : col0 + 1
  const headerRow = sheet.detectHeaderRow()
  const titleRows = sheet.detectTitleBannerRows()
  let maxTextWidth = 8
  if (header !== undefined) {
    const hdrStyle = sheet.getCell(headerRow, neighborCol)?.styleIdx
    writeEditedCellValue({ state, sheet, row1: headerRow, col0, value: header, stepLabel, inheritedStyle: hdrStyle })
    maxTextWidth = Math.max(maxTextWidth, textDisplayWidth(header) + 3)
  }
  if (values) {
    const startRow = header !== undefined ? headerRow + 1 : titleRows + 1
    if (startRow + values.length - 1 > 1_048_576) {
      throw new OfficeInputError(`${stepLabel}: column values exceed Excel's 1048576-row limit.`)
    }
    for (let i = 0; i < values.length; i += 1) {
      const r1 = startRow + i
      const dataStyle = state.styles.cloneWithGeneralFormat(sheet.getCell(r1, neighborCol)?.styleIdx)
      writeEditedCellValue({
        state, sheet, row1: r1, col0, value: values[i], stepLabel, inheritedStyle: dataStyle, skipMergeFollowerIfBlank: true
      })
      const valStr = values[i] === null || values[i] === undefined ? '' : String(values[i])
      maxTextWidth = Math.max(maxTextWidth, textDisplayWidth(valStr) + 2)
    }
  }
  sheet.cols = setColWidthInList(sheet.cols, col0 + 1, explicitWidth ?? Math.min(60, Math.max(8, maxTextWidth)))
  sheet.colsDirty = true
  state.changeSummaries.push(`Inserted column ${columnLetters(col0)}${header ? ` ("${header}")` : ''} on "${sheet.name}"`)
}

export function applyDeleteColumnChange(
  state: EditWorkbookState,
  change: Record<string, unknown>,
  stepLabel: string
): void {
  const sheet = resolveTargetSheet(state, change.sheet, stepLabel)
  assertNotBlockedByPivot(state.pivotGuards, sheet.name, 'structural')
  if (sheet.maxColCount() === 0) {
    throw new OfficeInputError(`${stepLabel}: sheet "${sheet.name}" has no columns to delete.`)
  }
  const col0 = resolveSheetColumnIndex(sheet, change.delete_column, stepLabel, false)
  for (const ref of sheet.merges) {
    const b = parseA1Bounds(ref)
    if (!b || b.left !== col0 || b.right <= col0) { continue }
    const anchor = sheet.getCell(b.top, b.left)
    if (anchor && anchor.kind !== 'blank') {
      sheet.ensureRow(b.top).cells.set(b.left + 1, { ...anchor, col: b.left + 1 })
    }
  }
  for (const row of sheet.rows.values()) {
    const nextCells = new Map<number, EditableCell>()
    for (const [c, cell] of row.cells) {
      if (c === col0) { continue }
      const nextCol = c > col0 ? c - 1 : c
      cell.col = nextCol
      nextCells.set(nextCol, cell)
    }
    row.cells.clear()
    for (const [c, cell] of nextCells) { row.cells.set(c, cell) }
  }
  const nextForced = new Map<number, number>()
  for (const [c, s] of sheet.forcedDateColStyles) {
    if (c !== col0) { nextForced.set(c > col0 ? c - 1 : c, s) }
  }
  sheet.forcedDateColStyles.clear()
  for (const [c, s] of nextForced) { sheet.forcedDateColStyles.set(c, s) }
  sheet.dirty = true

  broadcastRefShift(state, { kind: 'delete_col', sheet: sheet.name, col: col0 }, sheet.path)
  state.changeSummaries.push(`Deleted column ${columnLetters(col0)} on "${sheet.name}"`)
}

export function applyRenameSheetChange(
  state: EditWorkbookState,
  change: Record<string, unknown>,
  stepLabel: string
): void {
  const sheet = resolveTargetSheet(state, change.rename_sheet, stepLabel)
  assertNotBlockedByPivot(state.pivotGuards, sheet.name, 'rename')
  const oldName = sheet.name
  const newName = validateNewSheetName(change.to, state.sheets.map((s) => s.name), oldName.toLowerCase())
  if (newName === oldName) { return }
  sheet.name = newName
  const origName = state.originalSheetNamesByPath.get(sheet.path)
  if (origName !== undefined) {
    state.sheetRenames.set(origName.toLowerCase(), newName)
  } else {
    const added = state.addedSheets.find((a) => a.path === sheet.path)
    if (added) { added.name = newName }
  }
  broadcastRefShift(state, { kind: 'rename_sheet', from: oldName, to: newName }, null)
  state.changeSummaries.push(`Renamed sheet "${oldName}" -> "${newName}"`)
}

function allocateUnusedNumber(usedLower: ReadonlySet<string>, makePath: (n: number) => string): number {
  let n = 1
  while (usedLower.has(makePath(n).toLowerCase())) { n += 1 }
  return n
}

function allocateContiguousStart(usedLower: ReadonlySet<string>, re: RegExp): number {
  let max = 0
  for (const p of usedLower) { const m = re.exec(p); if (m) { max = Math.max(max, Number(m[1])) } }
  return max + 1
}

export function applyAddSheetChange(
  state: EditWorkbookState,
  change: Record<string, unknown>,
  stepLabel: string
): void {
  if (!isRecord(change.add_sheet)) {
    throw new OfficeInputError(`${stepLabel}: "add_sheet" must be a sheet object like {"name":"Summary","rows":[...]}.`)
  }
  if (state.sheets.length >= MAX_SHEETS) {
    throw new OfficeInputError(`${stepLabel}: workbook already has ${state.sheets.length} sheets (limit ${MAX_SHEETS}).`)
  }
  const [newWbSheet] = readSheets([change.add_sheet], { date1904: state.date1904 }) as [WorkbookSheet]
  validateNewSheetName(newWbSheet.name, state.sheets.map((s) => s.name))

  const allSheetNames = [...state.sheets.map((s) => s.name), newWbSheet.name]
  const newSheetIdx = state.sheets.length
  for (let r = 0; r < newWbSheet.rows.length; r += 1) {
    for (let c = 0; c < newWbSheet.rows[r]!.length; c += 1) {
      const cell = newWbSheet.rows[r]![c]!
      if (cell.kind === 'formula') {
        cell.source = `=${parseFormula(cell.source, { sheet: newSheetIdx, sheetNames: allSheetNames, cell: cellName(r, c) }).text}`
      }
    }
  }

  const sheetNum = allocateUnusedNumber(state.usedEntryPathsLower, (n) => `xl/worksheets/sheet${n}.xml`)
  const sheetPath = `xl/worksheets/sheet${sheetNum}.xml`
  state.usedEntryPathsLower.add(sheetPath.toLowerCase())
  state.maxSheetId += 1
  state.maxWbRelId += 1
  const sheetId = state.maxSheetId
  const rId = `rId${state.maxWbRelId}`

  const extraParts: { path: string; data: string }[] = []
  const extraContentTypes: (readonly [string, string])[] = []
  let hasDrawing = false
  if (newWbSheet.charts.length > 0) {
    const drawingNum = allocateUnusedNumber(state.usedEntryPathsLower, (n) => `xl/drawings/drawing${n}.xml`)
    const chartStart = allocateContiguousStart(state.usedEntryPathsLower, /^xl\/charts\/chart(\d+)\.xml$/)
    const parsed = calculateWorkbook([newWbSheet], { tolerateErrors: true })
    const builtCharts = buildSheetCharts({
      sheetIndex: 0, sheetNumber: sheetNum, sheets: [newWbSheet],
      formulas: parsed.cells, drawingNumber: drawingNum, firstChartNumber: chartStart
    })
    if (builtCharts) {
      hasDrawing = true
      extraContentTypes.push([`/${builtCharts.drawingPath}`, DRAWING_CONTENT_TYPE])
      extraParts.push(
        { path: builtCharts.sheetRelsPath, data: builtCharts.sheetRelsXml },
        { path: builtCharts.drawingPath, data: builtCharts.drawingXml },
        { path: builtCharts.drawingRelsPath, data: builtCharts.drawingRelsXml }
      )
      state.usedEntryPathsLower.add(builtCharts.drawingPath.toLowerCase())
      for (const ch of builtCharts.charts) {
        extraContentTypes.push([`/${ch.path}`, CHART_CONTENT_TYPE])
        state.usedEntryPathsLower.add(ch.path.toLowerCase())
        // Charts live exclusively in `state.charts` so refreshed caches are written cleanly.
        state.charts.push({ path: ch.path, xml: ch.xml, dirty: true })
      }
    }
  }

  const dummyFormulaMap = new Map(
    newWbSheet.rows.flatMap((row, r) =>
      row.flatMap((cell, c) =>
        cell.kind === 'formula'
          ? [[`${newSheetIdx}:${r}:${c}`, { sheet: newSheetIdx, row: r, column: c, text: cell.source.slice(1), value: undefined }]]
          : []
      )
    )
  )
  const writer = new SheetWriter(newWbSheet, newSheetIdx, dummyFormulaMap, state.styles, state.sharedStrings)
  const sheetXml = writer.toXml(false, hasDrawing)
  const editable = new EditableSheet(newWbSheet.name, sheetPath, sheetXml, state.sharedStrings)
  editable.dirty = true
  for (const row of editable.rows.values()) {
    for (const cell of row.cells.values()) {
      if (cell.kind === 'formula') { cell.userFormula = true; cell.cacheStale = true }
    }
  }
  state.sheets.push(editable)
  state.addedSheets.push({ name: newWbSheet.name, path: sheetPath, sheetId, rId, extraParts, extraContentTypes })

  const quotedName = quoteExcelSheetName(newWbSheet.name)
  if (writer.filterRange) {
    const absRef = writer.filterRange.replace(/([A-Za-z]+)(\d+)/g, '$$$1$$$2')
    state.definedNames.push({
      attrs: ` name="_xlnm._FilterDatabase" localSheetId="${newSheetIdx}" hidden="1"`,
      name: '_xlnm._FilterDatabase',
      localSheetId: newSheetIdx,
      expr: `${quotedName}!${absRef}`
    })
    state.definedNamesDirty = true
  }
  if (newWbSheet.enhanced && newWbSheet.headerRowIndex >= 0) {
    const hdr = newWbSheet.headerRowIndex + 1
    state.definedNames.push({
      attrs: ` name="_xlnm.Print_Titles" localSheetId="${newSheetIdx}"`,
      name: '_xlnm.Print_Titles',
      localSheetId: newSheetIdx,
      expr: `${quotedName}!$${hdr}:$${hdr}`
    })
    state.definedNamesDirty = true
  }
  state.changeSummaries.push(`Added sheet "${newWbSheet.name}" (${newWbSheet.rows.length} rows x ${newWbSheet.columnCount} columns)`)
}
