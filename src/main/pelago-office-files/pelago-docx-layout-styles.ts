// Applies body/heading typography updates to `word/styles.xml` while protecting headings from shrinking.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { parseDocxStyles } from '../pelago-grounding/pelago-docx-layout'
import {
  updatePPrXml,
  updateRPrSize,
  type DocxLayoutPatch
} from './pelago-docx-layout-patch'
import { OFFICE_REL_NS, type DocxPackage } from './pelago-docx-package'
import { WORD_NS } from './pelago-docx-styles'
import { STYLE_ORDER, upsertOrderedChild } from './pelago-docx-xml-mutate'
import {
  applySpanEdits,
  findDirectChildSpans,
  findElementSpans,
  type XmlTextEdit
} from './pelago-docx-xml-span'
import { OFFICE_XML_HEADER } from './pelago-office-xml'

const HEADING_NAME_RE =
  /^(?:heading|\u6807\u9898|\u6a19\u984c)\s*[1-9]$|^(?:title|subtitle|\u6587\u6863\u6807\u9898|\u526f\u6807\u9898)$/i
const SPECIAL_STYLE_RE = /code|mono|caption|table/i

export type StyleCatalogInfo = {
  headingIds: Set<string>
  specialIds: Set<string>
  charStyleSizedIds: Map<string, string>
  defaultNormalId: string
  bodyFontPt: number
}

export function inspectStyleCatalog(stylesXml: string | null): StyleCatalogInfo {
  const { resolve } = parseDocxStyles(stylesXml)
  const headingIds = new Set<string>(['heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6', 'title', 'subtitle'])
  const specialIds = new Set<string>(['codeblock', 'caption', 'tabletext'])
  const charStyleSizedIds = new Map<string, string>()
  let defaultNormalId = 'Normal'
  const basedOnMap = new Map<string, string>()

  if (stylesXml) {
    for (const s of findElementSpans(stylesXml, new Set(['style']))) {
      const id = (extractXmlAttr(s.attrs, 'w:styleId') ?? extractXmlAttr(s.attrs, 'styleId') ?? '').trim()
      const type = (extractXmlAttr(s.attrs, 'w:type') ?? extractXmlAttr(s.attrs, 'type') ?? '').trim()
      if (!id) {
        continue
      }
      const lower = id.toLowerCase()
      const children = findDirectChildSpans(stylesXml, s.openEnd, s.closeStart)
      const nameEl = children.find((c) => c.localName === 'name')
      const nameVal = nameEl
        ? (extractXmlAttr(nameEl.attrs, 'w:val') ?? extractXmlAttr(nameEl.attrs, 'val') ?? '').trim()
        : ''
      const basedOnEl = children.find((c) => c.localName === 'basedOn')
      const basedOnVal = basedOnEl
        ? (extractXmlAttr(basedOnEl.attrs, 'w:val') ?? extractXmlAttr(basedOnEl.attrs, 'val') ?? '').trim().toLowerCase()
        : ''
      if (basedOnVal) {
        basedOnMap.set(lower, basedOnVal)
      }
      if (type === 'paragraph') {
        const isDef = extractXmlAttr(s.attrs, 'w:default') ?? extractXmlAttr(s.attrs, 'default')
        if (isDef === '1' || isDef === 'true') {
          defaultNormalId = id
        }
        const pPr = children.find((c) => c.localName === 'pPr')
        const hasOutline =
          pPr !== undefined &&
          findDirectChildSpans(stylesXml, pPr.openEnd, pPr.closeStart).some((c) => {
            if (c.localName !== 'outlineLvl') {
              return false
            }
            const lvl = Number.parseInt(extractXmlAttr(c.attrs, 'w:val') ?? extractXmlAttr(c.attrs, 'val') ?? '', 10)
            return Number.isInteger(lvl) && lvl >= 0 && lvl <= 8
          })
        if (HEADING_NAME_RE.test(id) || HEADING_NAME_RE.test(nameVal) || hasOutline) {
          headingIds.add(lower)
        } else if (SPECIAL_STYLE_RE.test(id) || SPECIAL_STYLE_RE.test(nameVal)) {
          specialIds.add(lower)
        }
      } else if (type === 'character') {
        const rPr = children.find((c) => c.localName === 'rPr')
        if (rPr && findDirectChildSpans(stylesXml, rPr.openEnd, rPr.closeStart).some((c) => c.localName === 'sz')) {
          charStyleSizedIds.set(lower, nameVal || id)
        }
      }
    }
    for (const [id] of basedOnMap) {
      let cur: string | undefined = id
      const seen = new Set<string>()
      while (cur && !seen.has(cur)) {
        seen.add(cur)
        if (headingIds.has(cur)) { headingIds.add(id); break }
        if (specialIds.has(cur)) { specialIds.add(id); break }
        cur = basedOnMap.get(cur)
      }
    }
  }
  return { headingIds, specialIds, charStyleSizedIds, defaultNormalId, bodyFontPt: resolve(defaultNormalId).szHalfPt / 2 }
}

function updateDocDefaultsXml(
  defXml: string,
  bodyHalfPt: number | undefined,
  lineTwips: number | undefined,
  afterTwips: number | undefined
): string {
  let out = defXml.endsWith('/>') ? `${defXml.slice(0, -2).trimEnd()}></w:docDefaults>` : defXml
  if (bodyHalfPt !== undefined) {
    const rPrDef = findElementSpans(out, new Set(['rPrDefault']))[0]
    if (rPrDef) {
      const inner = findElementSpans(out, new Set(['rPr']), { rangeStart: rPrDef.openEnd, rangeEnd: rPrDef.closeStart })[0]
      const next = updateRPrSize(inner ? out.slice(inner.start, inner.end) : '<w:rPr/>', bodyHalfPt)
      out = inner
        ? `${out.slice(0, inner.start)}${next}${out.slice(inner.end)}`
        : `${out.slice(0, rPrDef.start)}<w:rPrDefault>${next}</w:rPrDefault>${out.slice(rPrDef.end)}`
    } else {
      const rDef = `<w:rPrDefault>${updateRPrSize('<w:rPr/>', bodyHalfPt)}</w:rPrDefault>`
      const insertAt = out.indexOf('>') + 1
      out = out.slice(0, insertAt) + rDef + out.slice(insertAt)
    }
  }
  if (lineTwips !== undefined || afterTwips !== undefined) {
    const pPrDef = findElementSpans(out, new Set(['pPrDefault']))[0]
    if (pPrDef) {
      const inner = findElementSpans(out, new Set(['pPr']), { rangeStart: pPrDef.openEnd, rangeEnd: pPrDef.closeStart })[0]
      const next = updatePPrXml(inner ? out.slice(inner.start, inner.end) : '<w:pPr/>', { line: lineTwips, after: afterTwips })
      out = inner
        ? `${out.slice(0, inner.start)}${next}${out.slice(inner.end)}`
        : `${out.slice(0, pPrDef.start)}<w:pPrDefault>${next}</w:pPrDefault>${out.slice(pPrDef.end)}`
    } else {
      const pDef = `<w:pPrDefault>${updatePPrXml('<w:pPr/>', { line: lineTwips, after: afterTwips })}</w:pPrDefault>`
      const closeAt = out.lastIndexOf('</w:docDefaults>')
      out = out.slice(0, closeAt) + pDef + out.slice(closeAt)
    }
  }
  return out
}

/** Updates `word/styles.xml` for body/heading typography and returns the inspected style catalog. */
export function applyStylesXmlPatch(pkg: DocxPackage, patch: DocxLayoutPatch): StyleCatalogInfo {
  const stylesPath = 'word/styles.xml'
  let stylesXml = pkg.readXml(stylesPath)
  const preResolve = parseDocxStyles(stylesXml).resolve
  const catalog = inspectStyleCatalog(stylesXml)
  const effectiveFontPt = patch.fontSizePt ?? catalog.bodyFontPt
  const bodyHalfPt = patch.fontSizePt !== undefined ? Math.round(patch.fontSizePt * 2) : undefined
  const lineTwips = patch.lineSpacing !== undefined ? Math.round(patch.lineSpacing * 240) : undefined
  const afterTwips = patch.spaceAfterPt !== undefined ? Math.round(patch.spaceAfterPt * 20) : undefined
  const jcVal = patch.align ? (patch.align === 'justify' ? 'both' : patch.align) : undefined
  const firstLine =
    patch.firstLineIndentChars !== undefined
      ? {
          twips: Math.round(patch.firstLineIndentChars * effectiveFontPt * 20),
          chars: Math.round(patch.firstLineIndentChars * 100)
        }
      : undefined

  if (!stylesXml) {
    stylesXml =
      `${OFFICE_XML_HEADER}<w:styles xmlns:w="${WORD_NS}">` +
      `<w:docDefaults><w:rPrDefault><w:rPr/></w:rPrDefault><w:pPrDefault><w:pPr/></w:pPrDefault></w:docDefaults>` +
      `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`
    pkg.addPartRel(pkg.mainPartPath, { type: `${OFFICE_REL_NS}/styles`, target: 'styles.xml' })
    pkg.ensureOverrideContentType(stylesPath, 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml')
  }

  // Insert <w:docDefaults> first when a third-party styles.xml omitted it.
  if (
    !findElementSpans(stylesXml, new Set(['docDefaults']))[0] &&
    (bodyHalfPt !== undefined || lineTwips !== undefined || afterTwips !== undefined)
  ) {
    const root = findElementSpans(stylesXml, new Set(['styles']))[0]
    if (root) {
      const freshDef = updateDocDefaultsXml('<w:docDefaults></w:docDefaults>', bodyHalfPt, lineTwips, afterTwips)
      stylesXml = stylesXml.slice(0, root.openEnd) + freshDef + stylesXml.slice(root.openEnd)
    }
  }

  const styleEdits: XmlTextEdit[] = []
  const docDefSpan = findElementSpans(stylesXml, new Set(['docDefaults']))[0]
  if (docDefSpan && (bodyHalfPt !== undefined || lineTwips !== undefined || afterTwips !== undefined)) {
    const nextDef = updateDocDefaultsXml(stylesXml.slice(docDefSpan.start, docDefSpan.end), bodyHalfPt, lineTwips, afterTwips)
    if (nextDef !== stylesXml.slice(docDefSpan.start, docDefSpan.end)) {
      styleEdits.push({ start: docDefSpan.start, end: docDefSpan.end, replacement: nextDef })
    }
  }

  for (const s of findElementSpans(stylesXml, new Set(['style']))) {
    const id = (extractXmlAttr(s.attrs, 'w:styleId') ?? extractXmlAttr(s.attrs, 'styleId') ?? '').trim()
    const lower = id.toLowerCase()
    const styleXml = stylesXml.slice(s.start, s.end)
    const children = findDirectChildSpans(styleXml, s.openEnd - s.start, s.closeStart - s.start)
    const pPr = children.find((c) => c.localName === 'pPr')
    const rPr = children.find((c) => c.localName === 'rPr')
    let nextStyle = styleXml

    if (lower === catalog.defaultNormalId.toLowerCase()) {
      const hasSpacing = pPr !== undefined && styleXml.slice(pPr.start, pPr.end).includes('<w:spacing')
      const nextPPr = updatePPrXml(pPr ? styleXml.slice(pPr.start, pPr.end) : '<w:pPr/>', {
        ...(hasSpacing && lineTwips !== undefined ? { line: lineTwips } : {}),
        ...(hasSpacing && afterTwips !== undefined ? { after: afterTwips } : {}),
        ...(firstLine ? { firstLine } : {}),
        ...(jcVal ? { jc: jcVal } : {})
      })
      if (nextPPr !== '<w:pPr/>') {
        nextStyle = upsertOrderedChild(nextStyle, 'w:style', 'pPr', nextPPr, STYLE_ORDER)
      }
      if (bodyHalfPt !== undefined && rPr && nextStyle.includes('<w:sz')) {
        const closeAt = nextStyle.lastIndexOf('</w:style>')
        const rPr2 = closeAt > 0
          ? findDirectChildSpans(nextStyle, nextStyle.indexOf('>') + 1, closeAt).find((c) => c.localName === 'rPr')
          : undefined
        if (rPr2) {
          nextStyle = nextStyle.slice(0, rPr2.start) + updateRPrSize(nextStyle.slice(rPr2.start, rPr2.end), bodyHalfPt) + nextStyle.slice(rPr2.end)
        }
      }
    } else if (catalog.headingIds.has(lower)) {
      if (bodyHalfPt !== undefined) {
        const hasOwnSz = rPr !== undefined && styleXml.slice(rPr.start, rPr.end).includes('<w:sz')
        if (!hasOwnSz) {
          const pinned = updateRPrSize(rPr ? styleXml.slice(rPr.start, rPr.end) : '<w:rPr/>', preResolve(id).szHalfPt)
          nextStyle = upsertOrderedChild(nextStyle, 'w:style', 'rPr', pinned, STYLE_ORDER)
        }
      }
      if (patch.headingAlign || firstLine) {
        const closeAt = nextStyle.lastIndexOf('</w:style>')
        const pPr2 = closeAt > 0
          ? findDirectChildSpans(nextStyle, nextStyle.indexOf('>') + 1, closeAt).find((c) => c.localName === 'pPr')
          : undefined
        const nextPPr = updatePPrXml(pPr2 ? nextStyle.slice(pPr2.start, pPr2.end) : '<w:pPr/>', {
          ...(patch.headingAlign ? { jc: patch.headingAlign } : {}),
          ...(firstLine ? { firstLine: { twips: 0, chars: 0 } } : {})
        })
        nextStyle = upsertOrderedChild(nextStyle, 'w:style', 'pPr', nextPPr, STYLE_ORDER)
      }
    } else if (lower === 'tabletext' && bodyHalfPt !== undefined && rPr) {
      const tblSz = Math.max(16, bodyHalfPt - 2)
      nextStyle = nextStyle.slice(0, rPr.start) + updateRPrSize(nextStyle.slice(rPr.start, rPr.end), tblSz) + nextStyle.slice(rPr.end)
    }
    if (nextStyle !== styleXml) {
      styleEdits.push({ start: s.start, end: s.end, replacement: nextStyle })
    }
  }

  pkg.writeXml(stylesPath, applySpanEdits(stylesXml, styleEdits))
  return catalog
}
