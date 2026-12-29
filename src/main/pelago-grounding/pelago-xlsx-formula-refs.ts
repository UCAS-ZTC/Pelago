// Inspects Excel formula references for empty cells, text cells, and cross-row label mismatches (read + write).
import { cellName, columnLetters } from '../pelago-office-files/pelago-xlsx-cells'
import { isSingleCell, parseFormula, type FormulaNode } from '../pelago-office-files/pelago-xlsx-formula-parser'
import { LAST_ROW, type FormulaRange } from '../pelago-office-files/pelago-xlsx-formula-tokens'
import { collectFallbackFormulaRanges } from './pelago-xlsx-read-eval'

export type XlsxRefCell = {
  kind: 'blank' | 'number' | 'text' | 'boolean' | 'error' | 'formula'
  displayText: string
  /** True when a formula cell itself evaluated to a string value. */
  isTextValue?: boolean
}

export type XlsxRefInspectSheet = {
  name: string
  rowCount: number
  colCount: number
  hasHeader?: boolean
  firstDataRow?: number
  getCell: (row0: number, col0: number) => XlsxRefCell | null
  getRowLabel: (row0: number) => string
}

type RefContext = 'numeric' | 'text_ok' | 'criteria'
type CollectedRef = { range: FormulaRange; context: RefContext }

const MAX_SCAN_RANGE_CELLS = 256
const MAX_EMPTY_SCAN_RANGE_CELLS = 64
const MAX_RANGE_SAMPLE_ITEMS = 3
const MAX_ROW_ANNOTATIONS = 6

// ASCII-only regexes (\uXXXX escapes) for headless orcad bundle compliance.
const SUMMARY_ROW_LABEL_RE =
  /^(?:(?:grand |sub)?totals?|sum|average|avg|summary|[\u5408\u603b\u7e3d\u5c0f][\u8ba1\u8a08]|\u5e73\u5747|\u6c47\u603b|\u5f59\u7e3d)(?=$|[\s:\uff1a(\uff08])/i

function normalizeLabel(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase()
}

function truncateText(raw: string, maxLen: number): string {
  const clean = raw.replace(/[\r\n\t]+/g, ' ').trim()
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}\u2026` : clean
}

function formatRefAddr(
  sheets: readonly XlsxRefInspectSheet[],
  currentSheetIdx: number,
  targetSheetIdx: number,
  row0: number,
  col0: number
): string {
  const addr = cellName(row0, col0)
  if (targetSheetIdx === currentSheetIdx) {
    return addr
  }
  const name = sheets[targetSheetIdx]?.name ?? `Sheet${targetSheetIdx + 1}`
  return /[\s'!]/.test(name) ? `'${name.replaceAll("'", "''")}'!${addr}` : `${name}!${addr}`
}

function formatRangeAddr(
  sheets: readonly XlsxRefInspectSheet[],
  currentSheetIdx: number,
  range: FormulaRange
): string {
  const start = formatRefAddr(sheets, currentSheetIdx, range.sheet, range.top, range.left)
  if (range.bottom === LAST_ROW) {
    const colPart = `${columnLetters(range.left)}:${columnLetters(range.right)}`
    if (range.sheet === currentSheetIdx) { return colPart }
    const name = sheets[range.sheet]?.name ?? `Sheet${range.sheet + 1}`
    return /[\s'!]/.test(name) ? `'${name.replaceAll("'", "''")}'!${colPart}` : `${name}!${colPart}`
  }
  return `${start}:${cellName(range.bottom, range.right)}`
}

function isStringNode(node: FormulaNode): boolean {
  return node.kind === 'value' && typeof node.value === 'string'
}

const TEXT_OK_FUNCTIONS = new Set([
  'COUNTA', 'CONCAT', 'CONCATENATE', 'TEXTJOIN', 'LEFT', 'RIGHT', 'MID', 'LEN', 'TRIM',
  'UPPER', 'LOWER', 'SUBSTITUTE', 'FIND', 'SEARCH', 'VALUE', 'TEXT',
  'ISBLANK', 'ISNUMBER', 'ISTEXT', 'ISERROR', 'ISNA', 'ROW', 'COLUMN', 'ROWS', 'COLUMNS'
])
const LOOKUP_FUNCTIONS = new Set(['VLOOKUP', 'HLOOKUP', 'XLOOKUP', 'INDEX', 'MATCH'])

function collectAstRefs(node: FormulaNode, context: RefContext, out: CollectedRef[]): void {
  switch (node.kind) {
    case 'value':
    case 'error':
    case 'omitted':
      return
    case 'range':
      out.push({ range: node, context })
      return
    case 'plus':
    case 'negate':
    case 'percent':
      collectAstRefs(node.operand, 'numeric', out)
      return
    case 'binary': {
      const childCtx: RefContext =
        node.operator === '&' ||
        ((node.operator === '=' || node.operator === '<>') &&
          (isStringNode(node.left) || isStringNode(node.right)))
          ? 'text_ok'
          : 'numeric'
      collectAstRefs(node.left, childCtx, out)
      collectAstRefs(node.right, childCtx, out)
      return
    }
    case 'call': {
      const { name, args, passthrough } = node
      if (passthrough) {
        args.forEach((arg) => collectAstRefs(arg, 'text_ok', out))
      } else if (name === 'SUMIF' || name === 'AVERAGEIF') {
        args.forEach((arg, idx) => collectAstRefs(arg, idx === 2 ? 'numeric' : 'criteria', out))
      } else if (name === 'SUMIFS' || name === 'AVERAGEIFS' || name === 'MAXIFS' || name === 'MINIFS') {
        args.forEach((arg, idx) => collectAstRefs(arg, idx === 0 ? 'numeric' : 'criteria', out))
      } else if (name === 'COUNTIF' || name === 'COUNTIFS' || name === 'COUNTBLANK') {
        args.forEach((arg) => collectAstRefs(arg, 'criteria', out))
      } else if (TEXT_OK_FUNCTIONS.has(name)) {
        args.forEach((arg) => collectAstRefs(arg, 'text_ok', out))
      } else if (LOOKUP_FUNCTIONS.has(name)) {
        args.forEach((arg, idx) =>
          collectAstRefs(arg, idx === 0 && name !== 'INDEX' ? 'text_ok' : 'criteria', out)
        )
      } else if (name === 'IF' || name === 'IFERROR' || name === 'IFNA') {
        args.forEach((arg, idx) =>
          collectAstRefs(arg, idx === 0 && name === 'IF' ? 'text_ok' : context, out)
        )
      } else if (name === 'IFS') {
        args.forEach((arg, idx) => collectAstRefs(arg, idx % 2 === 0 ? 'text_ok' : context, out))
      } else if (name === 'SWITCH') {
        args.forEach((arg, idx) =>
          collectAstRefs(arg, idx === 0 || (idx % 2 === 1 && idx + 1 < args.length) ? 'text_ok' : context, out)
        )
      } else if (name === 'CHOOSE') {
        args.forEach((arg, idx) => collectAstRefs(arg, idx === 0 ? 'numeric' : context, out))
      } else {
        args.forEach((arg) => collectAstRefs(arg, 'numeric', out))
      }
    }
  }
}

/**
 * Inspects one formula cell's references and returns concise factual annotations (e.g. `B4=128 (row 4: Item B)`,
 * `B5=(empty)`, `B2="TBD" (text)`). In `write` mode checks empty/text references; in `read` mode also reports
 * single-cell references pointing to another row whose row label differs from the current row.
 */
export function inspectFormulaReferences(args: {
  sheets: readonly XlsxRefInspectSheet[]
  sheetIndex: number
  row: number
  col: number
  formulaText: string
  mode: 'read' | 'write'
  maxItems?: number
}): string[] {
  const { sheets, sheetIndex, row, col, mode } = args
  const maxItems = args.maxItems ?? MAX_ROW_ANNOTATIONS
  const cleanFormula = args.formulaText.trim()
  if (!cleanFormula) {
    return []
  }
  const sheetNames = sheets.map((s) => s.name)
  const collected: CollectedRef[] = []
  try {
    const parsed = parseFormula(`=${cleanFormula}`, {
      sheet: sheetIndex,
      sheetNames,
      cell: cellName(row, col)
    })
    collectAstRefs(parsed.node, 'numeric', collected)
  } catch {
    for (const range of collectFallbackFormulaRanges(cleanFormula, sheetIndex, sheetNames)) {
      collected.push({ range, context: 'text_ok' })
    }
  }
  if (collected.length === 0) {
    return []
  }

  const currentSheet = sheets[sheetIndex]!
  const curLabel = currentSheet.getRowLabel(row)
  const curNorm = normalizeLabel(curLabel)
  const isSummaryRow = curLabel.length > 0 && SUMMARY_ROW_LABEL_RE.test(curLabel.trim())
  const distinctSingleRows = new Set(
    collected
      .filter((c) => isSingleCell(c.range))
      .map((c) => `${c.range.sheet}:${c.range.top}`)
  )
  const skipCrossRowCheck = mode !== 'read' || !curNorm || (isSummaryRow && distinctSingleRows.size >= 2)

  const notes = new Map<string, string>()
  const putNote = (key: string, text: string): void => {
    if (!notes.has(key) && notes.size < maxItems) {
      notes.set(key, text)
    }
  }

  for (const { range, context } of collected) {
    const targetSheet = sheets[range.sheet]
    if (!targetSheet) { continue }
    if (isSingleCell(range)) {
      const addr = formatRefAddr(sheets, sheetIndex, range.sheet, range.top, range.left)
      const cell = targetSheet.getCell(range.top, range.left)
      const isBlank = !cell || cell.kind === 'blank'
      const isText = Boolean(cell && (cell.kind === 'text' || cell.isTextValue) && cell.displayText.trim().length > 0)
      const refLabel = targetSheet.getRowLabel(range.top)
      const differentRow = range.sheet !== sheetIndex || range.top !== row
      const labelMismatch = !skipCrossRowCheck && differentRow && normalizeLabel(refLabel) !== curNorm
      const rowSuffix = labelMismatch
        ? refLabel
          ? ` (row ${range.top + 1}: ${truncateText(refLabel, 24)})`
          : ` (row ${range.top + 1})`
        : ''

      if (isBlank) {
        putNote(addr, `${addr}=(empty)${rowSuffix}`)
      } else if (isText && context === 'numeric') {
        putNote(addr, `${addr}="${truncateText(cell!.displayText, 24)}" (text)${rowSuffix}`)
      } else if (labelMismatch) {
        const valShown = isText
          ? `"${truncateText(cell!.displayText, 24)}"`
          : cell!.displayText
            ? truncateText(cell!.displayText, 32)
            : '[uncalculated]'
        putNote(addr, `${addr}=${valShown}${rowSuffix}`)
      }
      continue
    }

    if (context === 'criteria') { continue }
    const isFullCol = range.bottom === LAST_ROW
    const skipRows = targetSheet.firstDataRow ?? (targetSheet.hasHeader !== false ? 1 : 0)
    const top = isFullCol && range.top === 0 ? skipRows : range.top
    const bottom = isFullCol
      ? Math.min(range.bottom, targetSheet.rowCount - 1)
      : range.bottom
    const right = Math.min(range.right, Math.max(range.left, targetSheet.colCount - 1))
    const totalCells = Math.max(0, bottom - top + 1) * Math.max(0, right - range.left + 1)
    if (totalCells === 0) {
      if (isFullCol) {
        const rAddr = formatRangeAddr(sheets, sheetIndex, range)
        putNote(rAddr, `${rAddr}=(all empty)`)
      }
      continue
    }

    let scanned = 0
    let nonEmptyCount = 0
    const emptyAddrs: string[] = []
    const textEntries: { addr: string; text: string }[] = []
    for (let r = top; r <= bottom && scanned < MAX_SCAN_RANGE_CELLS; r += 1) {
      for (let c = range.left; c <= right && scanned < MAX_SCAN_RANGE_CELLS; c += 1) {
        scanned += 1
        const cell = targetSheet.getCell(r, c)
        if (!cell || cell.kind === 'blank') {
          if (emptyAddrs.length < MAX_RANGE_SAMPLE_ITEMS) {
            emptyAddrs.push(formatRefAddr(sheets, sheetIndex, range.sheet, r, c))
          }
        } else {
          nonEmptyCount += 1
          if (
            context === 'numeric' &&
            (cell.kind === 'text' || cell.isTextValue) &&
            cell.displayText.trim().length > 0 &&
            textEntries.length < MAX_RANGE_SAMPLE_ITEMS
          ) {
            textEntries.push({
              addr: formatRefAddr(sheets, sheetIndex, range.sheet, r, c),
              text: truncateText(cell.displayText, 20)
            })
          }
        }
      }
    }
    if (nonEmptyCount === 0 && scanned === totalCells) {
      const rAddr = formatRangeAddr(sheets, sheetIndex, range)
      putNote(rAddr, `${rAddr}=(all empty)`)
    } else {
      if (!isFullCol && totalCells <= MAX_EMPTY_SCAN_RANGE_CELLS) {
        for (const addr of emptyAddrs) {
          putNote(addr, `${addr}=(empty)`)
        }
      }
      for (const entry of textEntries) {
        putNote(entry.addr, `${entry.addr}="${entry.text}" (text)`)
      }
    }
  }
  return [...notes.values()]
}
