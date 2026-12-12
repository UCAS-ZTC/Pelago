// Pure PDF page offset and line-range indexers extracted from pelago-tabular-source-parser.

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
