// Adds a new slide inheriting template layouts/styles, or matching Pelago summary style, syncing sections/shows/app.xml.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { upsertTagAttr } from '../pelago-office-files/pelago-docx-xml-mutate'
import { findDirectChildSpans, findElementSpans } from '../pelago-office-files/pelago-docx-xml-span'
import { escapeOfficeXml, OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import {
  buildPelagoSummarySlideXml,
  cloneMostSimilarSlide
} from './pelago-pptx-edit-add-slide-fallback'
import {
  chooseSlideLayoutForAdd,
  inspectDeckSlideLayouts,
  type InspectedSlideLayout,
  type LayoutPlaceholderSpec
} from './pelago-pptx-edit-add-slide-layout'
import { applyPptxSetBullets, applyPptxSetNotes, applyPptxSetTitle } from './pelago-pptx-edit-content'
import { OFFICE_REL_NS, resolvePartTargetPath, type PptxPackage } from './pelago-pptx-edit-package'
import {
  findPresSldIdLst,
  nextSlideId,
  SLIDE_CONTENT_TYPE,
  syncCustShowsOnAddSlide,
  updateSectionLst
} from './pelago-pptx-edit-slide-parts'

export type PptxAddSlideChange = {
  kind: 'add_slide'
  add_slide: {
    after: number | 'end'
    title: string
    bullets?: string[]
    notes?: string
    layout?: string
  }
}

const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/
const SKIP_SCAN = new Set(['Fallback'])
const CLONED_REL_REF_RE = /\br:(id|embed|link|blip)="([^"]+)"/g
const EXCLUDED_CLONE_REL_SUFFIXES = ['/slidelayout', '/notesslide', '/chart', '/tags', '/comments', '/slide']

function copyReferencedSlideRels(
  pkg: PptxPackage,
  sourceSlidePath: string,
  newSlidePath: string,
  slideXml: string
): string {
  const srcRels = new Map(pkg.readPartRels(sourceSlidePath).map((r) => [r.id, r]))
  const remap = new Map<string, string>()
  for (const m of slideXml.matchAll(CLONED_REL_REF_RE)) {
    const oldId = m[2]!
    if (remap.has(oldId)) {
      continue
    }
    const rel = srcRels.get(oldId)
    if (!rel) {
      continue
    }
    const typeLow = rel.type.toLowerCase()
    if (EXCLUDED_CLONE_REL_SUFFIXES.some((s) => typeLow.endsWith(s))) {
      continue
    }
    const target =
      rel.targetMode === 'External'
        ? rel.target
        : pkg.relativeTarget(newSlidePath, resolvePartTargetPath(sourceSlidePath, rel.target))
    const newId = pkg.addPartRel(newSlidePath, {
      type: rel.type,
      target,
      external: rel.targetMode === 'External'
    })
    remap.set(oldId, newId)
  }
  if (remap.size === 0) {
    return slideXml
  }
  return slideXml.replace(CLONED_REL_REF_RE, (full, attr: string, oldId: string) => {
    const nextId = remap.get(oldId)
    return nextId ? `r:${attr}="${nextId}"` : full
  })
}

function detectDeckLang(pkg: PptxPackage, title: string, bullets?: readonly string[]): string {
  const sample = `${title} ${(bullets ?? []).join(' ')}`
  if (CJK_RE.test(sample)) {
    return 'zh-CN'
  }
  for (const s of pkg.listSlides().slice(0, 5)) {
    const xml = pkg.readXml(s.partPath) ?? ''
    const rPr = findElementSpans(xml, new Set(['rPr', 'endParaRPr']), { skipLocalNames: SKIP_SCAN })[0]
    const lang = rPr ? extractXmlAttr(rPr.attrs, 'lang') : null
    if (lang) {
      return lang
    }
  }
  return 'en-US'
}

function buildInheritedPlaceholderShape(args: {
  shapeId: number
  ph: LayoutPlaceholderSpec
  lines: readonly string[]
  lang: string
  fallbackName: string
}): string {
  const name = args.ph.name || args.fallbackName
  const phTag = args.ph.phAttrs ? `<p:ph ${args.ph.phAttrs}/>` : '<p:ph/>'
  const paras = (args.lines.length > 0 ? args.lines : [''])
    .map((line) =>
      line
        ? `<a:p><a:r><a:rPr lang="${escapeOfficeXml(args.lang)}" dirty="0"/><a:t>${escapeOfficeXml(line)}</a:t></a:r><a:endParaRPr lang="${escapeOfficeXml(args.lang)}" dirty="0"/></a:p>`
        : `<a:p><a:endParaRPr lang="${escapeOfficeXml(args.lang)}" dirty="0"/></a:p>`
    )
    .join('')
  return [
    '<p:sp>',
    '<p:nvSpPr>',
    `<p:cNvPr id="${args.shapeId}" name="${escapeOfficeXml(name)}"/>`,
    '<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>',
    `<p:nvPr>${phTag}</p:nvPr>`,
    '</p:nvSpPr>',
    '<p:spPr/>',
    `<p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody>`,
    '</p:sp>'
  ].join('')
}

function buildTemplateSlideXml(args: {
  layout: InspectedSlideLayout
  title: string
  bullets?: readonly string[]
  lang: string
  changeNumber: number
}): string {
  const shapes: string[] = []
  let nextId = 2
  const titleLines = args.title.replace(/\r\n?/g, '\n').split('\n')
  if (args.title && !args.layout.titlePh) {
    throw new OfficeInputError(
      `Change #${args.changeNumber} (add_slide): layout "${args.layout.name || args.layout.layoutType}" has no title placeholder. Omit "layout" or pick a layout that includes a title.`
    )
  }
  if (args.bullets && args.bullets.length > 0 && args.layout.bodyPhs.length === 0) {
    throw new OfficeInputError(
      `Change #${args.changeNumber} (add_slide): layout "${args.layout.name || args.layout.layoutType}" has no content/body placeholder for bullets. Omit "layout" or pick a layout with content.`
    )
  }
  if (args.layout.titlePh) {
    shapes.push(
      buildInheritedPlaceholderShape({
        shapeId: nextId++,
        ph: args.layout.titlePh,
        lines: titleLines,
        lang: args.lang,
        fallbackName: 'Title 1'
      })
    )
  }
  if (args.bullets && args.bullets.length > 0 && args.layout.bodyPhs[0]) {
    shapes.push(
      buildInheritedPlaceholderShape({
        shapeId: nextId++,
        ph: args.layout.bodyPhs[0],
        lines: args.bullets,
        lang: args.lang,
        fallbackName: 'Content Placeholder 2'
      })
    )
  }
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">',
    '<p:cSld><p:spTree>',
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>',
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>',
    shapes.join(''),
    '</p:spTree></p:cSld>',
    '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>',
    '</p:sld>'
  ].join('')
}

/** Inserts a new slide using the deck's own template layout (or Pelago summary style) and syncs all presentation indices. */
export function applyPptxAddSlide(
  pkg: PptxPackage,
  changeNumber: number,
  op: PptxAddSlideChange['add_slide']
): string {
  const priorSlides = pkg.listSlides()
  const insertAfter = op.after === 'end' ? priorSlides.length : op.after
  if (!Number.isInteger(insertAfter) || insertAfter < 0 || insertAfter > priorSlides.length) {
    throw new OfficeInputError(
      `Change #${changeNumber} (add_slide): "after": ${String(op.after)} is out of range (0..${priorSlides.length} or "end").`
    )
  }

  const hasBullets = Boolean(op.bullets && op.bullets.length > 0)
  const layouts = inspectDeckSlideLayouts(pkg)
  const choice = chooseSlideLayoutForAdd({
    pkg,
    layouts,
    hasBullets,
    requestedLayout: op.layout,
    changeNumber
  })

  const newSlideNum = insertAfter + 1
  const newSlidePath = pkg.allocateNumberedPart('ppt/slides', 'slide', 'xml')
  let slideXml: string
  let layoutPath: string
  let clonedFromPath: string | null = null
  let styleLabel: string
  let needsTitleFill = false
  let needsBodyFill = false

  if (choice.kind === 'layout') {
    const lang = detectDeckLang(pkg, op.title, op.bullets)
    slideXml = buildTemplateSlideXml({
      layout: choice.layout,
      title: op.title,
      bullets: op.bullets,
      lang,
      changeNumber
    })
    layoutPath = choice.layout.partPath
    styleLabel = `layout "${choice.layout.name || choice.layout.layoutType || 'template'}"`
  } else if (choice.kind === 'pelago_summary') {
    const built = buildPelagoSummarySlideXml(pkg, op.title, op.bullets, newSlideNum)
    slideXml = built.slideXml
    layoutPath = built.layoutPath
    styleLabel = 'Pelago summary style'
    needsTitleFill = built.needsTitleFill
    needsBodyFill = built.needsBodyFill
  } else {
    const cloned = cloneMostSimilarSlide(pkg, hasBullets)
    slideXml = cloned.slideXml
    layoutPath = cloned.layoutPath
    clonedFromPath = cloned.sourceSlidePath
    styleLabel = 'cloned template slide'
    needsTitleFill = true
    needsBodyFill = hasBullets
  }

  pkg.ensureOverrideContentType(newSlidePath, SLIDE_CONTENT_TYPE)
  pkg.addPartRel(newSlidePath, {
    type: `${OFFICE_REL_NS}/slideLayout`,
    target: pkg.relativeTarget(newSlidePath, layoutPath)
  })
  if (clonedFromPath) {
    slideXml = copyReferencedSlideRels(pkg, clonedFromPath, newSlidePath, slideXml)
  }
  pkg.writeXml(newSlidePath, slideXml)

  let presXml = pkg.readXml(pkg.mainPartPath) ?? ''
  const newSlideId = nextSlideId(presXml)
  const newRId = pkg.addPartRel(pkg.mainPartPath, {
    type: `${OFFICE_REL_NS}/slide`,
    target: pkg.relativeTarget(pkg.mainPartPath, newSlidePath)
  })
  const sldIdLst = findPresSldIdLst(presXml)
  if (!sldIdLst) {
    throw new OfficeInputError(`Change #${changeNumber} (add_slide): presentation has no sldIdLst.`)
  }
  const sldSpans = findDirectChildSpans(presXml, sldIdLst.openEnd, sldIdLst.closeStart).filter(
    (c) => c.localName === 'sldId'
  )
  let newTag = '<p:sldId/>'
  newTag = upsertTagAttr(newTag, 'id', newSlideId)
  newTag = upsertTagAttr(newTag, 'r:id', newRId)

  const insertAt = insertAfter === 0 ? sldSpans[0]!.start : sldSpans[insertAfter - 1]!.end
  presXml = presXml.slice(0, insertAt) + newTag + presXml.slice(insertAt)

  const anchorSlide = insertAfter === 0 ? priorSlides[0]! : priorSlides[insertAfter - 1]!
  presXml = updateSectionLst(presXml, {
    kind: insertAfter === 0 ? 'insert_before' : 'insert_after',
    anchorSlideId: anchorSlide.slideId,
    newSlideId
  })
  presXml = syncCustShowsOnAddSlide(
    presXml,
    priorSlides.map((s) => s.rId),
    anchorSlide.rId,
    newRId,
    insertAfter === 0 ? 'before' : 'after'
  )
  pkg.writeXml(pkg.mainPartPath, presXml)

  if (needsTitleFill) {
    applyPptxSetTitle(pkg, changeNumber, newSlideNum, op.title)
  }
  if (needsBodyFill && op.bullets) {
    applyPptxSetBullets(pkg, changeNumber, newSlideNum, op.bullets)
  }
  if (op.notes !== undefined && op.notes.length > 0) {
    applyPptxSetNotes(pkg, changeNumber, newSlideNum, op.notes)
  }
  pkg.updateAppXmlCounts()
  return `Added slide ${newSlideNum} "${op.title.slice(0, 60)}" using ${styleLabel}${hasBullets ? ` (${op.bullets!.length} bullets)` : ''}${op.notes ? ' + notes' : ''}`
}
