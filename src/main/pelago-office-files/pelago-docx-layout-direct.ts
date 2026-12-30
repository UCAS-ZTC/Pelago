// Updates direct-formatted body paragraphs & runs in word/document.xml while keeping headings intact.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import {
  updatePPrXml,
  updateRPrSize,
  type DocxLayoutPatch
} from './pelago-docx-layout-patch'
import type { StyleCatalogInfo } from './pelago-docx-layout-styles'
import type { DocxPackage } from './pelago-docx-package'
import { indexPartParagraphs } from './pelago-docx-paragraphs'
import {
  applySpanEdits,
  findDirectChildSpans,
  findElementSpans,
  type XmlTextEdit
} from './pelago-docx-xml-span'

const SKIP_RUN_SCAN = new Set(['pPr', 'drawing', 'pict', 'Fallback', 'del'])

export function applyDirectParagraphLayoutPatch(
  pkg: DocxPackage,
  patch: DocxLayoutPatch,
  catalog: StyleCatalogInfo,
  notes: string[]
): void {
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

  const docXml = pkg.readXml(pkg.mainPartPath) ?? ''
  const paragraphs = indexPartParagraphs(docXml, pkg.mainPartPath, 'body')
  const docEdits: XmlTextEdit[] = []
  const charStyleWarnings = new Set<string>()

  for (const para of paragraphs) {
    if (para.inTable) {
      continue
    }
    const pInner = docXml.slice(para.span.openEnd, para.span.closeStart)
    const pPrXml = para.pPrSpan ? docXml.slice(para.pPrSpan.start, para.pPrSpan.end) : ''
    let styleId = ''
    let hasOutlineLvl = false
    let hasNumPr = false
    if (para.pPrSpan) {
      for (const c of findDirectChildSpans(docXml, para.pPrSpan.openEnd, para.pPrSpan.closeStart)) {
        if (c.localName === 'pStyle') {
          styleId = (extractXmlAttr(c.attrs, 'w:val') ?? extractXmlAttr(c.attrs, 'val') ?? '').trim().toLowerCase()
        } else if (c.localName === 'outlineLvl') {
          const n = Number.parseInt(extractXmlAttr(c.attrs, 'w:val') ?? extractXmlAttr(c.attrs, 'val') ?? '', 10)
          if (Number.isInteger(n) && n >= 0 && n <= 8) {
            hasOutlineLvl = true
          }
        } else if (c.localName === 'numPr') {
          hasNumPr = true
        }
      }
    }
    const isHeading = hasOutlineLvl || (styleId !== '' && catalog.headingIds.has(styleId))
    const isSpecial = styleId !== '' && catalog.specialIds.has(styleId)
    const isImageOnly = para.text.trim().length === 0 && (pInner.includes('<w:drawing') || pInner.includes('<w:pict'))

    if (isHeading) {
      if (patch.headingAlign && para.pPrSpan && pPrXml.includes('<w:jc')) {
        const nextPPr = updatePPrXml(pPrXml, { jc: patch.headingAlign })
        if (nextPPr !== pPrXml) {
          docEdits.push({ start: para.pPrSpan.start, end: para.pPrSpan.end, replacement: nextPPr })
        }
      }
      continue
    }
    if (isSpecial || isImageOnly) {
      continue
    }

    if (para.pPrSpan) {
      const pPrChildren = findDirectChildSpans(docXml, para.pPrSpan.openEnd, para.pPrSpan.closeStart)
      const spacingEl = pPrChildren.find((c) => c.localName === 'spacing')
      const indEl = pPrChildren.find((c) => c.localName === 'ind')
      const jcEl = pPrChildren.find((c) => c.localName === 'jc')
      const rPrEl = pPrChildren.find((c) => c.localName === 'rPr')
      const nextPPr = updatePPrXml(pPrXml, {
        ...(lineTwips !== undefined && spacingEl && (extractXmlAttr(spacingEl.attrs, 'w:line') || extractXmlAttr(spacingEl.attrs, 'w:lineRule'))
          ? { line: lineTwips }
          : {}),
        ...(afterTwips !== undefined && spacingEl && (extractXmlAttr(spacingEl.attrs, 'w:after') || extractXmlAttr(spacingEl.attrs, 'w:afterAutospacing'))
          ? { after: afterTwips }
          : {}),
        ...(firstLine && !hasNumPr && indEl && (extractXmlAttr(indEl.attrs, 'w:firstLine') || extractXmlAttr(indEl.attrs, 'w:firstLineChars'))
          ? { firstLine }
          : {}),
        ...(jcVal && jcEl ? { jc: jcVal } : {}),
        ...(bodyHalfPt !== undefined && rPrEl && docXml.slice(rPrEl.start, rPrEl.end).includes('<w:sz')
          ? { szHalfPt: bodyHalfPt }
          : {})
      })
      if (nextPPr !== pPrXml) {
        docEdits.push({ start: para.pPrSpan.start, end: para.pPrSpan.end, replacement: nextPPr })
      }
    }

    if (bodyHalfPt !== undefined) {
      const runSpans = findElementSpans(docXml, new Set(['r']), {
        rangeStart: para.span.openEnd,
        rangeEnd: para.span.closeStart,
        skipLocalNames: SKIP_RUN_SCAN
      })
      for (const rSpan of runSpans) {
        const rPr = findDirectChildSpans(docXml, rSpan.openEnd, rSpan.closeStart).find((c) => c.localName === 'rPr')
        if (!rPr) {
          continue
        }
        const rPrXml = docXml.slice(rPr.start, rPr.end)
        for (const rStyle of findDirectChildSpans(docXml, rPr.openEnd, rPr.closeStart)) {
          if (rStyle.localName === 'rStyle') {
            const val = (extractXmlAttr(rStyle.attrs, 'w:val') ?? extractXmlAttr(rStyle.attrs, 'val') ?? '').trim().toLowerCase()
            const warnName = catalog.charStyleSizedIds.get(val)
            if (warnName) {
              charStyleWarnings.add(warnName)
            }
          }
        }
        if (rPrXml.includes('<w:sz')) {
          const nextRPr = updateRPrSize(rPrXml, bodyHalfPt)
          if (nextRPr !== rPrXml) {
            docEdits.push({ start: rPr.start, end: rPr.end, replacement: nextRPr })
          }
        }
      }
    }
  }

  if (docEdits.length > 0) {
    pkg.writeXml(pkg.mainPartPath, applySpanEdits(docXml, docEdits))
  }
  if (charStyleWarnings.size > 0) {
    notes.push(
      `character style(s) with explicit font size (${[...charStyleWarnings].join(', ')}) were kept unchanged`
    )
  }
  if (
    (patch.fontSizePt !== undefined || patch.lineSpacing !== undefined) &&
    /w:trHeight\b[^>]*w:hRule="exact"/i.test(docXml)
  ) {
    notes.push('tables with fixed exact row heights (trHeight=exact) were not resized automatically')
  }
}
