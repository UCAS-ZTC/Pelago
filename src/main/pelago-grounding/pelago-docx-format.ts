// Types and human-readable formatters for Word (.docx) page count and document structure stats.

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

export type DocxMetrics = {
  paragraphs: number
  bodyWords: number
  cjkChars: number
  latinWords: number
  tables: number
  tableRows: number
  images: number
  explicitPageBreaks: number
  pages: DocxPageCountInfo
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
