// Presentation-level helpers for slide delete/move/duplicate: sections, custom shows, cross-links & ref-counted GC.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import {
  applySpanEdits,
  findDirectChildSpans,
  findElementSpans,
  type XmlSpan,
  type XmlTextEdit
} from '../pelago-office-files/pelago-docx-xml-span'
import { escapeOfficeXml } from '../pelago-office-files/pelago-office-xml'
import {
  normalizePartPath,
  relsPathForPart,
  resolvePartTargetPath,
  type PptxPackage
} from './pelago-pptx-edit-package'

export {
  CHART_CONTENT_TYPE,
  cloneChartPart,
  cloneNotesPart,
  getContentTypeForPart,
  NOTES_CONTENT_TYPE,
  SLIDE_CONTENT_TYPE,
  TAGS_CONTENT_TYPE
} from './pelago-pptx-edit-slide-clone'

const PROTECTED_PREFIXES = [
  'ppt/slidemasters/',
  'ppt/slidelayouts/',
  'ppt/notesmasters/',
  'ppt/handoutmasters/',
  'ppt/theme/',
  'ppt/slides/',
  'docprops/',
  '_rels/'
]
const PROTECTED_EXACT = new Set([
  'ppt/presentation.xml',
  'ppt/presprops.xml',
  'ppt/viewprops.xml',
  'ppt/tablestyles.xml',
  '[content_types].xml'
])

function isProtectedPart(partPath: string): boolean {
  const low = normalizePartPath(partPath).toLowerCase()
  return PROTECTED_EXACT.has(low) || PROTECTED_PREFIXES.some((p) => low.startsWith(p))
}

export function findPresSldIdLst(presXml: string): XmlSpan | null {
  return (
    findElementSpans(presXml, new Set(['sldIdLst']), {
      skipLocalNames: new Set(['extLst', 'Fallback'])
    })[0] ?? null
  )
}

export function nextSlideId(presXml: string): string {
  const list = findPresSldIdLst(presXml)
  let maxId = 255
  if (list) {
    for (const el of findDirectChildSpans(presXml, list.openEnd, list.closeStart)) {
      if (el.localName === 'sldId') {
        const val = Number.parseInt(extractXmlAttr(el.attrs, 'id') ?? '', 10)
        if (Number.isFinite(val) && val > maxId) {
          maxId = val
        }
      }
    }
  }
  return String(maxId + 1)
}

export function removeDeletedSlideFromCustShows(presXml: string, deletedRId: string): string {
  const custShowLst = findElementSpans(presXml, new Set(['custShowLst']))[0]
  if (!custShowLst) {
    return presXml
  }
  const shows = findDirectChildSpans(presXml, custShowLst.openEnd, custShowLst.closeStart).filter(
    (c) => c.localName === 'custShow'
  )
  const showEdits: XmlTextEdit[] = []
  let remainingShows = 0

  for (const show of shows) {
    const sldLst = findDirectChildSpans(presXml, show.openEnd, show.closeStart).find(
      (c) => c.localName === 'sldLst'
    )
    if (!sldLst) {
      remainingShows += 1
      continue
    }
    const slds = findDirectChildSpans(presXml, sldLst.openEnd, sldLst.closeStart).filter(
      (c) => c.localName === 'sld'
    )
    const sldEdits: XmlTextEdit[] = []
    let keptSlds = 0
    for (const sld of slds) {
      if ((extractXmlAttr(sld.attrs, 'r:id') ?? '').trim() === deletedRId) {
        sldEdits.push({ start: sld.start, end: sld.end, replacement: '' })
      } else {
        keptSlds += 1
      }
    }
    if (sldEdits.length === 0) {
      remainingShows += 1
    } else if (keptSlds === 0) {
      showEdits.push({ start: show.start, end: show.end, replacement: '' })
    } else {
      remainingShows += 1
      showEdits.push(...sldEdits)
    }
  }

  if (showEdits.length === 0) {
    return presXml
  }
  if (remainingShows === 0) {
    return presXml.slice(0, custShowLst.start) + presXml.slice(custShowLst.end)
  }
  return applySpanEdits(presXml, showEdits)
}

/** Keeps full-deck `<p:custShow>` lists synchronized when a new slide is inserted. */
export function syncCustShowsOnAddSlide(
  presXml: string,
  priorSlideRIds: readonly string[],
  anchorRId: string,
  newRId: string,
  position: 'after' | 'before'
): string {
  const custShowLst = findElementSpans(presXml, new Set(['custShowLst']))[0]
  if (!custShowLst || priorSlideRIds.length === 0) {
    return presXml
  }
  const shows = findDirectChildSpans(presXml, custShowLst.openEnd, custShowLst.closeStart).filter(
    (c) => c.localName === 'custShow'
  )
  const edits: XmlTextEdit[] = []
  for (const show of shows) {
    const sldLst = findDirectChildSpans(presXml, show.openEnd, show.closeStart).find(
      (c) => c.localName === 'sldLst'
    )
    if (!sldLst) {
      continue
    }
    const slds = findDirectChildSpans(presXml, sldLst.openEnd, sldLst.closeStart).filter(
      (c) => c.localName === 'sld'
    )
    const present = new Set(slds.map((s) => (extractXmlAttr(s.attrs, 'r:id') ?? '').trim()))
    if (!priorSlideRIds.every((id) => present.has(id))) {
      continue
    }
    const anchor = slds.find((s) => (extractXmlAttr(s.attrs, 'r:id') ?? '').trim() === anchorRId)
    const tag = `<p:sld r:id="${escapeOfficeXml(newRId)}"/>`
    const at = anchor ? (position === 'before' ? anchor.start : anchor.end) : sldLst.closeStart
    edits.push({ start: at, end: at, replacement: tag })
  }
  return edits.length > 0 ? applySpanEdits(presXml, edits) : presXml
}

export function updateSectionLst(
  presXml: string,
  op:
    | { kind: 'delete'; slideId: string }
    | { kind: 'insert_after'; anchorSlideId: string; newSlideId: string }
    | { kind: 'insert_before'; anchorSlideId: string; newSlideId: string }
    | { kind: 'move'; movedSlideId: string; anchorSlideId: string; position: 'after' | 'before' }
): string {
  const secLst = findElementSpans(presXml, new Set(['sectionLst']))[0]
  if (!secLst) {
    return presXml
  }
  const colonIdx = secLst.tagName.indexOf(':')
  const prefix = colonIdx !== -1 ? `${secLst.tagName.slice(0, colonIdx)}:` : ''
  let chunk = presXml.slice(secLst.start, secLst.end)

  if (op.kind === 'delete' || op.kind === 'move') {
    const targetId = op.kind === 'delete' ? op.slideId : op.movedSlideId
    const edits: XmlTextEdit[] = []
    for (const el of findElementSpans(chunk, new Set(['sldId']))) {
      if ((extractXmlAttr(el.attrs, 'id') ?? '').trim() === targetId) {
        edits.push({ start: el.start, end: el.end, replacement: '' })
      }
    }
    if (edits.length > 0) {
      chunk = applySpanEdits(chunk, edits)
    }
  }

  if (op.kind === 'insert_after' || op.kind === 'insert_before' || op.kind === 'move') {
    const insertId = op.kind === 'move' ? op.movedSlideId : op.newSlideId
    const anchorId = op.anchorSlideId
    const pos = op.kind === 'move' ? op.position : op.kind === 'insert_before' ? 'before' : 'after'
    const newTag = `<${prefix}sldId id="${escapeOfficeXml(insertId)}"/>`
    const anchor = findElementSpans(chunk, new Set(['sldId'])).find(
      (el) => (extractXmlAttr(el.attrs, 'id') ?? '').trim() === anchorId
    )
    if (anchor) {
      const at = pos === 'before' ? anchor.start : anchor.end
      chunk = chunk.slice(0, at) + newTag + chunk.slice(at)
    } else {
      const firstList = findElementSpans(chunk, new Set(['sldIdLst']))[0]
      if (firstList) {
        if (firstList.selfClosing) {
          const open = chunk.slice(firstList.start, firstList.end - 2)
          chunk = `${chunk.slice(0, firstList.start)}${open}>${newTag}</${firstList.tagName}>${chunk.slice(firstList.end)}`
        } else {
          chunk = chunk.slice(0, firstList.closeStart) + newTag + chunk.slice(firstList.closeStart)
        }
      }
    }
  }

  return presXml.slice(0, secLst.start) + chunk + presXml.slice(secLst.end)
}

export function detachCrossSlideLinksToDeleted(pkg: PptxPackage, deletedSlidePath: string): void {
  const targetLow = normalizePartPath(deletedSlidePath).toLowerCase()
  for (const slide of pkg.listSlides()) {
    const rels = pkg.readPartRels(slide.partPath)
    const danglingIds = new Set<string>()
    for (const rel of rels) {
      if (
        rel.targetMode !== 'External' &&
        resolvePartTargetPath(slide.partPath, rel.target).toLowerCase() === targetLow
      ) {
        danglingIds.add(rel.id)
      }
    }
    if (danglingIds.size === 0) {
      continue
    }
    for (const id of danglingIds) {
      pkg.removePartRel(slide.partPath, id)
    }
    const xml = pkg.readXml(slide.partPath)
    if (!xml) {
      continue
    }
    const edits: XmlTextEdit[] = []
    for (const hlink of findElementSpans(xml, new Set(['hlinkClick', 'hlinkHover']))) {
      const rid = (extractXmlAttr(hlink.attrs, 'r:id') ?? '').trim()
      if (rid && danglingIds.has(rid)) {
        edits.push({ start: hlink.start, end: hlink.end, replacement: '' })
      }
    }
    if (edits.length > 0) {
      pkg.writeXml(slide.partPath, applySpanEdits(xml, edits))
    }
  }
}

export function collectInternalRelTargets(pkg: PptxPackage, partPath: string): string[] {
  const out: string[] = []
  for (const rel of pkg.readPartRels(partPath)) {
    if (rel.targetMode !== 'External') {
      out.push(resolvePartTargetPath(partPath, rel.target))
    }
  }
  return out
}

export function gcUnreferencedParts(pkg: PptxPackage, initialCandidates: readonly string[]): string[] {
  const queue = [...initialCandidates]
  const seen = new Set<string>()
  const removed: string[] = []
  while (queue.length > 0) {
    const partPath = queue.shift()!
    const low = normalizePartPath(partPath).toLowerCase()
    if (seen.has(low) || isProtectedPart(partPath) || !pkg.hasPart(partPath)) {
      continue
    }
    if (pkg.isPartReferencedByAnyRel(partPath)) {
      continue
    }
    seen.add(low)
    const outgoing = collectInternalRelTargets(pkg, partPath)
    pkg.deletePart(partPath)
    pkg.deletePart(relsPathForPart(partPath))
    pkg.removeOverrideContentType(partPath)
    removed.push(partPath)
    for (const next of outgoing) {
      if (!seen.has(normalizePartPath(next).toLowerCase())) {
        queue.push(next)
      }
    }
  }
  return removed
}
