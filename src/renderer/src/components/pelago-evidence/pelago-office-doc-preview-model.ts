// Pure DOCX block and PPTX slide parsers for Pelago built-in read-only Office viewers.
export type OfficeDocBlock =
  | { kind: 'paragraph'; lineNumber: number; text: string }
  | {
      kind: 'table'
      startLine: number
      endLine: number
      rows: { lineNumber: number; cells: string[] }[]
    }

export type OfficeSlidePreview = {
  slideNumber: number
  headerLine: number
  blocks: OfficeDocBlock[]
}

const MAX_PREVIEW_COLS = 40
const MAX_PREVIEW_DOC_LINES = 1_500
const MAX_EXPANDED_DOC_LINES = 10_000
const REVEAL_LINE_MARGIN = 100
export const MAX_PREVIEW_ROWS_PER_SHEET = 500
const MAX_EXPANDED_PREVIEW_ROWS_PER_SHEET = 5_000
export const REVEAL_ROW_MARGIN = 50

export type OfficeSheetParseOptions = {
  revealRowNumber?: number | null
  revealLineNumber?: number | null
}

export function resolveSheetRowCap(options?: OfficeSheetParseOptions): number {
  const target = Math.max(options?.revealRowNumber ?? 0, options?.revealLineNumber ?? 0)
  if (target <= MAX_PREVIEW_ROWS_PER_SHEET) {
    return MAX_PREVIEW_ROWS_PER_SHEET
  }
  return Math.min(MAX_EXPANDED_PREVIEW_ROWS_PER_SHEET, target + REVEAL_ROW_MARGIN)
}

export function isInsideFarRevealWindow(
  rowNumber: number,
  lineNumber: number,
  options?: OfficeSheetParseOptions
): boolean {
  const revealRow = options?.revealRowNumber
  if (typeof revealRow === 'number' && revealRow > MAX_EXPANDED_PREVIEW_ROWS_PER_SHEET) {
    if (Math.abs(rowNumber - revealRow) <= REVEAL_ROW_MARGIN) {
      return true
    }
  }
  const revealLine = options?.revealLineNumber
  if (typeof revealLine === 'number' && revealLine > MAX_EXPANDED_PREVIEW_ROWS_PER_SHEET) {
    if (Math.abs(lineNumber - revealLine) <= REVEAL_ROW_MARGIN) {
      return true
    }
  }
  return false
}

export function needsFarSheetRevealScan(options?: OfficeSheetParseOptions): boolean {
  return (
    Math.max(options?.revealRowNumber ?? 0, options?.revealLineNumber ?? 0) >
    MAX_EXPANDED_PREVIEW_ROWS_PER_SHEET
  )
}

export type OfficeDocParseOptions = {
  revealLineNumber?: number | null
  revealPageNumber?: number | null
}

function resolveDocLineCap(revealLineNumber?: number | null): number {
  const target = typeof revealLineNumber === 'number' ? revealLineNumber : 0
  if (target <= MAX_PREVIEW_DOC_LINES) {
    return MAX_PREVIEW_DOC_LINES
  }
  return Math.min(MAX_EXPANDED_DOC_LINES, target + REVEAL_LINE_MARGIN)
}

function isConsistentTabularBlock(rows: readonly { cells: string[] }[]): boolean {
  if (rows.length === 0) {
    return false
  }
  if (rows.length === 1) {
    // Never misclassify a single-tab narrative paragraph (only 2 parts) as a table; require >= 3 tab-separated columns.
    return rows[0]!.cells.length >= 3
  }
  const counts = rows.map((r) => r.cells.length)
  const minCols = Math.min(...counts)
  const maxCols = Math.max(...counts)
  return minCols >= 2 && maxCols - minCols <= 2
}

function groupLinesToDocBlocks(
  entries: readonly { lineNumber: number; text: string }[]
): OfficeDocBlock[] {
  const blocks: OfficeDocBlock[] = []
  let tableRows: { lineNumber: number; text: string; cells: string[] }[] = []
  const flushTable = () => {
    if (tableRows.length === 0) {
      return
    }
    if (isConsistentTabularBlock(tableRows)) {
      blocks.push({
        kind: 'table',
        startLine: tableRows[0]!.lineNumber,
        endLine: tableRows.at(-1)!.lineNumber,
        rows: tableRows.map(({ lineNumber, cells }) => ({ lineNumber, cells }))
      })
    } else {
      for (const row of tableRows) {
        blocks.push({ kind: 'paragraph', lineNumber: row.lineNumber, text: row.text })
      }
    }
    tableRows = []
  }

  for (const entry of entries) {
    if (!entry.text.trim()) {
      flushTable()
      continue
    }
    if (entry.text.includes('\t')) {
      tableRows.push({
        lineNumber: entry.lineNumber,
        text: entry.text,
        cells: entry.text.split('\t').slice(0, MAX_PREVIEW_COLS)
      })
    } else {
      flushTable()
      blocks.push({ kind: 'paragraph', lineNumber: entry.lineNumber, text: entry.text })
    }
  }
  flushTable()
  return blocks
}

export function parseDocxBlocksForPreview(
  text: string,
  options?: OfficeDocParseOptions
): {
  blocks: OfficeDocBlock[]
  truncated: boolean
} {
  const rawLines = text.split('\n')
  const lineCap = resolveDocLineCap(options?.revealLineNumber)
  const truncated = rawLines.length > lineCap
  const entries = rawLines
    .slice(0, lineCap)
    .map((line, idx) => ({ lineNumber: idx + 1, text: line }))
  const revealLine = options?.revealLineNumber
  if (typeof revealLine === 'number' && revealLine > lineCap && revealLine <= rawLines.length) {
    const startIdx = Math.max(lineCap, revealLine - 1 - REVEAL_LINE_MARGIN)
    const endIdx = Math.min(rawLines.length, revealLine + REVEAL_LINE_MARGIN)
    for (let idx = startIdx; idx < endIdx; idx += 1) {
      entries.push({ lineNumber: idx + 1, text: rawLines[idx]! })
    }
  }
  return { blocks: groupLinesToDocBlocks(entries), truncated }
}

export function parsePptxSlidesForPreview(
  text: string,
  options?: OfficeDocParseOptions
): {
  slides: OfficeSlidePreview[]
  truncated: boolean
} {
  const rawLines = text.split('\n')
  const baseLineCap = resolveDocLineCap(options?.revealLineNumber)
  const revealPage =
    typeof options?.revealPageNumber === 'number' && options.revealPageNumber > 0
      ? options.revealPageNumber
      : null
  let effectiveLimit = Math.min(rawLines.length, baseLineCap)
  if (revealPage !== null && effectiveLimit < rawLines.length) {
    const hardLimit = Math.min(rawLines.length, MAX_EXPANDED_DOC_LINES)
    let seenTargetSlide = false
    for (let i = 0; i < hardLimit; i += 1) {
      const m = /^--- Slide (\d+) ---$/.exec(rawLines[i]!)
      if (m) {
        const num = Number.parseInt(m[1]!, 10)
        if (num === revealPage) {
          seenTargetSlide = true
        } else if (seenTargetSlide) {
          effectiveLimit = Math.max(effectiveLimit, i)
          break
        }
      }
      if (seenTargetSlide && i + 1 === hardLimit) {
        effectiveLimit = hardLimit
      }
    }
  }
  const truncated = rawLines.length > effectiveLimit
  const slides: {
    slideNumber: number
    headerLine: number
    lines: { lineNumber: number; text: string }[]
  }[] = []
  let current: (typeof slides)[number] | null = null

  for (let i = 0; i < effectiveLimit; i += 1) {
    const line = rawLines[i]!
    const lineNumber = i + 1
    const match = /^--- Slide (\d+) ---$/.exec(line)
    if (match) {
      current = {
        slideNumber: Number.parseInt(match[1]!, 10) || slides.length + 1,
        headerLine: lineNumber,
        lines: []
      }
      slides.push(current)
      continue
    }
    if (!current) {
      if (!line.trim()) {
        continue
      }
      current = { slideNumber: 0, headerLine: lineNumber, lines: [] }
      slides.push(current)
    }
    if (line.trim()) {
      current.lines.push({ lineNumber, text: line })
    }
  }

  return {
    slides: slides.map((s) => ({
      slideNumber: s.slideNumber,
      headerLine: s.headerLine,
      blocks: groupLinesToDocBlocks(s.lines)
    })),
    truncated
  }
}
