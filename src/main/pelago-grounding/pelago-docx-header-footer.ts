// Header, footer, PAGE field inspection, and layout summary assembly for Word (.docx) files.
import type { DocxLayoutSummary } from './pelago-docx-format'
import type { DocxPicturePartInput } from './pelago-docx-picture-scan'
import { detectPaperName, type ResolvedStyle } from './pelago-docx-layout'
import { decodeXmlEntities, extractXmlAttr, scanXmlElements, stripXmlElements } from './pelago-ooxml-xml-scan'
import type { OoxmlZipReader } from './pelago-ooxml-zip'

const MAX_HEADER_FOOTER_PARTS = 16
const MAX_PREVIEW_CHARS = 80
const FALLBACK_TAGS = new Set(['Fallback'])
const PARA_TAGS = new Set(['p'])
const INLINE_TAGS = new Set(['t', 'tab', 'br', 'cr', 'instrText', 'fldSimple'])
const PAGE_FIELD_RE = /\bPAGE\b/i

function partNumericSortKey(entryPath: string): number {
  const m = /(\d+)\.xml$/i.exec(entryPath)
  return m ? Number.parseInt(m[1]!, 10) : Number.MAX_SAFE_INTEGER
}

/** Reads sorted `word/header*.xml` and `word/footer*.xml` entries (and their `.rels`) from an open OOXML ZIP archive. */
export function readDocxHeaderFooterXmls(zip: OoxmlZipReader): {
  headerXmls: string[]
  footerXmls: string[]
  headerParts: DocxPicturePartInput[]
  footerParts: DocxPicturePartInput[]
} {
  const entries = zip.listEntries()
  const readMatching = (pattern: RegExp): DocxPicturePartInput[] =>
    entries
      .filter((e) => pattern.test(e))
      .toSorted((a, b) => partNumericSortKey(a) - partNumericSortKey(b))
      .slice(0, MAX_HEADER_FOOTER_PARTS)
      .flatMap((partPath) => {
        const xml = zip.readXmlEntry(partPath)
        if (!xml) {
          return []
        }
        const relsPath = partPath.replace(/^word\/([^/]+)$/i, 'word/_rels/$1.rels')
        return [{ partPath, xml, relsXml: zip.readXmlEntry(relsPath) }]
      })
  const headerParts = readMatching(/^word\/header\d+\.xml$/i)
  const footerParts = readMatching(/^word\/footer\d+\.xml$/i)
  return {
    headerXmls: headerParts.map((p) => p.xml),
    footerXmls: footerParts.map((p) => p.xml),
    headerParts,
    footerParts
  }
}

function inspectHeaderFooterParts(xmls: readonly string[]): { text?: string; hasPageNumbers: boolean } {
  const staticLines: string[] = []
  let hasPageNumbers = false
  for (const raw of xmls) {
    const clean = stripXmlElements(raw, FALLBACK_TAGS)
    scanXmlElements(clean, PARA_TAGS, (p) => {
      if (!p.inner) {
        return true
      }
      let paraText = ''
      let hasPageField = false
      scanXmlElements(p.inner, INLINE_TAGS, (el) => {
        if (el.localName === 'instrText' && el.inner) {
          if (PAGE_FIELD_RE.test(decodeXmlEntities(el.inner))) {
            hasPageField = true
          }
        } else if (el.localName === 'fldSimple') {
          const instr = extractXmlAttr(el.attrs, 'w:instr') ?? extractXmlAttr(el.attrs, 'instr') ?? ''
          if (PAGE_FIELD_RE.test(instr)) {
            hasPageField = true
          }
        } else if (el.localName === 't' && el.inner) {
          paraText += decodeXmlEntities(el.inner)
        } else if (el.localName === 'tab') {
          paraText += ' '
        } else if (el.localName === 'br' || el.localName === 'cr') {
          paraText += ' '
        }
      })
      if (hasPageField) {
        hasPageNumbers = true
        return true
      }
      const normalized = paraText.replace(/\s+/g, ' ').trim()
      if (normalized) {
        staticLines.push(normalized)
      }
      return true
    }, 200)
  }
  const combined = staticLines.join(' | ').trim()
  const text = combined.length > MAX_PREVIEW_CHARS
    ? `${combined.slice(0, MAX_PREVIEW_CHARS - 1)}\u2026`
    : combined || undefined
  return { ...(text ? { text } : {}), hasPageNumbers }
}

/** Extracts concise header text, static footer text, and PAGE-field presence from DOCX header/footer XML parts. */
export function inspectDocxHeadersFooters(args: {
  headerXmls?: readonly string[]
  footerXmls?: readonly string[]
}): { headerText?: string; footerText?: string; hasPageNumbers: boolean } {
  const header = args.headerXmls?.length ? inspectHeaderFooterParts(args.headerXmls) : { hasPageNumbers: false }
  const footer = args.footerXmls?.length ? inspectHeaderFooterParts(args.footerXmls) : { hasPageNumbers: false }
  return {
    ...(header.text ? { headerText: header.text } : {}),
    ...(footer.text ? { footerText: footer.text } : {}),
    hasPageNumbers: header.hasPageNumbers || footer.hasPageNumbers
  }
}

/** Combines resolved body/heading styles, section geometry, and headers/footers into a layout summary. */
export function buildDocxLayoutSummary(args: {
  geo: { w: number; h: number; top: number; bottom: number; left: number; right: number }
  bodyStyle: ResolvedStyle
  headingAlign?: string
  headerXmls?: readonly string[]
  footerXmls?: readonly string[]
}): DocxLayoutSummary {
  const { geo, bodyStyle } = args
  const paperName = detectPaperName(geo.w, geo.h)
  const marginCm = Number((((geo.left + geo.right + geo.top + geo.bottom) / 4 / 1_440) * 2.54).toFixed(2))
  const fontSizePt = Number((bodyStyle.szHalfPt / 2).toFixed(1))
  const lineSpacingLabel =
    bodyStyle.lineRule === 'exact'
      ? `${Number((bodyStyle.line / 20).toFixed(1))}pt line height`
      : `${Number((bodyStyle.line / 240).toFixed(2))}x line spacing`
  const firstLineIndentChars =
    bodyStyle.firstLineChars > 0
      ? Number((bodyStyle.firstLineChars / 100).toFixed(2))
      : bodyStyle.firstLine > 0
        ? Number((bodyStyle.firstLine / (bodyStyle.szHalfPt * 10)).toFixed(2))
        : undefined
  const hf = inspectDocxHeadersFooters({ headerXmls: args.headerXmls, footerXmls: args.footerXmls })
  return {
    paperName,
    marginCm,
    fontSizePt,
    lineSpacingLabel,
    spaceAfterPt: Number((bodyStyle.after / 20).toFixed(1)),
    ...(firstLineIndentChars ? { firstLineIndentChars } : {}),
    ...(bodyStyle.jc ? { align: bodyStyle.jc } : {}),
    ...(args.headingAlign ? { headingAlign: args.headingAlign } : {}),
    ...hf
  }
}
