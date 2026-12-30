// Compact long-document structure maps (PDF/DOCX/XLSX/PPTX) & OCR page-block merging for Pelago Grounding.
import { clampUtf8TextPrefix } from '../../shared/text/utf8-byte-limits'
import type { PelagoExtractionMethod } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PdfOutlineItem, PdfPageLineRange } from '../google/google-pdf-text-worker-protocol'
import {
  formatDocxLayoutSummary,
  formatDocxPageSummary,
  formatDocxPicturesLine,
  formatDocxStatsLine,
  type DocxMetrics
} from './pelago-docx-format'
import { formatXlsxSheetExtrasLines, type XlsxExtractedChart } from './pelago-xlsx-sheet-extras'
import {
  formatPptxSlideExtras,
  type PptxChartSummary,
  type PptxPictureSummary,
  type PptxTableSummary
} from './pelago-pptx-slide-scan'

export type DocxHeadingEntry = {
  level: number
  line: number
  text: string
}

export type XlsxSheetSummary = {
  name: string
  rows: number
  cols: number
  headers: string[]
  merges?: readonly string[]
  totalMerges?: number
  autoFilter?: string
  frozenRows?: number
  frozenCols?: number
  charts?: readonly XlsxExtractedChart[]
}

export type PptxSlideSummary = {
  slide: number
  title: string
  pictures?: readonly PptxPictureSummary[]
  tables?: readonly PptxTableSummary[]
  charts?: readonly PptxChartSummary[]
  hasNotes?: boolean
}

const PAGE_MARKER_RE = /^---\s*Page\s+(\d+)\s*---$/

function countNewlines(text: string): number {
  let count = 0
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      count += 1
    }
  }
  return count
}

/** Splits extracted `--- Page N ---` PDF text into a map of pageNumber -> trimmed body text. */
export function splitPdfTextByPage(text: string): Map<number, string> {
  const byPage = new Map<number, string>()
  if (!text) {
    return byPage
  }
  const lines = text.split('\n')
  let activePage: number | null = null
  let buf: string[] = []
  const flush = (): void => {
    if (activePage !== null) {
      byPage.set(activePage, buf.join('\n').trim())
    }
  }
  for (const line of lines) {
    const m = PAGE_MARKER_RE.exec(line)
    if (m) {
      flush()
      activePage = Number.parseInt(m[1]!, 10)
      buf = []
    } else if (activePage !== null) {
      buf.push(line)
    }
  }
  flush()
  return byPage
}

/** Rebuilds canonical `--- Page N ---` PDF text + exact 1-based `pageLineRanges` after merging OCR pages. */
export function mergePdfPagesWithOcr(args: {
  baseByPage: ReadonlyMap<number, string>
  ocrByPage: ReadonlyMap<number, string>
  pageOrder: readonly number[]
  maxTextBytes: number
}): { text: string; pageLineRanges: PdfPageLineRange[]; truncated: boolean } {
  const blocks: string[] = []
  const pageLineRanges: PdfPageLineRange[] = []
  let usedBytes = 0
  let currentLine = 1
  let truncated = false

  for (const pageNum of args.pageOrder) {
    const sep = blocks.length > 0 ? '\n\n' : ''
    const sepBytes = Buffer.byteLength(sep, 'utf8')
    const remaining = args.maxTextBytes - usedBytes - sepBytes
    if (remaining <= 0) {
      truncated = true
      break
    }
    const header = `--- Page ${pageNum} ---\n`
    if (Buffer.byteLength(header, 'utf8') >= remaining) {
      truncated = true
      break
    }
    const body = (args.ocrByPage.get(pageNum) ?? args.baseByPage.get(pageNum) ?? '').trim()
    let block = `${header}${body}`
    let blockTruncated = false
    if (Buffer.byteLength(block, 'utf8') > remaining) {
      block = clampUtf8TextPrefix(block, remaining)
      blockTruncated = true
      truncated = true
    }
    if (sep) {
      currentLine += 2
    }
    const lineStart = currentLine
    const lineEnd = lineStart + countNewlines(block)
    blocks.push(block)
    pageLineRanges.push({ page: pageNum, lineStart, lineEnd })
    currentLine = lineEnd
    usedBytes += sepBytes + Buffer.byteLength(block, 'utf8')
    if (blockTruncated) {
      break
    }
  }
  return { text: blocks.join('\n\n'), pageLineRanges, truncated }
}

/** Formats a lightweight PDF Document Map (page count, OCR notice, outline or per-page heading previews). */
export function formatPdfDocumentMap(args: {
  label: string
  totalPages: number
  includedPages: readonly number[]
  extractionMethod: PelagoExtractionMethod
  ocrModel?: string
  ocrPages?: readonly number[]
  ocrCapNotice?: string
  outline?: readonly PdfOutlineItem[]
  textByPage?: ReadonlyMap<number, string>
}): string {
  const rangeDesc =
    args.includedPages.length > 0
      ? `pages ${args.includedPages[0]}-${args.includedPages.at(-1)}`
      : '0 pages'
  const methodDesc =
    args.extractionMethod === 'vision_ocr'
      ? `Vision OCR (${args.ocrModel ?? 'vision model'}, ${args.ocrPages?.length ?? 0} page(s))`
      : args.extractionMethod === 'mixed'
        ? `Text layer + Vision OCR (${args.ocrModel ?? 'vision model'}, OCR pages: ${(args.ocrPages ?? []).join(', ')})`
        : 'Native text layer'
  const lines = [
    `[Document Map · PDF] ${args.label} — ${args.totalPages} total page(s) (showing ${rangeDesc}) | Extraction: ${methodDesc}`
  ]
  if (args.ocrCapNotice) {
    lines.push(`Notice: ${args.ocrCapNotice}`)
  }
  if (args.outline && args.outline.length > 0) {
    lines.push('Table of Contents:')
    for (const item of args.outline.slice(0, 40)) {
      const indent = '  '.repeat(Math.max(0, Math.min(3, item.level - 1)))
      lines.push(`${indent}- ${item.title} (P.${item.page})`)
    }
    if (args.outline.length > 40) {
      lines.push(`  … (${args.outline.length - 40} more bookmark(s))`)
    }
  } else if (args.textByPage && args.textByPage.size > 1) {
    lines.push('Page Index:')
    let listed = 0
    for (const [page, body] of args.textByPage) {
      const firstLine =
        body
          .split('\n')
          .map((l) => l.trim())
          .find((l) => l.length > 0)
          ?.slice(0, 90) ?? '(empty / image)'
      lines.push(`- P.${page}: ${firstLine}`)
      listed += 1
      if (listed >= 30) {
        if (args.textByPage.size > listed) {
          lines.push(`  … (${args.textByPage.size - listed} more loaded page(s))`)
        }
        break
      }
    }
  }
  if (args.totalPages > 1) {
    lines.push(
      'Navigation tip: Call read_file with start_page and end_page (e.g. start_page: 5, end_page: 10) to read any middle section cleanly without truncation.'
    )
  }
  return lines.join('\n')
}

/** Formats a lightweight XLSX Workbook Map listing every sheet, dimensions, and header row columns. */
export function formatXlsxDocumentMap(args: {
  label: string
  sheets: readonly XlsxSheetSummary[]
  activeSheet?: string
}): string {
  const scope = args.activeSheet ? `filtered to sheet "${args.activeSheet}"` : 'all sheets'
  const lines = [
    `[Document Map · XLSX] ${args.label} — ${args.sheets.length} worksheet(s) (${scope})`
  ]
  for (let i = 0; i < args.sheets.length; i += 1) {
    const s = args.sheets[i]!
    const colPreview = s.headers.length > 0 ? ` | Headers: ${s.headers.slice(0, 8).join(', ')}` : ''
    lines.push(`- Sheet ${i + 1}: "${s.name}" (${s.rows} row(s) × ${s.cols} col(s))${colPreview}`)
    lines.push(...formatXlsxSheetExtrasLines(s))
  }
  if (args.sheets.length > 1 || args.sheets.some((s) => s.rows > 60)) {
    lines.push(
      'Navigation tip: Call read_file with sheet_name (and optional start_line / end_line) to inspect any specific worksheet without truncation.'
    )
  }
  return lines.join('\n')
}

/** Formats a lightweight DOCX Document Map listing page count, structure counts, and 1-based headings. */
export function formatDocxDocumentMap(args: {
  label: string
  totalLines: number
  headings: readonly DocxHeadingEntry[]
  metrics?: DocxMetrics
}): string {
  const layoutPart = args.metrics
    ? ` | Layout: ${formatDocxLayoutSummary(args.metrics.layout, args.metrics.images)}`
    : ''
  const lines = [
    `[Document Map · DOCX] ${args.label} — ${args.totalLines} extracted line(s)${layoutPart}`
  ]
  if (args.metrics) {
    const picturesLine = args.metrics.pictures?.length
      ? formatDocxPicturesLine(args.metrics.pictures)
      : ''
    if (picturesLine) {
      lines.push(picturesLine)
    }
    lines.push(
      `Pages: ${formatDocxPageSummary(args.metrics)}`,
      `Stats: ${formatDocxStatsLine(args.metrics)}`
    )
  }
  if (args.headings.length > 0) {
    lines.push('Headings:')
    for (const h of args.headings.slice(0, 40)) {
      const indent = '  '.repeat(Math.max(0, Math.min(3, h.level - 1)))
      lines.push(`${indent}- ${h.text.slice(0, 100)} (L${h.line})`)
    }
    if (args.headings.length > 40) {
      lines.push(`  … (${args.headings.length - 40} more heading(s))`)
    }
  }
  if (args.totalLines > 80) {
    lines.push(
      'Navigation tip: Call read_file with start_line and end_line to jump straight to any heading or middle section.'
    )
  }
  return lines.join('\n')
}

/** Formats a lightweight PPTX Deck Map listing slide count and each slide title. */
export function formatPptxDocumentMap(args: {
  label: string
  totalSlides: number
  slides: readonly PptxSlideSummary[]
  range?: { start: number; end: number }
}): string {
  const scope = args.range ? `showing slides ${args.range.start}-${args.range.end}` : 'all slides'
  const lines = [
    `[Document Map · PPTX] ${args.label} — ${args.totalSlides} slide(s) (${scope})`
  ]
  for (const s of args.slides.slice(0, 40)) {
    const extras = formatPptxSlideExtras(s)
    lines.push(`- Slide ${s.slide}: ${s.title || '(untitled slide)'}${extras ? ` | ${extras}` : ''}`)
  }
  if (args.slides.length > 40) {
    lines.push(`  … (${args.slides.length - 40} more slide(s))`)
  }
  if (args.totalSlides > 1) {
    lines.push(
      'Navigation tip: Call read_file with start_page and end_page to inspect specific slide ranges.'
    )
  }
  return lines.join('\n')
}
