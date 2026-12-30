// Applies section geometry (margins, page) and header/footer/page_numbers changes to an existing .docx.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { inspectDocxHeadersFooters } from '../pelago-grounding/pelago-docx-header-footer'
import { analyzeDocxParts, estimatedDocxPageCount } from '../pelago-grounding/pelago-docx-metrics'
import {
  buildDocxFooterXml,
  buildDocxHeaderXml,
  isChineseDominantText
} from './pelago-docx-page-xml'
import {
  OFFICE_REL_NS,
  resolvePartTargetPath,
  type DocxPackage
} from './pelago-docx-package'
import { indexPartParagraphs } from './pelago-docx-paragraphs'
import { WORD_NS } from './pelago-docx-styles'
import { applyDirectParagraphLayoutPatch } from './pelago-docx-layout-direct'
import { parseDocxLayoutPatch, type DocxLayoutPatch } from './pelago-docx-layout-patch'
import { applyStylesXmlPatch } from './pelago-docx-layout-styles'
import {
  ensureRootNamespaces,
  removeTagAttr,
  SECTPR_ORDER,
  upsertOrderedChild,
  upsertTagAttr
} from './pelago-docx-xml-mutate'
import {
  applySpanEdits,
  findDirectChildSpans,
  findElementSpans,
  type XmlTextEdit
} from './pelago-docx-xml-span'

const WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml'

function allocateHeaderFooterPart(pkg: DocxPackage, kind: 'header' | 'footer'): { partPath: string; target: string } {
  let n = 1
  while (pkg.hasPart(`word/${kind}${n}.xml`)) {
    n += 1
  }
  return { partPath: `word/${kind}${n}.xml`, target: `${kind}${n}.xml` }
}

function updateSectionGeometry(
  pkg: DocxPackage,
  patch: DocxLayoutPatch,
  notes: string[]
): void {
  if (patch.marginTwips === undefined && !patch.page) {
    return
  }
  let docXml = pkg.readXml(pkg.mainPartPath) ?? ''
  const sectPrs = findElementSpans(docXml, new Set(['sectPr']))
  if (sectPrs.length === 0) {
    const body = findElementSpans(docXml, new Set(['body']))[0]
    if (!body) {
      notes.push('no <w:sectPr> found to update page size or margins')
      return
    }
    docXml = `${docXml.slice(0, body.closeStart)}<w:sectPr/>${docXml.slice(body.closeStart)}`
  }
  const activeSects = findElementSpans(docXml, new Set(['sectPr']))
  const edits: XmlTextEdit[] = []
  for (const sp of activeSects) {
    let sectXml = docXml.slice(sp.start, sp.end)
    if (patch.page) {
      const existingPgSz = findDirectChildSpans(sectXml, sectXml.indexOf('>') + 1, sectXml.lastIndexOf('</w:sectPr>')).find(
        (c) => c.localName === 'pgSz'
      )
      let pgSzTag = existingPgSz ? sectXml.slice(existingPgSz.start, existingPgSz.end) : '<w:pgSz/>'
      pgSzTag = upsertTagAttr(pgSzTag, 'w:w', String(patch.page.widthTwips))
      pgSzTag = upsertTagAttr(pgSzTag, 'w:h', String(patch.page.heightTwips))
      pgSzTag =
        patch.page.orientation === 'landscape'
          ? upsertTagAttr(pgSzTag, 'w:orient', 'landscape')
          : removeTagAttr(pgSzTag, 'w:orient')
      sectXml = upsertOrderedChild(sectXml, 'w:sectPr', 'pgSz', pgSzTag, SECTPR_ORDER)
    }
    if (patch.marginTwips !== undefined) {
      const m = patch.marginTwips
      const hf = Math.min(720, Math.floor(m / 2))
      const existingPgMar = findDirectChildSpans(sectXml, sectXml.indexOf('>') + 1, sectXml.lastIndexOf('</w:sectPr>')).find(
        (c) => c.localName === 'pgMar'
      )
      let pgMarTag = existingPgMar
        ? sectXml.slice(existingPgMar.start, existingPgMar.end)
        : '<w:pgMar w:gutter="0"/>'
      pgMarTag = upsertTagAttr(pgMarTag, 'w:top', String(m))
      pgMarTag = upsertTagAttr(pgMarTag, 'w:right', String(m))
      pgMarTag = upsertTagAttr(pgMarTag, 'w:bottom', String(m))
      pgMarTag = upsertTagAttr(pgMarTag, 'w:left', String(m))
      pgMarTag = upsertTagAttr(pgMarTag, 'w:header', String(hf))
      pgMarTag = upsertTagAttr(pgMarTag, 'w:footer', String(hf))
      sectXml = upsertOrderedChild(sectXml, 'w:sectPr', 'pgMar', pgMarTag, SECTPR_ORDER)
    }
    edits.push({ start: sp.start, end: sp.end, replacement: sectXml })
  }
  pkg.writeXml(pkg.mainPartPath, applySpanEdits(docXml, edits))
  if (activeSects.length > 1) {
    notes.push(`applied page/margins to all ${activeSects.length} sections`)
  }
}

function updateHeaderOrFooter(
  pkg: DocxPackage,
  kind: 'header' | 'footer',
  patch: DocxLayoutPatch,
  notes: string[],
  writtenFooterParts?: string[]
): void {
  const refLocalName = kind === 'header' ? 'headerReference' : 'footerReference'
  const wantHeader = kind === 'header' ? patch.header : undefined
  const wantFooter = kind === 'footer' ? patch.footer : undefined
  const wantPageNums = kind === 'footer' ? patch.pageNumbers : undefined
  if (kind === 'header' && wantHeader === undefined) {
    return
  }
  if (kind === 'footer' && wantFooter === undefined && wantPageNums === undefined) {
    return
  }

  let docXml = pkg.readXml(pkg.mainPartPath) ?? ''
  const sectPrs = findElementSpans(docXml, new Set(['sectPr']))
  if (sectPrs.length === 0) {
    notes.push(`cannot set ${kind}: document has no section properties`)
    return
  }

  const relMap = new Map(pkg.readPartRels(pkg.mainPartPath).map((r) => [r.id, r]))
  const defaultRefs: { sectIndex: number; refStart: number; refEnd: number; relId: string; partPath: string }[] = []
  let hasTitlePg = false
  let hasSpecialTypeRef = false

  for (let i = 0; i < sectPrs.length; i += 1) {
    const sp = sectPrs[i]!
    const children = findDirectChildSpans(docXml, sp.openEnd, sp.closeStart)
    if (children.some((c) => c.localName === 'titlePg')) {
      hasTitlePg = true
    }
    for (const c of children) {
      if (c.localName !== refLocalName) {
        continue
      }
      const refType = (extractXmlAttr(c.attrs, 'w:type') ?? extractXmlAttr(c.attrs, 'type') ?? 'default').toLowerCase()
      const relId = extractXmlAttr(c.attrs, 'r:id') ?? ''
      if (refType !== 'default') {
        hasSpecialTypeRef = true
        continue
      }
      const rel = relMap.get(relId)
      if (rel && rel.targetMode !== 'External') {
        defaultRefs.push({
          sectIndex: i,
          refStart: c.start,
          refEnd: c.end,
          relId,
          partPath: resolvePartTargetPath(pkg.mainPartPath, rel.target)
        })
      }
    }
  }

  if (hasTitlePg || hasSpecialTypeRef) {
    notes.push(`separate first-page or even-page ${kind} was kept unchanged`)
  }

  // Determine existing footer/page_numbers so toggling one preserves the other.
  const existingPartXmls = defaultRefs.map((r) => pkg.readXml(r.partPath)).filter((x): x is string => Boolean(x))
  const existingInfo = inspectDocxHeadersFooters(
    kind === 'header' ? { headerXmls: existingPartXmls } : { footerXmls: existingPartXmls }
  )
  const finalHeader = wantHeader ?? ''
  const finalFooter = wantFooter !== undefined ? wantFooter : (existingInfo.footerText ?? '')
  const finalPageNums = wantPageNums !== undefined ? wantPageNums : existingInfo.hasPageNumbers
  const shouldClear = kind === 'header' ? finalHeader === '' : finalFooter === '' && !finalPageNums

  if (shouldClear) {
    if (defaultRefs.length === 0) {
      return
    }
    const edits: XmlTextEdit[] = defaultRefs.map((r) => ({ start: r.refStart, end: r.refEnd, replacement: '' }))
    pkg.writeXml(pkg.mainPartPath, applySpanEdits(docXml, edits))
    for (const r of defaultRefs) {
      pkg.removePartRel(pkg.mainPartPath, r.relId)
      if (!pkg.isPartReferencedByAnyRel(r.partPath)) {
        pkg.deletePart(r.partPath)
        pkg.removeOverrideContentType(r.partPath)
      }
    }
    return
  }

  const sampleText =
    indexPartParagraphs(docXml, pkg.mainPartPath, 'body')
      .map((p) => p.text)
      .join(' ') || `${finalHeader} ${finalFooter}`
  const estimatedPages =
    kind === 'footer' && finalPageNums
      ? estimatedDocxPageCount(
          analyzeDocxParts({
            docXml,
            stylesXml: pkg.readXml('word/styles.xml'),
            appXml: null
          }).pages
        )
      : 1
  const newPartXml =
    kind === 'header'
      ? buildDocxHeaderXml(WORD_NS, OFFICE_REL_NS, finalHeader)
      : buildDocxFooterXml(WORD_NS, OFFICE_REL_NS, {
          footer: finalFooter || undefined,
          pageNumbers: finalPageNums,
          isChinese: isChineseDominantText(sampleText),
          estimatedPages
        })

  if (defaultRefs.length > 0) {
    const updatedParts = new Set<string>()
    for (const r of defaultRefs) {
      if (updatedParts.has(r.partPath)) {
        continue
      }
      updatedParts.add(r.partPath)
      const current = pkg.readXml(r.partPath) ?? ''
      if (current.includes('<w:drawing') || current.includes('<w:pict')) {
        notes.push(
          `existing ${kind} (${r.partPath.split('/').pop()}) contains an image/drawing and was kept unchanged; edit it via replace or remove the image first`
        )
        continue
      }
      pkg.writeXml(r.partPath, newPartXml)
      if (kind === 'footer' && finalPageNums) {
        writtenFooterParts?.push(r.partPath)
      }
    }
    return
  }

  // Create a new header/footer part and attach it to the first section (subsequent sections inherit automatically).
  const { partPath, target } = allocateHeaderFooterPart(pkg, kind)
  pkg.writeXml(partPath, newPartXml)
  if (kind === 'footer' && finalPageNums) {
    writtenFooterParts?.push(partPath)
  }
  const relId = pkg.addPartRel(pkg.mainPartPath, {
    type: `${OFFICE_REL_NS}/${kind}`,
    target
  })
  pkg.ensureOverrideContentType(partPath, `${WORD_TYPE}.${kind}+xml`)
  const firstSect = sectPrs[0]!
  const updatedSect = upsertOrderedChild(
    docXml.slice(firstSect.start, firstSect.end),
    'w:sectPr',
    refLocalName,
    `<w:${refLocalName} w:type="default" r:id="${relId}"/>`,
    SECTPR_ORDER,
    false
  )
  docXml = docXml.slice(0, firstSect.start) + updatedSect + docXml.slice(firstSect.end)
  docXml = ensureRootNamespaces(docXml, 'document', { r: OFFICE_REL_NS })
  pkg.writeXml(pkg.mainPartPath, docXml)
}

function summarizePatch(patch: DocxLayoutPatch): string {
  const parts: string[] = []
  if (patch.fontSizePt !== undefined) { parts.push(`font_size=${patch.fontSizePt}pt`) }
  if (patch.lineSpacing !== undefined) { parts.push(`line_spacing=${patch.lineSpacing}x`) }
  if (patch.spaceAfterPt !== undefined) { parts.push(`space_after=${patch.spaceAfterPt}pt`) }
  if (patch.firstLineIndentChars !== undefined) { parts.push(`first_line_indent=${patch.firstLineIndentChars}`) }
  if (patch.align) { parts.push(`align=${patch.align}`) }
  if (patch.headingAlign) { parts.push(`heading_align=${patch.headingAlign}`) }
  if (patch.marginsCm !== undefined) { parts.push(`margins=${patch.marginsCm}cm`) }
  if (patch.page) { parts.push(`page=${patch.page.paper} ${patch.page.orientation}`) }
  if (patch.header !== undefined) { parts.push(patch.header ? `header="${patch.header}"` : 'header=(cleared)') }
  if (patch.footer !== undefined) { parts.push(patch.footer ? `footer="${patch.footer}"` : 'footer=(cleared)') }
  if (patch.pageNumbers !== undefined) { parts.push(`page_numbers=${patch.pageNumbers}`) }
  return parts.join(', ')
}

export function applyDocxLayoutChange(
  pkg: DocxPackage,
  changeNumber: number,
  rawLayout: Record<string, unknown>
): { summary: string; notes: string[]; writtenFooterParts: string[] } {
  const patch = parseDocxLayoutPatch(rawLayout, changeNumber)
  const notes: string[] = []
  const writtenFooterParts: string[] = []
  const needsTypo =
    patch.fontSizePt !== undefined ||
    patch.lineSpacing !== undefined ||
    patch.spaceAfterPt !== undefined ||
    patch.firstLineIndentChars !== undefined ||
    patch.align !== undefined ||
    patch.headingAlign !== undefined
  if (needsTypo) {
    const catalog = applyStylesXmlPatch(pkg, patch)
    applyDirectParagraphLayoutPatch(pkg, patch, catalog, notes)
  }
  updateSectionGeometry(pkg, patch, notes)
  updateHeaderOrFooter(pkg, 'header', patch, notes)
  updateHeaderOrFooter(pkg, 'footer', patch, notes, writtenFooterParts)
  const suffix = notes.length > 0 ? ` (Note: ${notes.join('; ')})` : ''
  return { summary: `Updated layout: ${summarizePatch(patch)}${suffix}`, notes, writtenFooterParts }
}
