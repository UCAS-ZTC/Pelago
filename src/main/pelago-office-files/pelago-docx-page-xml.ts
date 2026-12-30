// Builds Word section properties, header/footer XML parts, and PAGE/NUMPAGES fields.
import type { DocxLayoutOptions } from './pelago-docx-options'
import { escapeOfficeXml, hasWideCharacters } from './pelago-office-xml'

const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const LATIN_WORD_RE = /[A-Za-z]+(?:['\u2019-][A-Za-z]+)*/g

export function isChineseDominantText(text: string): boolean {
  const cjk = text.match(CJK_CHAR_RE)?.length ?? 0
  if (cjk === 0) {
    return false
  }
  const latinWords = text.match(LATIN_WORD_RE)?.length ?? 0
  return cjk >= latinWords
}

export function buildDocxSectPrXml(
  layout: DocxLayoutOptions,
  refs: { headerRelId?: string; footerRelId?: string } = {}
): string {
  const headerRef = refs.headerRelId
    ? `<w:headerReference w:type="default" r:id="${refs.headerRelId}"/>`
    : ''
  const footerRef = refs.footerRelId
    ? `<w:footerReference w:type="default" r:id="${refs.footerRelId}"/>`
    : ''
  const orientAttr = layout.page.orientation === 'landscape' ? ' w:orient="landscape"' : ''
  const pgSz = `<w:pgSz w:w="${layout.page.widthTwips}" w:h="${layout.page.heightTwips}"${orientAttr}/>`
  const m = layout.marginTwips
  const hfDist = Math.min(720, Math.floor(m / 2))
  const pgMar = `<w:pgMar w:top="${m}" w:right="${m}" w:bottom="${m}" w:left="${m}" w:header="${hfDist}" w:footer="${hfDist}" w:gutter="0"/>`
  return `<w:sectPr>${headerRef}${footerRef}${pgSz}${pgMar}</w:sectPr>`
}

function hfRunProps(text: string): string {
  const hint = hasWideCharacters(text) ? '<w:rFonts w:hint="eastAsia"/>' : ''
  return `<w:rPr>${hint}<w:color w:val="64748B"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr>`
}

function hfTextRun(text: string): string {
  return `<w:r>${hfRunProps(text)}<w:t xml:space="preserve">${escapeOfficeXml(text)}</w:t></w:r>`
}

function hfFieldRuns(fieldName: 'PAGE' | 'NUMPAGES', cachedValue = 1): string {
  const safeCached = Math.max(1, Math.round(cachedValue))
  const rPr = '<w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr>'
  return (
    `<w:r>${rPr}<w:fldChar w:fldCharType="begin"/></w:r>` +
    `<w:r>${rPr}<w:instrText xml:space="preserve"> ${fieldName} </w:instrText></w:r>` +
    `<w:r>${rPr}<w:fldChar w:fldCharType="separate"/></w:r>` +
    `<w:r>${rPr}<w:t>${safeCached}</w:t></w:r>` +
    `<w:r>${rPr}<w:fldChar w:fldCharType="end"/></w:r>`
  )
}

const PELAGO_NUMPAGES_CACHE_RE =
  /(<w:instrText\b[^>]*>\s*NUMPAGES\s*<\/w:instrText><\/w:r><w:r>(?:<w:rPr>[\s\S]*?<\/w:rPr>)?<w:fldChar w:fldCharType="separate"\/><\/w:r><w:r>(?:<w:rPr>[\s\S]*?<\/w:rPr>)?<w:t>)[^<]*(<\/w:t>)/g

/** Refreshes the cached NUMPAGES display digit in a Pelago-generated footer part without touching PAGE. */
export function refreshFooterNumPagesCache(footerXml: string, estimatedPages: number): string {
  const safePages = String(Math.max(1, Math.round(estimatedPages)))
  return footerXml.replace(PELAGO_NUMPAGES_CACHE_RE, `$1${safePages}$2`)
}

export function buildDocxHeaderXml(wordNs: string, relNs: string, headerText: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:hdr xmlns:w="${wordNs}" xmlns:r="${relNs}">` +
    `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0" w:firstLineChars="0"/><w:jc w:val="center"/></w:pPr>` +
    `${hfTextRun(headerText)}</w:p></w:hdr>`
  )
}

export function buildDocxFooterXml(
  wordNs: string,
  relNs: string,
  opts: { footer?: string; pageNumbers: boolean; isChinese: boolean; estimatedPages?: number }
): string {
  const paras: string[] = []
  if (opts.footer) {
    const after = opts.pageNumbers ? '40' : '0'
    paras.push(
      `<w:p><w:pPr><w:spacing w:before="0" w:after="${after}" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0" w:firstLineChars="0"/><w:jc w:val="center"/></w:pPr>` +
        `${hfTextRun(opts.footer)}</w:p>`
    )
  }
  if (opts.pageNumbers) {
    const numPages = opts.estimatedPages ?? 1
    const runs = opts.isChinese
      ? `${hfTextRun('\u7b2c ')}${hfFieldRuns('PAGE', 1)}${hfTextRun(' \u9875 / \u5171 ')}${hfFieldRuns('NUMPAGES', numPages)}${hfTextRun(' \u9875')}`
      : `${hfTextRun('Page ')}${hfFieldRuns('PAGE', 1)}${hfTextRun(' of ')}${hfFieldRuns('NUMPAGES', numPages)}`
    paras.push(
      `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0" w:firstLineChars="0"/><w:jc w:val="center"/></w:pPr>${runs}</w:p>`
    )
  }
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:ftr xmlns:w="${wordNs}" xmlns:r="${relNs}">${paras.join('')}</w:ftr>`
  )
}
