// Pelago Direct executor and pre-approval preview formatter for `edit_spreadsheet` (shared with CLI `bot doc edit`).
import { readFile, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { BLOB_SNAPSHOT_MAX_BYTES } from '../bots/pelago-org/pelago-exec-snapshot-blobs'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { resolveSandboxedReadPath } from '../pelago-direct/pelago-direct-path-sandbox'
import type {
  DirectToolExecutionOutput,
  DirectToolRunContext
} from '../pelago-direct/pelago-direct-tool-runner'
import { getSessionWorkspaceBridge } from '../pelago-direct/workspace-bridge/direct-workspace-bridge'
import { PELAGO_OOXML_MAX_COMPRESSED_BYTES } from '../pelago-grounding/pelago-ooxml-zip'
import { writeOfficeFile } from './pelago-office-file-output'
import { OfficeInputError } from './pelago-office-xml'
import { editXlsxWorkbook, type XlsxEditResult } from './pelago-xlsx-editor'
import type { XlsxFormulaReport } from './pelago-xlsx-writer'

const MAX_REPORTED_CHANGES = 30
const MAX_REPORTED_FORMULAS = 60
const MAX_REPORTED_PROBLEMS = 10

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

function readEditableXlsxPath(raw: unknown, fieldName: 'path' | 'save_as'): string {
  const path = typeof raw === 'string' ? raw.trim() : ''
  const ext = extname(path).toLowerCase()
  if (ext === '.xlsm') {
    throw new OfficeInputError(
      `"${path}" is a macro-enabled workbook (.xlsm). Editing workbooks with macros is refused so macros are not damaged; save a macro-free .xlsx copy first.`
    )
  }
  if (ext === '.xls' || ext === '.xlsb') {
    throw new OfficeInputError(
      `"${path}" uses the legacy/binary Excel format (${ext}), not .xlsx. Save it as .xlsx first.`
    )
  }
  if (ext !== '.xlsx') {
    throw new OfficeInputError(
      `"${fieldName}" must be a file name ending in ".xlsx"${path ? `, not "${path}"` : ''}.`
    )
  }
  return path
}

function describeEditFormula(formula: XlsxFormulaReport, isOnlySheet: boolean): string {
  const place = isOnlySheet ? formula.cell : `${formula.sheet}!${formula.cell}`
  return `${place}${formula.label ? ` [${formula.label}]` : ''} = ${formula.value ?? 'calculated when Excel opens the file'}  (${formula.formula.slice(0, 80)})`
}

function formatEditReport(
  displayPath: string,
  savedAsNew: boolean,
  sourceDisplayPath: string,
  result: XlsxEditResult
): string {
  const sheets = result.sheets.map(
    (s) => `"${s.name}" ${count(s.rows, 'row')} x ${count(s.columns, 'column')}`
  )
  const verb = savedAsNew
    ? `Saved edited Excel workbook to ${displayPath} (from ${sourceDisplayPath}`
    : `Updated the Excel workbook ${displayPath} (`
  const lines: string[] = [
    `${verb}${savedAsNew ? '; ' : ''}${result.bytes.byteLength} bytes; ${sheets.join(', ')}).`
  ]

  if (result.changeSummaries.length > 0) {
    const shown = result.changeSummaries.slice(0, MAX_REPORTED_CHANGES)
    const extra =
      result.changeSummaries.length > MAX_REPORTED_CHANGES
        ? ` (+${result.changeSummaries.length - MAX_REPORTED_CHANGES} more)`
        : ''
    lines.push(`Changes applied (${result.changeSummaries.length}):`, ...shown.map((s) => `- ${s}`))
    if (extra) { lines.push(`- ...${extra}`) }
  }

  const isOnlySheet = result.sheets.length === 1
  if (result.formulas.length > 0) {
    const shown =
      result.formulas.length > MAX_REPORTED_FORMULAS
        ? [...result.formulas.slice(0, 20), ...result.formulas.slice(20 - MAX_REPORTED_FORMULAS)]
        : result.formulas
    lines.push(
      `Calculated values (use these numbers in your answer)${shown.length < result.formulas.length ? `, ${shown.length} of ${result.formulas.length}` : ''}:`,
      ...shown.map((f) => describeEditFormula(f, isOnlySheet))
    )
  }

  const excelCalculated = result.formulas.filter((f) => f.value === undefined)
  if (excelCalculated.length > 0) {
    const shown = excelCalculated
      .slice(0, MAX_REPORTED_PROBLEMS)
      .map((f) => `${isOnlySheet ? f.cell : `${f.sheet}!${f.cell}`} (${f.formula.slice(0, 40)})`)
      .join(', ')
    const extra =
      excelCalculated.length > MAX_REPORTED_PROBLEMS
        ? ` (+${excelCalculated.length - MAX_REPORTED_PROBLEMS} more)`
        : ''
    lines.push(
      `Note: ${count(excelCalculated.length, 'formula')} will be calculated when Excel opens the file: ${shown}${extra}.`
    )
  }

  const errors = result.formulas.filter((f) => f.isError)
  if (errors.length > 0) {
    lines.push(
      `Warning: ${count(errors.length, 'formula')} gives an error: ${errors
        .slice(0, MAX_REPORTED_PROBLEMS)
        .map((f) => `${f.sheet}!${f.cell} ${f.value}`)
        .join(', ')}.`
    )
  }
  if (result.refErrors.length > 0) {
    lines.push(
      `Warning: ${count(result.refErrors.length, 'reference')} became #REF! (allow_ref_errors was set): ${result.refErrors.slice(0, MAX_REPORTED_PROBLEMS).join('; ')}.`
    )
  }
  if (result.textNumbers.length > 0) {
    lines.push(
      `Warning: these columns hold numbers as text, which the formulas leave out: ${result.textNumbers
        .slice(0, MAX_REPORTED_PROBLEMS)
        .map(({ sheet, cell }) => `${sheet}!${cell}`)
        .join(', ')}.`
    )
  }
  if (result.formulaRefWarnings.length > 0) {
    const shown = result.formulaRefWarnings
      .slice(0, MAX_REPORTED_PROBLEMS)
      .map((w) => `${isOnlySheet ? w.cell : `${w.sheet}!${w.cell}`} (${w.formula.slice(0, 60)}) -> ${w.refs.join(', ')}`)
      .join('; ')
    lines.push(
      `Warning: ${count(result.formulaRefWarnings.length, 'formula')} references empty or text cells: ${shown}. Check whether the cell addresses are right.`
    )
  }
  return lines.join('\n')
}

/** Executes `edit_spreadsheet` (used by Pelago Direct and exported for CLI `bot doc edit`). */
export async function execDirectEditSpreadsheet(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const bridge = getSessionWorkspaceBridge(ctx.sessionId)
  if (bridge && bridge.kind !== 'local') {
    throw new OfficeInputError(
      'Excel files can only be edited in a workspace on this computer; this one is on another machine.'
    )
  }
  const rawPath = readEditableXlsxPath(args.path, 'path')
  const rawSaveAs =
    args.save_as !== undefined && args.save_as !== null && String(args.save_as).trim() !== ''
      ? readEditableXlsxPath(args.save_as, 'save_as')
      : undefined

  const root = bridge?.rootPath ?? ctx.launchDirectory
  let readResolved: Awaited<ReturnType<typeof resolveSandboxedReadPath>>
  try {
    readResolved = await resolveSandboxedReadPath(root, rawPath, {
      readonlyAllowedDirs: ctx.readonlyAllowedDirs,
      readonlyAllowedFiles: ctx.readonlyAllowedFiles,
      writableAllowedDirs: ctx.writableAllowedDirs,
      subordinateHomes: ctx.subordinateHomes,
      actsForOwner: ctx.actsForOwner
    })
  } catch (error) {
    if (isENOENT(error)) {
      throw new OfficeInputError(
        `The Excel file "${rawPath}" does not exist. Use create_spreadsheet to create a new workbook, or check the file path.`
      )
    }
    throw error
  }

  const info = await stat(readResolved.targetPath)
  if (info.size > PELAGO_OOXML_MAX_COMPRESSED_BYTES) {
    throw new OfficeInputError(
      `"${readResolved.displayPath}" is ${info.size} bytes; the limit for editing is ${PELAGO_OOXML_MAX_COMPRESSED_BYTES} bytes.`
    )
  }
  const originalBytes = await readFile(readResolved.targetPath)
  const result = editXlsxWorkbook(originalBytes, args.changes, {
    label: readResolved.displayPath,
    allowRefErrors: args.allow_ref_errors === true
  })
  const writeTarget = rawSaveAs ?? rawPath
  const saved = await writeOfficeFile(ctx, writeTarget, result.bytes)
  const noUndoNote =
    rawSaveAs === undefined && originalBytes.byteLength > BLOB_SNAPSHOT_MAX_BYTES
      ? '\nNote: This file is too large to back up; changing it cannot be undone.'
      : ''
  return {
    text: formatEditReport(saved.displayPath, Boolean(rawSaveAs), readResolved.displayPath, result) + noUndoNote,
    isError: false
  }
}

/** Concise plain-text summary of `edit_spreadsheet` changes for pre-approval review. */
export function formatEditSpreadsheetPreview(args: Record<string, unknown>): string | null {
  if (!Array.isArray(args.changes)) { return null }
  const lines: string[] = []
  if (typeof args.path === 'string' && args.path.trim()) {
    lines.push(
      typeof args.save_as === 'string' && args.save_as.trim()
        ? `Edit ${args.path.trim()} -> ${args.save_as.trim()}`
        : `Edit ${args.path.trim()}`
    )
  }
  for (const item of args.changes.slice(0, 40)) {
    lines.push(typeof item === 'object' && item !== null ? JSON.stringify(item) : String(item ?? ''))
  }
  if (args.changes.length > 40) {
    lines.push(`... (+${args.changes.length - 40} more changes)`)
  }
  return lines.join('\n')
}
