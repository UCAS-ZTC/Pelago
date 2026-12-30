// Pure-TS in-place OOXML .xlsx workbook editor preserving untouched package parts byte-for-byte.
import { openOoxmlZipArchive, type OoxmlZipReader } from '../pelago-grounding/pelago-ooxml-zip'
import { OfficeInputError } from './pelago-office-xml'
import { refreshChartCachesXml } from './pelago-xlsx-edit-charts'
import { applyRangeChange, applySingleCellChange } from './pelago-xlsx-edit-ops'
import {
  applyAddSheetChange,
  applyDeleteColumnChange,
  applyInsertColumnChange,
  applyRenameSheetChange
} from './pelago-xlsx-edit-ops-cols-sheets'
import {
  applyColumnWidthChange,
  applyNumberFormatChange,
  applyTitleChange
} from './pelago-xlsx-edit-ops-format'
import {
  applyAppendRowsChange,
  applyDeleteRowsChange,
  applyInsertRowsChange
} from './pelago-xlsx-edit-ops-rows'
import { buildEditedWorkbookZip, loadEditWorkbookState } from './pelago-xlsx-edit-package'
import { recalculateEditedWorkbook } from './pelago-xlsx-edit-recalc'
import { collectSurvivingCellRefErrors, isRecord } from './pelago-xlsx-edit-state'
import type { XlsxFormulaRefWarning, XlsxFormulaReport } from './pelago-xlsx-writer'

const MAX_EDIT_CHANGES = 500
const MACRO_PART_RE = /(?:^|\/)(?:vbaproject|vbadata|vbaprojectsignature|macrosheets\/)/i
const MACRO_CT_RE = /(?:macroenabled|vbaproject|vbadata)/i
const MACRO_REL_TYPE_RE = /\/(?:vbaproject|vbadata|vbaprojectsignature|xlmacrosheet|xlintlmacrosheet)"/i

const ALLOWED_KEYS_BY_OP: Readonly<Record<string, ReadonlySet<string>>> = {
  cell: new Set(['sheet', 'cell', 'value']),
  range: new Set(['sheet', 'range', 'values']),
  insert_rows: new Set(['sheet', 'insert_rows', 'count', 'values']),
  append_rows: new Set(['sheet', 'append_rows']),
  delete_rows: new Set(['sheet', 'delete_rows', 'allow_ref_errors']),
  insert_column: new Set(['sheet', 'insert_column', 'header', 'values', 'width']),
  delete_column: new Set(['sheet', 'delete_column', 'allow_ref_errors']),
  rename_sheet: new Set(['rename_sheet', 'to']),
  add_sheet: new Set(['add_sheet']),
  number_format: new Set(['sheet', 'number_format']),
  column_width: new Set(['sheet', 'column_width']),
  title: new Set(['sheet', 'title']),
  allow_ref_errors: new Set(['allow_ref_errors'])
}

export type XlsxEditResult = {
  bytes: Buffer
  changeSummaries: string[]
  sheets: { name: string; rows: number; columns: number }[]
  formulas: XlsxFormulaReport[]
  textNumbers: { sheet: string; cell: string }[]
  formulaRefWarnings: XlsxFormulaRefWarning[]
  refErrors: string[]
  removedCalcChain: boolean
}

function assertNotMacroWorkbook(zip: OoxmlZipReader, ctXml: string | null, label: string): void {
  const entries = zip.listEntries()
  const macroEntry = entries.find((e) => MACRO_PART_RE.test(e))
  const hasMacroRel = entries.some(
    (entry) => entry.toLowerCase().endsWith('.rels') && MACRO_REL_TYPE_RE.test(zip.readXmlEntry(entry) ?? '')
  )
  if (macroEntry || hasMacroRel || (ctXml && MACRO_CT_RE.test(ctXml))) {
    throw new OfficeInputError(
      `"${label}" contains Excel VBA macros${macroEntry ? ` (${macroEntry})` : ''} and cannot be edited safely. Save a macro-free .xlsx copy in Excel first.`
    )
  }
}

function detectOperationKey(change: Record<string, unknown>, stepLabel: string): string {
  const opKeys = [
    'cell', 'range', 'insert_rows', 'append_rows', 'delete_rows',
    'insert_column', 'delete_column', 'rename_sheet', 'add_sheet',
    'number_format', 'column_width', 'title'
  ]
  const matched = opKeys.filter((k) => Object.hasOwn(change, k))
  if (matched.length === 0 && Object.hasOwn(change, 'allow_ref_errors')) {
    return 'allow_ref_errors'
  }
  if (matched.length !== 1) {
    throw new OfficeInputError(
      `${stepLabel}: each change must specify exactly one action (${opKeys.join(', ')}).`
    )
  }
  const opKey = matched[0]!
  const allowed = ALLOWED_KEYS_BY_OP[opKey]!
  const unknown = Object.keys(change).filter((k) => !allowed.has(k))
  if (unknown.length > 0) {
    throw new OfficeInputError(
      `${stepLabel}: unknown option ${unknown.map((k) => `"${k}"`).join(', ')} for "${opKey}". Allowed: ${[...allowed].join(', ')}.`
    )
  }
  return opKey
}

/** Validates and applies an ordered list of edits to an existing `.xlsx` buffer, preserving untouched parts byte-for-byte. */
export function editXlsxWorkbook(
  data: Uint8Array,
  rawChanges: unknown,
  options: { label?: string; now?: Date; allowRefErrors?: boolean } = {}
): XlsxEditResult {
  const label = options.label ?? 'workbook.xlsx'
  let zip: OoxmlZipReader
  try {
    zip = openOoxmlZipArchive(data, label)
  } catch (error) {
    throw new OfficeInputError(error instanceof Error ? error.message : String(error))
  }
  if (!zip.validateAllEntriesSafe()) {
    throw new OfficeInputError(`"${label}" exceeds safe uncompressed size limits and cannot be edited.`)
  }
  const ctXmlOrig = zip.readXmlEntry('[Content_Types].xml')
  assertNotMacroWorkbook(zip, ctXmlOrig, label)
  const wbXmlOrig = zip.readXmlEntry('xl/workbook.xml')
  if (!wbXmlOrig) {
    throw new OfficeInputError(`"${label}" is corrupted or not a valid .xlsx workbook (missing xl/workbook.xml).`)
  }
  if (!Array.isArray(rawChanges) || rawChanges.length === 0) {
    throw new OfficeInputError('"changes" must be a non-empty list of edit operations.')
  }
  if (rawChanges.length > MAX_EDIT_CHANGES) {
    throw new OfficeInputError(
      `"changes" has ${rawChanges.length} items; at most ${MAX_EDIT_CHANGES} are allowed per call.`
    )
  }

  const wbRelsOrig = zip.readXmlEntry('xl/_rels/workbook.xml.rels')
  const state = loadEditWorkbookState(zip, wbXmlOrig, wbRelsOrig, label, options.allowRefErrors === true)

  for (let i = 0; i < rawChanges.length; i += 1) {
    const stepLabel = `Change #${i + 1}`
    const item = rawChanges[i]
    if (!isRecord(item)) {
      throw new OfficeInputError(`${stepLabel}: must be a JSON object.`)
    }
    if (item.allow_ref_errors === true) { state.allowRefErrors = true }
    const opKey = detectOperationKey(item, stepLabel)
    switch (opKey) {
      case 'allow_ref_errors': break
      case 'cell': applySingleCellChange(state, item, stepLabel); break
      case 'range': applyRangeChange(state, item, stepLabel); break
      case 'insert_rows': applyInsertRowsChange(state, item, stepLabel); break
      case 'append_rows': applyAppendRowsChange(state, item, stepLabel); break
      case 'delete_rows': applyDeleteRowsChange(state, item, stepLabel); break
      case 'insert_column': applyInsertColumnChange(state, item, stepLabel); break
      case 'delete_column': applyDeleteColumnChange(state, item, stepLabel); break
      case 'rename_sheet': applyRenameSheetChange(state, item, stepLabel); break
      case 'add_sheet': applyAddSheetChange(state, item, stepLabel); break
      case 'number_format': applyNumberFormatChange(state, item, stepLabel); break
      case 'column_width': applyColumnWidthChange(state, item, stepLabel); break
      case 'title': applyTitleChange(state, item, stepLabel); break
    }
  }

  const refErrors = [...collectSurvivingCellRefErrors(state), ...state.nonCellRefErrors]
  if (refErrors.length > 0 && !state.allowRefErrors) {
    const shown = refErrors.slice(0, 10).join('; ')
    const extra = refErrors.length > 10 ? ` (+${refErrors.length - 10} more)` : ''
    throw new OfficeInputError(
      `Stopped before writing: deleting those rows/columns would turn ${refErrors.length} referenced formula/object${refErrors.length === 1 ? '' : 's'} into #REF!: ${shown}${extra}. Fix those references first, or include "allow_ref_errors": true if you want Excel-style #REF! errors.`
    )
  }

  const recalc = recalculateEditedWorkbook(state.sheets, state.date1904)
  for (const chart of state.charts) {
    const refreshed = refreshChartCachesXml(chart.xml, state.sheets, state.styles, recalc.modifiedSheetNames)
    if (refreshed.changed) { chart.xml = refreshed.xml; chart.dirty = true }
  }

  const { bytes, removedCalcChain } = buildEditedWorkbookZip({
    zip,
    state,
    wbXmlOrig,
    wbRelsOrig,
    ctXmlOrig,
    needsFullCalcOnLoad: recalc.needsFullCalcOnLoad,
    now: options.now
  })

  return {
    bytes,
    changeSummaries: state.changeSummaries,
    sheets: state.sheets.map((s) => ({ name: s.name, rows: s.maxRowNum(), columns: s.maxColCount() })),
    formulas: recalc.formulas,
    textNumbers: recalc.textNumbers,
    formulaRefWarnings: recalc.formulaRefWarnings,
    refErrors,
    removedCalcChain
  }
}
