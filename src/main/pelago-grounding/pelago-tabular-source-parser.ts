// Pure offset indexers for PDF page ranges and RFC 4180 CSV/TSV cells + span annotator.
import type {
  PelagoArtifactSource,
  PelagoGroundingSpan
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'

const MAX_TABULAR_ROWS = 5_000
const MAX_TABULAR_COLS = 100

export type DocumentPageRange = {
  page: number
  charStart: number
  charEnd: number
}

export type DocumentPageLineRange = {
  page: number
  lineStart: number
  lineEnd: number
}

export type TabularCellRange = {
  charStart: number
  charEnd: number
  rowNumber: number
  columnName: string
}

export function indexPdfPageRangesFromText(
  text: string,
  maxPageCount?: number
): DocumentPageRange[] {
  const ranges: DocumentPageRange[] = []
  const re = /^--- Page (\d+) ---$/gm
  const markers: { page: number; start: number }[] = []
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const page = Number.parseInt(match[1]!, 10)
    if (!Number.isSafeInteger(page) || page < 1) {
      continue
    }
    if (maxPageCount !== undefined && page > maxPageCount) {
      continue
    }
    markers.push({ page, start: match.index })
  }
  for (let i = 0; i < markers.length; i += 1) {
    const cur = markers[i]!
    const nextStart = markers[i + 1]?.start ?? text.length
    ranges.push({ page: cur.page, charStart: cur.start, charEnd: nextStart })
  }
  return ranges
}

export function resolvePageNumberForOffset(
  pageRanges: readonly DocumentPageRange[] | undefined,
  charStart: number | null
): number | null {
  if (!pageRanges || pageRanges.length === 0 || charStart === null) {
    return null
  }
  let lo = 0
  let hi = pageRanges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const entry = pageRanges[mid]!
    if (charStart < entry.charStart) {
      hi = mid - 1
    } else if (charStart >= entry.charEnd) {
      lo = mid + 1
    } else {
      return entry.page
    }
  }
  return null
}

export function resolvePageNumberForLine(
  pageLineRanges: readonly DocumentPageLineRange[] | undefined,
  lineStart: number | null
): number | null {
  if (!pageLineRanges || pageLineRanges.length === 0 || lineStart === null) {
    return null
  }
  let lo = 0
  let hi = pageLineRanges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const entry = pageLineRanges[mid]!
    if (lineStart < entry.lineStart) {
      hi = mid - 1
    } else if (lineStart > entry.lineEnd) {
      lo = mid + 1
    } else {
      return entry.page
    }
  }
  return null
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

/** Annotates resolved spans with PDF `pageNumber` or CSV/TSV `rowNumber` + `columnName` using scrubbed offsets. */
export function annotateSpansWithDocumentLocations(
  spans: readonly PelagoGroundingSpan[],
  source: PelagoArtifactSource,
  scrubbedText: string,
  pageLineRanges?: readonly DocumentPageLineRange[]
): PelagoGroundingSpan[] {
  const useLineRanges =
    source.mediaType === 'application/pdf' && Boolean(pageLineRanges && pageLineRanges.length > 0)
  const pageRanges =
    source.mediaType === 'application/pdf' && !useLineRanges
      ? indexPdfPageRangesFromText(scrubbedText, source.pageCount)
      : undefined
  const cellIndex =
    source.mediaType === 'text/csv'
      ? buildTabularCellIndex(scrubbedText, ',')
      : source.mediaType === 'text/tab-separated-values'
        ? buildTabularCellIndex(scrubbedText, '\t')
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
