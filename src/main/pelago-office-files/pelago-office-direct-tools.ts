// Runs `create_document` and `create_spreadsheet` for Pelago Direct.
import { formulaSlipLines } from '../pelago-grounding/pelago-xlsx-worksheets'
import type {
  DirectToolExecutionOutput,
  DirectToolRunContext
} from '../pelago-direct/pelago-direct-tool-runner'
import { describeTextLength } from '../pelago-direct/pelago-direct-text-length'
import { withRealLineBreaks } from '../pelago-direct/pelago-direct-written-line-breaks'
import {
  analyzeDocxBytes,
  formatDocxFillSummary,
  formatDocxLayoutSummary,
  formatDocxPageSummary,
  formatDocxWordCount
} from '../pelago-grounding/pelago-docx-metrics'
import { loadDocxMarkdownImages } from './pelago-docx-image-loader'
import { formatCreateDocumentExactPagesHint } from './pelago-docx-exact-pages-read'
import { buildDocxFromMarkdown, parseDocxMarkdown } from './pelago-docx-writer'
import { editDocumentPreviewText, execDirectEditDocument } from './pelago-docx-direct-tool'
import { readOfficePath, writeOfficeFile } from './pelago-office-file-output'
import { OfficeInputError } from './pelago-office-xml'
import {
  execDirectEditSpreadsheet,
  formatEditSpreadsheetPreview
} from './pelago-xlsx-edit-direct-tool'
import { formatEditPresentationPreview } from '../pelago-presentations/pelago-pptx-edit-direct-tool'
import { editXlsxWorkbook, type XlsxEditResult } from './pelago-xlsx-editor'
import {
  buildXlsxFromSheets,
  type XlsxFormulaReport,
  type XlsxResult,
  type XlsxSheetReport
} from './pelago-xlsx-writer'

export { editXlsxWorkbook, execDirectEditDocument, execDirectEditSpreadsheet, type XlsxEditResult }

const MAX_REPORTED_FORMULAS = 60
const MAX_REPORTED_PROBLEMS = 10

function count(number: number, noun: string): string {
  return `${number} ${noun}${number === 1 ? '' : 's'}`
}

function rowRangeLabel(label: string, range: readonly [number, number]): string {
  return range[0] === range[1] ? `${label} row ${range[0]}` : `${label} rows ${range[0]}-${range[1]}`
}

function describeSheetLayout(sheet: XlsxSheetReport): string[] {
  const parts: string[] = []
  if (sheet.titleRows) { parts.push(rowRangeLabel('title', sheet.titleRows)) }
  if (sheet.headerRow !== undefined) { parts.push(`header row ${sheet.headerRow}`) }
  if (sheet.dataRows) { parts.push(rowRangeLabel('data', sheet.dataRows)) }
  if (sheet.totalRows) { parts.push(rowRangeLabel('total', sheet.totalRows)) }
  if (sheet.filterRange) { parts.push(`filter ${sheet.filterRange}`) }
  const out = [`- "${sheet.name}": ${parts.length > 0 ? parts.join(', ') : 'empty'}`]
  sheet.charts.forEach((chart, idx) => {
    const title = chart.title ? ` "${chart.title}"` : ''
    const seriesDesc = chart.series.map((s) => `"${s.name}"=${s.values}`).join(', ')
    out.push(
      `  Chart ${idx + 1} (${chart.type}${title}) at ${chart.place}: categories ${chart.categories}; series ${seriesDesc}`
    )
  })
  return out
}

export async function execDirectCreateDocument(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const path = readOfficePath(args, '.docx')
  if (typeof args.markdown !== 'string' || !args.markdown.trim()) {
    throw new OfficeInputError('"markdown" must hold the text of the document.')
  }
  const title = typeof args.title === 'string' ? args.title : undefined
  const markdown = withRealLineBreaks(args.markdown)
  const parsed = parseDocxMarkdown(markdown)
  const loadedImages = await loadDocxMarkdownImages(parsed.imageUrls, ctx)
  const document = buildDocxFromMarkdown(markdown, {
    title,
    images: loadedImages.assets,
    parsed
  })
  const saved = await writeOfficeFile(ctx, path, document.bytes)
  const metrics = analyzeDocxBytes(document.bytes, saved.displayPath)
  const parts = [
    ...(document.headings > 0 ? [count(document.headings, 'heading')] : []),
    ...(document.tables > 0 ? [count(document.tables, 'table')] : []),
    ...(document.images > 0 ? [count(document.images, 'image')] : [])
  ]
  const layoutLine = `Layout: ${formatDocxLayoutSummary(metrics.layout, metrics.images)} | ${formatDocxFillSummary(metrics)}`
  const sizeLine =
    document.placedImages.length > 0
      ? `\nPictures: ${document.placedImages.slice(0, 10).join('; ')}. For another size write ![caption](path){width=8cm}.`
      : ''
  const shrunkLine =
    loadedImages.shrunkCount > 0
      ? `\nShrunk ${count(loadedImages.shrunkCount, 'large image')} to fit the Word document (original files unchanged).`
      : ''
  const links =
    document.unusableLinks > 0
      ? `\n${count(document.unusableLinks, 'link')} became plain text: only http, https and mailto addresses work in the file.`
      : ''
  const exactPagesHint = formatCreateDocumentExactPagesHint(
    metrics,
    saved.displayPath,
    ctx.invokedViaEmployeeCli
  )
  return {
    text: `${saved.created ? 'Created' : 'Replaced'} the Word document ${saved.displayPath} (${document.bytes.byteLength} bytes${parts.length > 0 ? `, ${parts.join(', ')}` : ''}; Pages: ${formatDocxPageSummary(metrics)}${exactPagesHint}; Body: ${formatDocxWordCount(metrics)}; ${describeTextLength(document.plainText)}).\n${layoutLine}${sizeLine}${shrunkLine}${links}`,
    isError: false
  }
}

function describeFormula(formula: XlsxFormulaReport, isOnlySheet: boolean): string {
  const place = isOnlySheet ? formula.cell : `${formula.sheet}!${formula.cell}`
  return `${place}${formula.label ? ` [${formula.label}]` : ''} = ${formula.value ?? 'calculated when Excel opens the file'}  (${formula.formula.slice(0, 80)})`
}

function describeWorkbook(workbook: XlsxResult): string[] {
  const { formulas, textNumbers, formulaRefWarnings } = workbook
  const isOnlySheet = workbook.sheets.length === 1
  const lines: string[] = []
  if (formulas.length > 0) {
    // Totals usually stand at the end, so the end is always shown.
    const shown =
      formulas.length > MAX_REPORTED_FORMULAS
        ? [...formulas.slice(0, 20), ...formulas.slice(20 - MAX_REPORTED_FORMULAS)]
        : formulas
    lines.push(
      `Calculated values (use these numbers in your answer)${shown.length < formulas.length ? `, ${shown.length} of ${formulas.length}` : ''}:`,
      ...shown.map((formula) => describeFormula(formula, isOnlySheet))
    )
  }
  const excelCalculated = formulas.filter((formula) => formula.value === undefined)
  if (excelCalculated.length > 0) {
    const shown = excelCalculated
      .slice(0, MAX_REPORTED_PROBLEMS)
      .map((formula) => `${isOnlySheet ? formula.cell : `${formula.sheet}!${formula.cell}`} (${formula.formula.slice(0, 40)})`)
      .join(', ')
    const extra =
      excelCalculated.length > MAX_REPORTED_PROBLEMS
        ? ` (+${excelCalculated.length - MAX_REPORTED_PROBLEMS} more)`
        : ''
    lines.push(
      `Note: ${count(excelCalculated.length, 'formula')} will be calculated when Excel opens the file: ${shown}${extra}.`
    )
  }
  lines.push('Layout:', ...workbook.sheets.flatMap(describeSheetLayout))
  const errors = formulas.filter((formula) => formula.isError)
  if (errors.length > 0) {
    lines.push(
      `Warning: ${count(errors.length, 'formula')} gives an error: ${errors
        .slice(0, MAX_REPORTED_PROBLEMS)
        .map((formula) => `${formula.sheet}!${formula.cell} ${formula.value}`)
        .join(', ')}. Correct the cells and create the file again.`
    )
  }
  if (textNumbers.length > 0) {
    lines.push(
      `Warning: these columns hold numbers as text, which the formulas leave out: ${textNumbers
        .slice(0, MAX_REPORTED_PROBLEMS)
        .map(({ sheet, cell }) => `${sheet}!${cell}`)
        .join(', ')}. If they are amounts, send them without quotes and create the file again.`
    )
  }
  if (formulaRefWarnings.length > 0) {
    const shown = formulaRefWarnings
      .slice(0, MAX_REPORTED_PROBLEMS)
      .map(
        (w) =>
          `${isOnlySheet ? w.cell : `${w.sheet}!${w.cell}`} (${w.formula.slice(0, 60)}) -> ${w.refs.join(', ')}`
      )
      .join('; ')
    const extra =
      formulaRefWarnings.length > MAX_REPORTED_PROBLEMS
        ? ` (+${formulaRefWarnings.length - MAX_REPORTED_PROBLEMS} more)`
        : ''
    lines.push(
      `Warning: ${count(formulaRefWarnings.length, 'formula')} references empty or text cells: ${shown}${extra}. Check whether the cell addresses are right.`
    )
  }
  return lines
}

export async function execDirectCreateSpreadsheet(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const path = readOfficePath(args, '.xlsx')
  const workbook = buildXlsxFromSheets(args.sheets)
  const saved = await writeOfficeFile(ctx, path, workbook.bytes)
  const sheets = workbook.sheets.map(
    (sheet) => `"${sheet.name}" ${count(sheet.rows, 'row')} x ${count(sheet.columns, 'column')}`
  )
  return {
    text: [
      `${saved.created ? 'Created' : 'Replaced'} the Excel workbook ${saved.displayPath} (${workbook.bytes.byteLength} bytes; ${sheets.join(', ')}).`,
      ...describeWorkbook(workbook),
      ...formulaSlipLines(workbook.bytes)
    ].join('\n'),
    isError: false
  }
}

function previewCell(cell: unknown): string {
  return typeof cell === 'object' && cell !== null
    ? JSON.stringify(cell)
    : String(cell ?? '').replace(/[\t\r\n]+/g, ' ')
}

/** The content as text, for whoever has to approve the file before it exists. */
export function officeFilePreviewText(
  toolName: string,
  args: Record<string, unknown>
): string | null {
  if (toolName === 'create_document') {
    return typeof args.markdown === 'string' ? args.markdown : null
  }
  if (toolName === 'edit_document') {
    return editDocumentPreviewText(args)
  }
  if (toolName === 'edit_spreadsheet') {
    return formatEditSpreadsheetPreview(args)
  }
  if (toolName === 'edit_presentation') {
    return formatEditPresentationPreview(args)
  }
  if (toolName !== 'create_spreadsheet' || !Array.isArray(args.sheets)) {
    return null
  }
  return args.sheets
    .map((sheet: { name?: unknown; title?: unknown; rows?: unknown } | null) => {
      const titleLines =
        typeof sheet?.title === 'string'
          ? sheet.title.split(/\r?\n/).filter((line) => line.trim())
          : Array.isArray(sheet?.title)
            ? sheet.title.map(previewCell).filter((line) => line.trim())
            : []
      const rows = Array.isArray(sheet?.rows) ? sheet.rows : []
      return [
        `=== ${previewCell(sheet?.name)} ===`,
        ...titleLines,
        ...rows.map((row: unknown) => (Array.isArray(row) ? row.map(previewCell).join('\t') : ''))
      ].join('\n')
    })
    .join('\n')
}

export const OFFICE_TOOL_EXECUTORS = {
  create_document: execDirectCreateDocument,
  edit_document: execDirectEditDocument,
  create_spreadsheet: execDirectCreateSpreadsheet,
  edit_spreadsheet: execDirectEditSpreadsheet
} as const
