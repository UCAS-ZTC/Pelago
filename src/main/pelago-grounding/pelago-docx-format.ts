// Types and human-readable formatters for Word (.docx) page count and document structure stats.
import { formatDocxPicturesLine, type DocxPictureSummary } from './pelago-docx-picture-scan'

export { formatDocxPicturesLine, type DocxPictureSummary }

export type DocxPageCountInfo =
  | { kind: 'exact'; pages: number; source: 'word_app_xml' }
  | {
      kind: 'estimated'
      minPages: number
      maxPages: number
      paperName: string
      marginCm: number
      fontSizePt: number
      lineSpacingLabel: string
      lastPageFillPct: number
      estimatedPagesFloat: number
    }

export type DocxLayoutSummary = {
  paperName: string
  marginCm: number
  fontSizePt: number
  lineSpacingLabel: string
  spaceAfterPt: number
  firstLineIndentChars?: number
  align?: string
  headingAlign?: string
  headerText?: string
  footerText?: string
  hasPageNumbers: boolean
}

export type DocxMetrics = {
  paragraphs: number
  bodyWords: number
  cjkChars: number
  latinWords: number
  tables: number
  tableRows: number
  images: number
  pictures?: readonly DocxPictureSummary[]
  explicitPageBreaks: number
  layout: DocxLayoutSummary
  pages: DocxPageCountInfo
}

export function estimatedDocxPageCount(pages: DocxPageCountInfo): number {
  if (pages.kind === 'exact') {
    return Math.max(1, Math.round(pages.pages))
  }
  return Math.max(1, pages.minPages, Math.ceil(pages.estimatedPagesFloat - 1e-9))
}

export function formatDocxPageSummary(metrics: DocxMetrics): string {
  const p = metrics.pages
  if (p.kind === 'exact') {
    return `${p.pages} ${p.pages === 1 ? 'page' : 'pages'} (from Word docProps/app.xml)`
  }
  const countText =
    p.minPages === p.maxPages
      ? `~${p.minPages} ${p.minPages === 1 ? 'page' : 'pages'}`
      : `~${p.minPages}-${p.maxPages} pages`
  const usageText =
    p.estimatedPagesFloat <= 1
      ? `~${p.lastPageFillPct}% of page used`
      : p.minPages !== p.maxPages
        ? `~${p.estimatedPagesFloat.toFixed(1)} pages estimated`
        : `~${p.lastPageFillPct}% of last page used`
  const breaksPart =
    metrics.explicitPageBreaks > 0
      ? `, ${metrics.explicitPageBreaks} explicit page ${metrics.explicitPageBreaks === 1 ? 'break' : 'breaks'}`
      : ''
  return `${countText} (estimated from ${p.paperName}, margins ${p.marginCm}cm, ${p.fontSizePt}pt, ${p.lineSpacingLabel}${breaksPart}; ${usageText})`
}

export function formatDocxWordCount(metrics: DocxMetrics): string {
  if (metrics.cjkChars > 0 && metrics.latinWords > 0) {
    return `${metrics.bodyWords} words (${metrics.cjkChars} Chinese chars, ${metrics.latinWords} English/number words)`
  }
  if (metrics.cjkChars > 0) {
    return `${metrics.bodyWords} words (${metrics.cjkChars} Chinese chars)`
  }
  return `${metrics.bodyWords} ${metrics.bodyWords === 1 ? 'word' : 'words'}`
}

export function formatDocxStatsLine(metrics: DocxMetrics): string {
  const noun = (n: number, s: string) => `${n} ${s}${n === 1 ? '' : 's'}`
  return [
    noun(metrics.paragraphs, 'paragraph'),
    formatDocxWordCount(metrics),
    noun(metrics.tables, 'table'),
    noun(metrics.images, 'image'),
    noun(metrics.explicitPageBreaks, 'explicit page break')
  ].join(' | ')
}

/** One-line summary of Word body typography, margins, headers/footers, and image count for quick inspection. */
export function formatDocxLayoutSummary(layout: DocxLayoutSummary, images: number): string {
  const parts = [
    layout.paperName,
    `margins ${layout.marginCm}cm`,
    `body ${layout.fontSizePt}pt`,
    layout.lineSpacingLabel,
    `space after ${layout.spaceAfterPt}pt`
  ]
  if (layout.firstLineIndentChars && layout.firstLineIndentChars > 0) {
    parts.push(`first-line indent ${layout.firstLineIndentChars} chars`)
  }
  if (layout.align && layout.align !== 'left') {
    parts.push(`align ${layout.align}`)
  }
  if (layout.headingAlign === 'center') {
    parts.push('headings center')
  }
  const hfParts: string[] = []
  if (layout.headerText) {
    hfParts.push(`header "${layout.headerText}"`)
  }
  if (layout.footerText) {
    hfParts.push(`footer "${layout.footerText}"`)
  }
  if (layout.hasPageNumbers) {
    hfParts.push('page numbers')
  }
  parts.push(hfParts.length > 0 ? hfParts.join(', ') : 'no header/footer')
  parts.push(`${images} ${images === 1 ? 'image' : 'images'}`)
  return parts.join(', ')
}

/** Concise page estimate and approximate fraction of a page occupied by the body. */
export function formatDocxFillSummary(metrics: DocxMetrics): string {
  const p = metrics.pages
  if (p.kind === 'exact') {
    return `${p.pages} ${p.pages === 1 ? 'page' : 'pages'}`
  }
  if (p.estimatedPagesFloat <= 1) {
    return `estimated ~1 page (~${p.lastPageFillPct}% of 1 page)`
  }
  const range = p.minPages === p.maxPages ? `~${p.minPages} pages` : `~${p.minPages}-${p.maxPages} pages`
  return `estimated ${range} (~${p.estimatedPagesFloat.toFixed(1)} pages, ~${p.lastPageFillPct}% of last page)`
}
