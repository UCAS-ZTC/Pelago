// Pure-TS Word (.docx) body analyzer returning exact/estimated page count and structure counts.
import {
  estimatedDocxPageCount,
  formatDocxFillSummary,
  formatDocxLayoutSummary,
  formatDocxPageSummary,
  formatDocxPicturesLine,
  formatDocxStatsLine,
  formatDocxWordCount,
  type DocxLayoutSummary,
  type DocxMetrics,
  type DocxPageCountInfo,
  type DocxPictureSummary
} from './pelago-docx-format'
import { scanDocxPictureSummaries, type DocxPicturePartInput } from './pelago-docx-picture-scan'
import { buildDocxLayoutSummary, readDocxHeaderFooterXmls } from './pelago-docx-header-footer'
import {
  attrInt,
  attrStr,
  countWordsInText,
  DEFAULT_MARGIN,
  DEFAULT_PAGE_H,
  DEFAULT_PAGE_W,
  estimateTextHeight,
  extractExtentHeightTwips,
  isDrawingImage,
  parseDocxStyles,
  parsePropsFromPPr,
  parseSectGeometry,
  parseWordAppPages,
  type ResolvedStyle,
  type StyleProps
} from './pelago-docx-layout'
import { decodeXmlEntities, scanXmlElements, stripXmlElements } from './pelago-ooxml-xml-scan'
import { openOoxmlZipArchive } from './pelago-ooxml-zip'

export {
  estimatedDocxPageCount,
  formatDocxFillSummary, formatDocxLayoutSummary, formatDocxPageSummary, formatDocxPicturesLine,
  formatDocxStatsLine, formatDocxWordCount,
  type DocxLayoutSummary, type DocxMetrics, type DocxPageCountInfo, type DocxPictureSummary
}

const MAX_METRICS_BLOCKS = 20_000
const FALLBACK_TAGS = new Set(['Fallback'])
const BODY_TAGS = new Set(['body'])
const TOP_BLOCK_TAGS = new Set(['tbl', 'p', 'sectPr'])
const P_CHILD_TAGS = new Set(['pPr', 'r', 'hyperlink'])
const PPR_META_TAGS = new Set(['pStyle', 'pageBreakBefore', 'numPr', 'sectPr'])
const RUN_TAGS = new Set(['rPr', 't', 'tab', 'br', 'cr', 'drawing', 'pict'])
const SZ_TAGS = new Set(['sz'])
const SECT_TYPE_TAGS = new Set(['type'])
const TBL_CHILD_TAGS = new Set(['tblGrid', 'tr'])
const GRID_COL_TAGS = new Set(['gridCol'])
const TR_CHILD_TAGS = new Set(['trPr', 'tc'])
const TR_HEIGHT_TAGS = new Set(['trHeight'])
const TC_P_TAGS = new Set(['p'])
const ILVL_TAGS = new Set(['ilvl'])

/** Computes Word document structure counts and exact (Word metadata) or estimated page count. */
export function analyzeDocxParts(args: {
  docXml: string
  docRelsXml?: string | null
  stylesXml?: string | null
  appXml?: string | null
  headerXmls?: readonly string[]
  footerXmls?: readonly string[]
  headerParts?: readonly DocxPicturePartInput[]
  footerParts?: readonly DocxPicturePartInput[]
}): DocxMetrics {
  const cleanXml = stripXmlElements(args.docXml, FALLBACK_TAGS)
  let bodyXml = cleanXml
  scanXmlElements(cleanXml, BODY_TAGS, (el) => {
    if (el.inner !== null) { bodyXml = el.inner; return false }
    return true
  }, 2)

  const { resolve } = parseDocxStyles(args.stylesXml)
  const bodyStyle = resolve('Normal')
  let geo = {
    w: DEFAULT_PAGE_W, h: DEFAULT_PAGE_H,
    top: DEFAULT_MARGIN, bottom: DEFAULT_MARGIN, left: DEFAULT_MARGIN, right: DEFAULT_MARGIN
  }
  let hasBodySect = false
  scanXmlElements(bodyXml, TOP_BLOCK_TAGS, (block) => {
    if (block.localName === 'sectPr' && block.inner) {
      geo = parseSectGeometry(block.inner)
      hasBodySect = true
    }
  }, MAX_METRICS_BLOCKS)

  const contentW = Math.max(2_880, geo.w - geo.left - geo.right)
  const contentH = Math.max(2_880, geo.h - geo.top - geo.bottom)
  const sections: number[] = [0]
  let paragraphs = 0; let cjkChars = 0; let latinWords = 0
  let tables = 0; let tableRows = 0; let images = 0; let explicitPageBreaks = 0

  const addHeight = (h: number): void => { sections[sections.length - 1] = (sections.at(-1) ?? 0) + h }
  const startNewPageSection = (): void => { sections.push(0) }

  const inspectParagraph = (pInner: string, availW: number, inTable: boolean): number => {
    let styleId: string | undefined = inTable ? 'TableText' : undefined
    let direct: StyleProps = {}
    let listLevel: number | undefined
    let pageBreakBefore = false
    let sectionBreakAfter = false
    const segments: { text: string; imgH: number; maxSz?: number }[] = [{ text: '', imgH: 0 }]

    const walkRuns = (containerXml: string): void => {
      scanXmlElements(containerXml, RUN_TAGS, (el) => {
        if (el.localName === 'rPr' && el.inner) {
          scanXmlElements(el.inner, SZ_TAGS, (sz) => {
            const v = attrInt(sz.attrs, 'val')
            const seg = segments.at(-1)!
            if (v && v > 0 && (!seg.maxSz || v > seg.maxSz)) { seg.maxSz = v }
          })
        } else if (el.localName === 't' && el.inner) {
          segments.at(-1)!.text += decodeXmlEntities(el.inner)
        } else if (el.localName === 'tab') {
          segments.at(-1)!.text += '\t'
        } else if (el.localName === 'br' || el.localName === 'cr') {
          if (el.localName === 'br' && attrStr(el.attrs, 'type') === 'page') {
            explicitPageBreaks += 1
            segments.push({ text: '', imgH: 0 })
          } else {
            segments.at(-1)!.text += '\n'
          }
        } else if ((el.localName === 'drawing' || el.localName === 'pict') && isDrawingImage(el.localName, el.inner)) {
          images += 1
          segments.at(-1)!.imgH += extractExtentHeightTwips(el.inner, contentH)
        }
      })
    }

    scanXmlElements(pInner, P_CHILD_TAGS, (el) => {
      if (!el.inner) { return }
      if (el.localName === 'pPr') {
        direct = parsePropsFromPPr(el.inner)
        scanXmlElements(el.inner, PPR_META_TAGS, (pEl) => {
          if (pEl.localName === 'pStyle') {
            styleId = attrStr(pEl.attrs, 'val') ?? styleId
          } else if (pEl.localName === 'pageBreakBefore') {
            const v = attrStr(pEl.attrs, 'val')
            if (v !== '0' && v !== 'false') { pageBreakBefore = true }
          } else if (pEl.localName === 'numPr' && pEl.inner) {
            scanXmlElements(pEl.inner, ILVL_TAGS, (lv) => { listLevel = attrInt(lv.attrs, 'val') ?? 0 })
          } else if (pEl.localName === 'sectPr' && pEl.inner) {
            if (!hasBodySect) { geo = parseSectGeometry(pEl.inner) }
            let isContinuous = false
            scanXmlElements(pEl.inner, SECT_TYPE_TAGS, (sEl) => {
              if (attrStr(sEl.attrs, 'val') === 'continuous') { isContinuous = true }
            })
            if (!isContinuous) { sectionBreakAfter = true }
          }
        })
      } else {
        walkRuns(el.inner)
      }
    })

    const base = styleId ? resolve(styleId) : bodyStyle
    const effective: ResolvedStyle = {
      szHalfPt: direct.szHalfPt ?? base.szHalfPt,
      before: direct.before ?? base.before,
      after: direct.after ?? base.after,
      line: direct.line ?? base.line,
      lineRule: direct.lineRule ?? base.lineRule,
      indLeft: direct.indLeft ?? (listLevel !== undefined ? (listLevel + 1) * 420 : base.indLeft),
      indRight: direct.indRight ?? base.indRight,
      firstLine: direct.firstLine ?? (direct.indLeft !== undefined ? 0 : base.firstLine),
      firstLineChars: direct.firstLineChars ?? (direct.indLeft !== undefined ? 0 : base.firstLineChars),
      jc: direct.jc ?? base.jc,
      mono: base.mono
    }
    const paraAvailW = Math.max(1_440, availW - effective.indLeft - effective.indRight)
    const combinedText = segments.map((s) => s.text).join(' ')
    const hasContent = combinedText.trim().length > 0 || segments.some((s) => s.imgH > 0)
    const wc = countWordsInText(combinedText)
    cjkChars += wc.cjk
    latinWords += wc.latin
    if (!inTable && hasContent) { paragraphs += 1 }
    if (!inTable && pageBreakBefore) {
      explicitPageBreaks += 1
      if ((sections.at(-1) ?? 0) > 0) { startNewPageSection() }
    }
    let totalH = 0
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!
      if (i > 0 && !inTable) { startNewPageSection() }
      const segH = hasContent || segments.length === 1
        ? estimateTextHeight({ text: seg.text, availWidth: paraAvailW, style: effective, maxRunSz: seg.maxSz, imageHeightTwips: seg.imgH })
        : 0
      if (inTable) { totalH += segH } else if (hasContent) { addHeight(segH) }
    }
    if (!inTable && sectionBreakAfter) {
      explicitPageBreaks += 1
      startNewPageSection()
    }
    return totalH
  }

  scanXmlElements(bodyXml, TOP_BLOCK_TAGS, (block) => {
    if (!block.inner) { return true }
    if (block.localName === 'p') {
      inspectParagraph(block.inner, contentW, false)
    } else if (block.localName === 'tbl') {
      tables += 1
      const gridWidths: number[] = []
      scanXmlElements(block.inner, TBL_CHILD_TAGS, (el) => {
        if (!el.inner) { return }
        if (el.localName === 'tblGrid') {
          scanXmlElements(el.inner, GRID_COL_TAGS, (g) => {
            const w = attrInt(g.attrs, 'w')
            if (w && w > 0) { gridWidths.push(w) }
          })
        } else if (el.localName === 'tr') {
          tableRows += 1
          let explicitTrH = 0
          const cellXmls: string[] = []
          scanXmlElements(el.inner, TR_CHILD_TAGS, (tEl) => {
            if (tEl.localName === 'trPr' && tEl.inner) {
              scanXmlElements(tEl.inner, TR_HEIGHT_TAGS, (hEl) => { explicitTrH = attrInt(hEl.attrs, 'val') ?? explicitTrH })
            } else if (tEl.localName === 'tc') {
              cellXmls.push(tEl.inner ?? '')
            }
          })
          const colCount = Math.max(1, cellXmls.length)
          let maxCellH = 0
          for (let c = 0; c < cellXmls.length; c += 1) {
            const cellW = Math.max(900, (gridWidths[c] ?? Math.floor(contentW / colCount)) - 216)
            let cellH = 0
            scanXmlElements(cellXmls[c]!, TC_P_TAGS, (cp) => {
              if (cp.inner) { cellH += inspectParagraph(cp.inner, cellW, true) }
            })
            if (cellH > maxCellH) { maxCellH = cellH }
          }
          addHeight(Math.max(explicitTrH, maxCellH + 120, 320))
        }
      })
      addHeight(120)
    }
    return true
  }, MAX_METRICS_BLOCKS)

  const layout = buildDocxLayoutSummary({
    geo,
    bodyStyle,
    headingAlign: resolve('Heading1').jc,
    headerXmls: args.headerXmls,
    footerXmls: args.footerXmls
  })

  const trustedPages = parseWordAppPages(args.appXml)
  let pages: DocxPageCountInfo
  if (trustedPages !== null) {
    pages = { kind: 'exact', pages: trustedPages, source: 'word_app_xml' }
  } else {
    let minPages = 0; let maxPages = 0; let priorPages = 0
    for (let i = 0; i < sections.length; i += 1) {
      const ratio = sections[i]! / contentH
      minPages += ratio <= 0 ? 1 : Math.max(1, Math.ceil(ratio * 0.88))
      maxPages += ratio <= 0 ? 1 : Math.max(1, Math.ceil(ratio * 1.12))
      if (i < sections.length - 1) { priorPages += Math.max(1, Math.ceil(ratio)) }
    }
    const lastRatio = (sections.at(-1) ?? 0) / contentH
    const estimatedPagesFloat = Number((priorPages + lastRatio).toFixed(2))
    const lastPageFillPct = lastRatio <= 0
      ? 0
      : lastRatio <= 1
        ? Math.max(1, Math.min(100, Math.round(lastRatio * 100)))
        : Math.max(1, Math.min(100, Math.round((lastRatio - Math.floor(lastRatio - 1e-9)) * 100)))
    pages = {
      kind: 'estimated',
      minPages,
      maxPages,
      paperName: layout.paperName,
      marginCm: layout.marginCm,
      fontSizePt: layout.fontSizePt,
      lineSpacingLabel: layout.lineSpacingLabel,
      lastPageFillPct,
      estimatedPagesFloat
    }
  }
  const pictures = scanDocxPictureSummaries({
    docXml: args.docXml, docRelsXml: args.docRelsXml, headers: args.headerParts, footers: args.footerParts
  })
  return {
    paragraphs, bodyWords: cjkChars + latinWords, cjkChars, latinWords,
    tables, tableRows, images, pictures, explicitPageBreaks, layout, pages
  }
}

/** Reads a `.docx` buffer and returns its structure metrics and exact/estimated page count. */
export function analyzeDocxBytes(data: Uint8Array, label = 'document.docx'): DocxMetrics {
  const zip = openOoxmlZipArchive(data, label)
  const docXml = zip.readXmlEntry('word/document.xml')
  if (!docXml) {
    throw new Error(`"${label}" is not a valid Word .docx document (missing word/document.xml).`)
  }
  const { headerXmls, footerXmls, headerParts, footerParts } = readDocxHeaderFooterXmls(zip)
  return analyzeDocxParts({
    docXml, docRelsXml: zip.readXmlEntry('word/_rels/document.xml.rels'),
    stylesXml: zip.readXmlEntry('word/styles.xml'), appXml: zip.readXmlEntry('docProps/app.xml'),
    headerXmls, footerXmls, headerParts, footerParts
  })
}
