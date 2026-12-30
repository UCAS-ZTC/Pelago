// Slide title, body-placeholder bullets, and speaker notes editors for .pptx (preserving existing formatting).
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { clipText } from '../pelago-office-files/pelago-docx-text-match'
import {
  findDirectChildSpans,
  findElementSpans,
  type XmlSpan
} from '../pelago-office-files/pelago-docx-xml-span'
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import { OFFICE_REL_NS, resolvePartTargetPath, type PptxPackage } from './pelago-pptx-edit-package'
import {
  buildDrawingParagraphXml,
  buildListParagraphsXml,
  extractTxBodyTemplate,
  replaceTxBodyParagraphs
} from './pelago-pptx-edit-text'
import { buildNotesSlideXml } from './pelago-pptx-xml-helpers'

const SKIP_SCAN = new Set(['Fallback'])
const TITLE_PH_TYPES = new Set(['title', 'ctrTitle'])
const NON_BODY_PH_TYPES = new Set(['title', 'ctrTitle', 'subTitle', 'ftr', 'dt', 'sldNum', 'hdr', 'pic', 'tbl', 'chart'])
const NOTES_SKIP_PH_TYPES = new Set(['sldImg', 'sldNum', 'hdr', 'ftr', 'dt'])
const FOOTER_SHAPE_NAMES = new Set(['slide-number', 'grounding-footer'])
const TITLE_SHAPE_NAME_RE = /^(?:slide-title|cover-title|title\b|\u6807\u9898|\u6a19\u984c)/i
const BODY_SHAPE_NAME_RE = /^(?:slide-body|kpi-takeaways|chart-insights|col-left|content placeholder|text placeholder|\u5185\u5bb9\u5360\u4f4d\u7b26|\u6587\u672c\u5360\u4f4d\u7b26)/i

const NOTES_SLIDE_CT = 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml'
const NOTES_MASTER_CT = 'application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml'

const DEFAULT_NOTES_MASTER_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<p:notesMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
  '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
  '</p:spTree></p:cSld>' +
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
  '</p:notesMaster>'

type SlideTextShape = {
  span: XmlSpan
  txBody: XmlSpan
  name: string
  phType: string | null
  phIdx: string | null
  hasPh: boolean
  y: number
  fontSz: number
}

function collectTopLevelTextShapes(xml: string): SlideTextShape[] {
  const spTree = findElementSpans(xml, new Set(['spTree']), { skipLocalNames: SKIP_SCAN })[0]
  if (!spTree) {
    return []
  }
  const out: SlideTextShape[] = []
  const visit = (rangeStart: number, rangeEnd: number): void => {
    for (const child of findDirectChildSpans(xml, rangeStart, rangeEnd)) {
      if (SKIP_SCAN.has(child.localName)) {
        continue
      }
      if (child.localName === 'AlternateContent') {
        const choice = findDirectChildSpans(xml, child.openEnd, child.closeStart).find(
          (c) => c.localName === 'Choice'
        )
        if (choice) {
          visit(choice.openEnd, choice.closeStart)
        }
        continue
      }
      if (child.localName !== 'sp') {
        continue
      }
      const sub = findDirectChildSpans(xml, child.openEnd, child.closeStart)
      const txBody = sub.find((c) => c.localName === 'txBody')
      if (!txBody) {
        continue
      }
      const nvSpPr = sub.find((c) => c.localName === 'nvSpPr')
      const spPr = sub.find((c) => c.localName === 'spPr')
      const cNvPr = nvSpPr
        ? findElementSpans(xml, new Set(['cNvPr']), { rangeStart: nvSpPr.openEnd, rangeEnd: nvSpPr.closeStart })[0]
        : undefined
      const ph = nvSpPr
        ? findElementSpans(xml, new Set(['ph']), { rangeStart: nvSpPr.openEnd, rangeEnd: nvSpPr.closeStart })[0]
        : undefined
      const off = spPr
        ? findElementSpans(xml, new Set(['off']), { rangeStart: spPr.openEnd, rangeEnd: spPr.closeStart })[0]
        : undefined
      const firstRPr = findElementSpans(xml, new Set(['rPr']), {
        rangeStart: txBody.openEnd,
        rangeEnd: txBody.closeStart
      })[0]
      const yVal = off ? Number.parseInt(extractXmlAttr(off.attrs, 'y') ?? '', 10) : Number.MAX_SAFE_INTEGER
      const szVal = firstRPr ? Number.parseInt(extractXmlAttr(firstRPr.attrs, 'sz') ?? '', 10) : 0
      out.push({
        span: child,
        txBody,
        name: (cNvPr ? extractXmlAttr(cNvPr.attrs, 'name') : null)?.trim() ?? '',
        phType: ph ? extractXmlAttr(ph.attrs, 'type') : null,
        phIdx: ph ? extractXmlAttr(ph.attrs, 'idx') : null,
        hasPh: ph !== undefined,
        y: Number.isFinite(yVal) ? yVal : Number.MAX_SAFE_INTEGER,
        fontSz: Number.isFinite(szVal) ? szVal : 0
      })
    }
  }
  visit(spTree.openEnd, spTree.closeStart)
  return out
}

function findTitleShape(shapes: readonly SlideTextShape[]): SlideTextShape | null {
  const byPh = shapes.find((s) => s.phType !== null && TITLE_PH_TYPES.has(s.phType))
  if (byPh) {
    return byPh
  }
  const byName = shapes.find((s) => TITLE_SHAPE_NAME_RE.test(s.name))
  if (byName) {
    return byName
  }
  const candidates = shapes.filter(
    (s) =>
      (!s.phType || !NON_BODY_PH_TYPES.has(s.phType)) &&
      !FOOTER_SHAPE_NAMES.has(s.name.toLowerCase())
  )
  if (candidates.length === 0) {
    return null
  }
  return [...candidates].sort((a, b) => a.y - b.y || b.fontSz - a.fontSz)[0]!
}

function findBodyPlaceholderShape(shapes: readonly SlideTextShape[]): SlideTextShape | null {
  const byBodyPh = shapes.find((s) => s.phType === 'body')
  if (byBodyPh) {
    return byBodyPh
  }
  // PowerPoint "Title and Content" object placeholder uses `<p:ph idx="1"/>` with omitted `type` or `type="obj"`.
  const byObjPh = shapes.find(
    (s) => s.hasPh && (s.phType === null || s.phType === 'obj') && !TITLE_SHAPE_NAME_RE.test(s.name)
  )
  if (byObjPh) {
    return byObjPh
  }
  const byName = shapes.find((s) => BODY_SHAPE_NAME_RE.test(s.name))
  if (byName) {
    return byName
  }
  const titleShape = findTitleShape(shapes)
  const fallback = shapes.filter(
    (s) =>
      s !== titleShape &&
      (!s.phType || !NON_BODY_PH_TYPES.has(s.phType)) &&
      !FOOTER_SHAPE_NAMES.has(s.name.toLowerCase()) &&
      !/subtitle/i.test(s.name)
  )
  return fallback.length === 1 ? fallback[0]! : null
}

/** Updates a slide's title shape while preserving its existing paragraph and run formatting. */
export function applyPptxSetTitle(
  pkg: PptxPackage,
  changeNumber: number,
  slideNum: number,
  title: string
): string {
  const slideRef = pkg.getSlide(slideNum, changeNumber, 'set_title')
  const xml = pkg.readXml(slideRef.partPath) ?? ''
  const shapes = collectTopLevelTextShapes(xml)
  const target = findTitleShape(shapes)
  if (!target) {
    throw new OfficeInputError(
      `Change #${changeNumber} (set_title): slide ${slideNum} has no title placeholder or text shape.`
    )
  }
  const template = extractTxBodyTemplate(xml, target.txBody, false)
  const lines = title.replace(/\r\n?/g, '\n').split('\n')
  const newParas = lines.map((ln) => buildDrawingParagraphXml(ln, template)).join('')
  pkg.writeXml(slideRef.partPath, replaceTxBodyParagraphs(xml, target.txBody, newParas))
  return `Set slide ${slideNum} title to "${clipText(title, 60)}"`
}

/** Replaces the bullet list in a slide's body placeholder, inheriting the first item's formatting. */
export function applyPptxSetBullets(
  pkg: PptxPackage,
  changeNumber: number,
  slideNum: number,
  bullets: readonly string[]
): string {
  const slideRef = pkg.getSlide(slideNum, changeNumber, 'bullets')
  const xml = pkg.readXml(slideRef.partPath) ?? ''
  const shapes = collectTopLevelTextShapes(xml)
  const target = findBodyPlaceholderShape(shapes)
  if (!target) {
    throw new OfficeInputError(
      `Change #${changeNumber} (bullets): slide ${slideNum} has no body/content placeholder for bullets. Use "replace" to edit specific text instead.`
    )
  }
  const newParas = buildListParagraphsXml(xml, target.txBody, bullets.length > 0 ? bullets : [''])
  pkg.writeXml(slideRef.partPath, replaceTxBodyParagraphs(xml, target.txBody, newParas))
  return `Updated slide ${slideNum} bullets (${bullets.length} item${bullets.length === 1 ? '' : 's'})`
}

function ensureNotesMaster(pkg: PptxPackage): string {
  const existing = pkg
    .readPartRels(pkg.mainPartPath)
    .find((r) => r.targetMode !== 'External' && r.type.toLowerCase().endsWith('/notesmaster'))
  if (existing) {
    const resolved = resolvePartTargetPath(pkg.mainPartPath, existing.target)
    if (pkg.hasPart(resolved)) {
      return resolved
    }
  }
  const nmPath = pkg.allocateNumberedPart('ppt/notesMasters', 'notesMaster', 'xml')
  pkg.writeXml(nmPath, DEFAULT_NOTES_MASTER_XML)
  pkg.ensureOverrideContentType(nmPath, NOTES_MASTER_CT)

  const themeRel = pkg
    .readPartRels(pkg.mainPartPath)
    .find((r) => r.targetMode !== 'External' && r.type.toLowerCase().endsWith('/theme'))
  const themePath = themeRel ? resolvePartTargetPath(pkg.mainPartPath, themeRel.target) : 'ppt/theme/theme1.xml'
  if (pkg.hasPart(themePath)) {
    pkg.addPartRel(nmPath, {
      type: `${OFFICE_REL_NS}/theme`,
      target: pkg.relativeTarget(nmPath, themePath)
    })
  }
  const nmRId = pkg.addPartRel(pkg.mainPartPath, {
    type: `${OFFICE_REL_NS}/notesMaster`,
    target: pkg.relativeTarget(pkg.mainPartPath, nmPath)
  })
  const presXml = pkg.readXml(pkg.mainPartPath) ?? ''
  const nmLst = findElementSpans(presXml, new Set(['notesMasterIdLst']))[0]
  const nmTag = `<p:notesMasterIdLst><p:notesMasterId r:id="${nmRId}"/></p:notesMasterIdLst>`
  if (!nmLst) {
    const sldMasterLst = findElementSpans(presXml, new Set(['sldMasterIdLst']))[0]
    const sldIdLst = findElementSpans(presXml, new Set(['sldIdLst']), {
      skipLocalNames: new Set(['extLst', 'Fallback'])
    })[0]
    const insertAt = sldMasterLst ? sldMasterLst.end : (sldIdLst?.start ?? -1)
    if (insertAt !== -1) {
      pkg.writeXml(pkg.mainPartPath, presXml.slice(0, insertAt) + nmTag + presXml.slice(insertAt))
    }
  } else if (findDirectChildSpans(presXml, nmLst.openEnd, nmLst.closeStart).every((c) => c.localName !== 'notesMasterId')) {
    pkg.writeXml(pkg.mainPartPath, presXml.slice(0, nmLst.start) + nmTag + presXml.slice(nmLst.end))
  }
  return nmPath
}

/** Updates a slide's speaker notes, creating a valid notesSlide (+ notesMaster if needed) when absent. */
export function applyPptxSetNotes(
  pkg: PptxPackage,
  changeNumber: number,
  slideNum: number,
  notes: string
): string {
  const slideRef = pkg.getSlide(slideNum, changeNumber, 'notes')
  const existingNotesPath = pkg.resolveSlideNotesPath(slideRef.partPath)

  if (existingNotesPath) {
    const notesXml = pkg.readXml(existingNotesPath) ?? ''
    const shapes = collectTopLevelTextShapes(notesXml)
    const bodyShape =
      shapes.find((s) => s.phType === 'body') ??
      shapes.find((s) => !s.phType || !NOTES_SKIP_PH_TYPES.has(s.phType))
    if (!bodyShape) {
      throw new OfficeInputError(
        `Change #${changeNumber} (notes): slide ${slideNum} notes page has no editable notes body placeholder.`
      )
    }
    const template = extractTxBodyTemplate(notesXml, bodyShape.txBody, false)
    const lines = notes.length > 0 ? notes.replace(/\r\n?/g, '\n').split('\n') : ['']
    const newParas = lines.map((ln) => buildDrawingParagraphXml(ln, template)).join('')
    pkg.writeXml(existingNotesPath, replaceTxBodyParagraphs(notesXml, bodyShape.txBody, newParas))
    return `Updated speaker notes on slide ${slideNum}`
  }

  const nmPath = ensureNotesMaster(pkg)
  const newNotesPath = pkg.allocateNumberedPart('ppt/notesSlides', 'notesSlide', 'xml')
  pkg.writeXml(
    newNotesPath,
    buildNotesSlideXml({ slideNumber: slideNum, speakerNotes: notes, citations: [] })
  )
  pkg.ensureOverrideContentType(newNotesPath, NOTES_SLIDE_CT)
  pkg.addPartRel(newNotesPath, {
    type: `${OFFICE_REL_NS}/notesMaster`,
    target: pkg.relativeTarget(newNotesPath, nmPath)
  })
  pkg.addPartRel(newNotesPath, {
    type: `${OFFICE_REL_NS}/slide`,
    target: pkg.relativeTarget(newNotesPath, slideRef.partPath)
  })
  pkg.addPartRel(slideRef.partPath, {
    type: `${OFFICE_REL_NS}/notesSlide`,
    target: pkg.relativeTarget(slideRef.partPath, newNotesPath)
  })
  pkg.updateAppXmlCounts()
  return `Added speaker notes to slide ${slideNum}`
}
