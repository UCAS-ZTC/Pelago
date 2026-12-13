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

function groupLinesToDocBlocks(
  entries: readonly { lineNumber: number; text: string }[]
): OfficeDocBlock[] {
  const blocks: OfficeDocBlock[] = []
  let tableRows: { lineNumber: number; cells: string[] }[] = []
  const flushTable = () => {
    if (tableRows.length === 0) {
      return
    }
    blocks.push({
      kind: 'table',
      startLine: tableRows[0]!.lineNumber,
      endLine: tableRows.at(-1)!.lineNumber,
      rows: tableRows
    })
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

export function parseDocxBlocksForPreview(text: string): {
  blocks: OfficeDocBlock[]
  truncated: boolean
} {
  const rawLines = text.split('\n')
  const truncated = rawLines.length > MAX_PREVIEW_DOC_LINES
  const entries = rawLines
    .slice(0, MAX_PREVIEW_DOC_LINES)
    .map((line, idx) => ({ lineNumber: idx + 1, text: line }))
  return { blocks: groupLinesToDocBlocks(entries), truncated }
}

export function parsePptxSlidesForPreview(text: string): {
  slides: OfficeSlidePreview[]
  truncated: boolean
} {
  const rawLines = text.split('\n')
  const truncated = rawLines.length > MAX_PREVIEW_DOC_LINES
  const slides: {
    slideNumber: number
    headerLine: number
    lines: { lineNumber: number; text: string }[]
  }[] = []
  let current: (typeof slides)[number] | null = null

  for (let i = 0; i < Math.min(rawLines.length, MAX_PREVIEW_DOC_LINES); i += 1) {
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
