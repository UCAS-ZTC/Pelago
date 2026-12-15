// Pure RFC 4180 CSV/TSV cell offset indexer + PDF/tabular grounding span annotator.
import type {
  PelagoArtifactSource,
  PelagoGroundingSpan
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PPTX_MEDIA_TYPE, XLSX_MEDIA_TYPE } from './pelago-ooxml-source-parser'
import {
  indexPdfPageRangesFromText,
  resolvePageNumberForLine,
  resolvePageNumberForOffset,
  type DocumentPageLineRange,
  type DocumentPageRange
} from './pelago-pdf-page-ranges'

export {
  indexPdfPageRangesFromText,
  resolvePageNumberForLine,
  resolvePageNumberForOffset,
  type DocumentPageLineRange,
  type DocumentPageRange
}

const MAX_TABULAR_ROWS = 5_000
const MAX_TABULAR_COLS = 100

export type TabularCellRange = {
  charStart: number
  charEnd: number
  rowNumber: number
  columnName: string
}

function skipRemainderOfTabularRecord(text: string, startIdx: number): number {
  let i = startIdx
  const len = text.length
  let inQuotes = false
  while (i < len) {
    const ch = text[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && text[i + 1] === '"') {
          i += 2
          continue
        }
        inQuotes = false
      }
      i += 1
      continue
    }
    if (ch === '"') {
      inQuotes = true
      i += 1
      continue
    }
    if (ch === '\r') {
      i += 1
      if (i < len && text[i] === '\n') {
        i += 1
      }
      return i
    }
    if (ch === '\n') {
      return i + 1
    }
    i += 1
  }
  return len
}

/** Parses RFC 4180 CSV/TSV preserving verbatim text while indexing exact cell character spans with row & header names. */
export function buildTabularCellIndex(text: string, delimiter: ',' | '\t'): TabularCellRange[] {
  const index: TabularCellRange[] = []
  let headers: string[] | null = null
  let i = text.startsWith('\uFEFF') ? 1 : 0
  const len = text.length
  let rowNumber = 1
  let indexedRows = 0

  while (i < len && indexedRows < MAX_TABULAR_ROWS) {
    const cells: { start: number; end: number; headerText?: string }[] = []
    const isHeaderRow = headers === null
    let rowHasContent = false
    let rowEnded = false

    while (i <= len && !rowEnded && cells.length < MAX_TABULAR_COLS) {
      const start = i
      if (i < len && text[i] === '"') {
        i += 1
        const parts: string[] | null = isHeaderRow ? [] : null
        let segStart = i
        while (i < len) {
          if (text[i] === '"') {
            if (i + 1 < len && text[i + 1] === '"') {
              if (parts) {
                parts.push(text.slice(segStart, i), '"')
              }
              rowHasContent = true
              i += 2
              segStart = i
              continue
            }
            if (parts) {
              parts.push(text.slice(segStart, i))
            }
            if (i > segStart) {
              rowHasContent = true
            }
            i += 1
            break
          }
          i += 1
        }
        const end = i
        while (i < len && text[i] !== delimiter && text[i] !== '\n' && text[i] !== '\r') {
          i += 1
        }
        const headerText = parts ? parts.join('').replace(/\s+/g, ' ').trim() : undefined
        if (headerText) {
          rowHasContent = true
        }
        cells.push({ start, end, headerText })
      } else {
        while (i < len && text[i] !== delimiter && text[i] !== '\n' && text[i] !== '\r') {
          i += 1
        }
        const end = i
        const rawSlice = text.slice(start, end)
        if (!rowHasContent && rawSlice.trim().length > 0) {
          rowHasContent = true
        }
        cells.push({
          start,
          end,
          ...(isHeaderRow ? { headerText: rawSlice.replace(/\s+/g, ' ').trim() } : {})
        })
      }

      if (i < len && text[i] === delimiter) {
        i += 1
      } else {
        if (i < len && text[i] === '\r') {
          i += 1
        }
        if (i < len && text[i] === '\n') {
          i += 1
        }
        rowEnded = true
      }
    }

    // Fast-forward columns beyond MAX_TABULAR_COLS so wide rows never split into bogus extra rows.
    if (!rowEnded && i < len) {
      i = skipRemainderOfTabularRecord(text, i)
    }

    if (rowHasContent) {
      if (headers === null) {
        headers = cells.map((c, idx) => (c.headerText ?? '').slice(0, 64) || `col_${idx + 1}`)
      }
      for (let col = 0; col < cells.length; col += 1) {
        const cell = cells[col]!
        if (cell.end > cell.start) {
          index.push({
            charStart: cell.start,
            charEnd: cell.end,
            rowNumber,
            columnName: headers[col] ?? `col_${col + 1}`
          })
        }
      }
      indexedRows += 1
    }
    rowNumber += 1
    if (i >= len) {
      break
    }
  }

  return index
}

/** Finds the CSV/TSV cell covering `charStart`, returning `columnName` only when `charEnd` stays within that cell. */
export function resolveTabularCellForOffset(
  cellIndex: readonly TabularCellRange[] | undefined,
  charStart: number | null,
  charEnd: number | null = null
): { rowNumber: number; columnName?: string } | null {
  if (!cellIndex || cellIndex.length === 0 || charStart === null) {
    return null
  }
  let lo = 0
  let hi = cellIndex.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const cell = cellIndex[mid]!
    if (charStart < cell.charStart) {
      hi = mid - 1
    } else if (charStart >= cell.charEnd) {
      lo = mid + 1
    } else {
      const fitsSingleColumn = charEnd === null || charEnd <= cell.charEnd
      return {
        rowNumber: cell.rowNumber,
        ...(fitsSingleColumn ? { columnName: cell.columnName } : {})
      }
    }
  }
  return null
}

/** Indexes `=== Sheet: <name> ===` TSV blocks emitted by the pure-TS XLSX parser with sheet-qualified headers. */
export function buildXlsxCellIndex(text: string): TabularCellRange[] {
  const index: TabularCellRange[] = []
  let offset = 0
  let sheetName = 'Sheet1'
  let headers: string[] | null = null
  let rowNumber = 0
  for (const line of text.split('\n')) {
    const lineEnd = offset + line.length
    const headerMatch = /^=== Sheet: (.+) ===$/.exec(line)
    if (headerMatch) {
      sheetName = headerMatch[1]!.trim().slice(0, 32) || 'Sheet'
      headers = null
      rowNumber = 0
    } else {
      rowNumber += 1
      if (line.trim().length > 0) {
        const parts = line.split('\t')
        if (headers === null) {
          headers = parts.map((p, idx) => p.trim().slice(0, 32) || `col_${idx + 1}`)
        }
        let colOffset = offset
        for (let col = 0; col < parts.length; col += 1) {
          const part = parts[col]!
          if (part.length > 0) {
            index.push({
              charStart: colOffset,
              charEnd: colOffset + part.length,
              rowNumber,
              columnName: `${sheetName} · ${headers[col] ?? `col_${col + 1}`}`
            })
          }
          colOffset += part.length + 1
        }
      }
    }
    offset = lineEnd + 1
  }
  return index
}

/** Annotates resolved spans with PDF `pageNumber` or CSV/TSV/XLSX `rowNumber` + `columnName` using scrubbed offsets. */
export function annotateSpansWithDocumentLocations(
  spans: readonly PelagoGroundingSpan[],
  source: PelagoArtifactSource,
  scrubbedText: string,
  pageLineRanges?: readonly DocumentPageLineRange[]
): PelagoGroundingSpan[] {
  const isPagedDoc = source.mediaType === 'application/pdf' || source.mediaType === PPTX_MEDIA_TYPE
  const useLineRanges = isPagedDoc && Boolean(pageLineRanges && pageLineRanges.length > 0)
  const pageRanges =
    source.mediaType === 'application/pdf' && !useLineRanges
      ? indexPdfPageRangesFromText(scrubbedText, source.pageCount)
      : undefined
  const cellIndex =
    source.mediaType === 'text/csv'
      ? buildTabularCellIndex(scrubbedText, ',')
      : source.mediaType === 'text/tab-separated-values'
        ? buildTabularCellIndex(scrubbedText, '\t')
        : source.mediaType === XLSX_MEDIA_TYPE
          ? buildXlsxCellIndex(scrubbedText)
          : undefined
  if (!useLineRanges && !pageRanges?.length && !cellIndex?.length) {
    return [...spans]
  }
  return spans.map((span) => {
    if (span.alignmentStatus === 'ungrounded' || span.charStart === null) {
      return span
    }
    const pageNumber = useLineRanges
      ? resolvePageNumberForLine(pageLineRanges, span.lineStart)
      : resolvePageNumberForOffset(pageRanges, span.charStart)
    const cell = resolveTabularCellForOffset(cellIndex, span.charStart, span.charEnd)
    if (pageNumber === null && cell === null) {
      return span
    }
    return {
      ...span,
      ...(pageNumber !== null ? { pageNumber } : {}),
      ...(cell
        ? { rowNumber: cell.rowNumber, ...(cell.columnName ? { columnName: cell.columnName } : {}) }
        : {})
    }
  })
}
