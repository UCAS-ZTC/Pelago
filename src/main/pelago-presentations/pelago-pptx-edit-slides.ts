// Slide-level operations for .pptx: delete_slide, move_slide, duplicate_slide.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { upsertTagAttr } from '../pelago-office-files/pelago-docx-xml-mutate'
import { findDirectChildSpans } from '../pelago-office-files/pelago-docx-xml-span'
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import {
  OFFICE_REL_NS,
  relsPathForPart,
  resolvePartTargetPath,
  type PptxPackage
} from './pelago-pptx-edit-package'
import {
  cloneChartPart,
  cloneNotesPart,
  collectInternalRelTargets,
  detachCrossSlideLinksToDeleted,
  findPresSldIdLst,
  gcUnreferencedParts,
  getContentTypeForPart,
  nextSlideId,
  removeDeletedSlideFromCustShows,
  SLIDE_CONTENT_TYPE,
  TAGS_CONTENT_TYPE,
  updateSectionLst
} from './pelago-pptx-edit-slide-parts'

/** Deletes a slide along with presentation refs, sections, custom shows, and unreferenced dependent parts. */
export function applyPptxDeleteSlide(
  pkg: PptxPackage,
  changeNumber: number,
  slideNum: number
): string {
  const slides = pkg.listSlides()
  if (slides.length <= 1) {
    throw new OfficeInputError(
      `Change #${changeNumber} (delete_slide): cannot delete slide ${slideNum} because it is the only slide in the presentation.`
    )
  }
  const target = pkg.getSlide(slideNum, changeNumber, 'delete_slide')
  const candidates = collectInternalRelTargets(pkg, target.partPath)

  let presXml = pkg.readXml(pkg.mainPartPath) ?? ''
  const sldIdLst = findPresSldIdLst(presXml)
  if (!sldIdLst) {
    throw new OfficeInputError(`Change #${changeNumber} (delete_slide): presentation has no sldIdLst.`)
  }
  const sldIdSpan = findDirectChildSpans(presXml, sldIdLst.openEnd, sldIdLst.closeStart).find(
    (el) => el.localName === 'sldId' && (extractXmlAttr(el.attrs, 'r:id') ?? '').trim() === target.rId
  )
  if (!sldIdSpan) {
    throw new OfficeInputError(`Change #${changeNumber} (delete_slide): slide ${slideNum} entry not found.`)
  }
  presXml = presXml.slice(0, sldIdSpan.start) + presXml.slice(sldIdSpan.end)
  presXml = removeDeletedSlideFromCustShows(presXml, target.rId)
  presXml = updateSectionLst(presXml, { kind: 'delete', slideId: target.slideId })
  pkg.writeXml(pkg.mainPartPath, presXml)

  pkg.removePartRel(pkg.mainPartPath, target.rId)
  pkg.deletePart(target.partPath)
  pkg.deletePart(relsPathForPart(target.partPath))
  pkg.removeOverrideContentType(target.partPath)
  detachCrossSlideLinksToDeleted(pkg, target.partPath)

  const gcRemoved = gcUnreferencedParts(pkg, candidates)
  pkg.updateAppXmlCounts()

  const extra =
    gcRemoved.length > 0
      ? ` (cleaned ${gcRemoved.length} unreferenced part${gcRemoved.length === 1 ? '' : 's'})`
      : ''
  return `Deleted slide ${slideNum}${extra}; presentation now has ${slides.length - 1} slide${slides.length - 1 === 1 ? '' : 's'}`
}

/** Moves a slide from 1-based `fromNum` to 1-based `toNum`, keeping `p14:sectionLst` synchronized. */
export function applyPptxMoveSlide(
  pkg: PptxPackage,
  changeNumber: number,
  fromNum: number,
  toNum: number
): string {
  const slides = pkg.listSlides()
  const fromRef = pkg.getSlide(fromNum, changeNumber, 'move_slide')
  if (!Number.isInteger(toNum) || toNum < 1 || toNum > slides.length) {
    throw new OfficeInputError(
      `Change #${changeNumber} (move_slide): target position "to": ${toNum} is out of range (1..${slides.length}).`
    )
  }
  if (fromNum === toNum) {
    return `Slide ${fromNum} is already at position ${toNum} (no change)`
  }

  const presXml = pkg.readXml(pkg.mainPartPath) ?? ''
  const sldIdLst = findPresSldIdLst(presXml)
  if (!sldIdLst) {
    throw new OfficeInputError(`Change #${changeNumber} (move_slide): presentation has no sldIdLst.`)
  }
  const children = findDirectChildSpans(presXml, sldIdLst.openEnd, sldIdLst.closeStart).filter(
    (c) => c.localName === 'sldId'
  )
  const items = children.map((c) => presXml.slice(c.start, c.end))
  const [movedXml] = items.splice(fromNum - 1, 1)
  items.splice(toNum - 1, 0, movedXml!)

  const nextPres =
    presXml.slice(0, sldIdLst.openEnd) + items.join('') + presXml.slice(sldIdLst.closeStart)
  const reorderedIds = slides.map((s) => s.slideId)
  const [movedId] = reorderedIds.splice(fromNum - 1, 1)
  reorderedIds.splice(toNum - 1, 0, movedId!)

  const synced =
    toNum > 1
      ? updateSectionLst(nextPres, {
          kind: 'move',
          movedSlideId: fromRef.slideId,
          anchorSlideId: reorderedIds[toNum - 2]!,
          position: 'after'
        })
      : updateSectionLst(nextPres, {
          kind: 'move',
          movedSlideId: fromRef.slideId,
          anchorSlideId: reorderedIds[1]!,
          position: 'before'
        })

  pkg.writeXml(pkg.mainPartPath, synced)
  return `Moved slide ${fromNum} to position ${toNum}`
}

/** Duplicates a slide right after itself (creating slide `slideNum + 1`), cloning 1-to-1 notes/charts safely. */
export function applyPptxDuplicateSlide(
  pkg: PptxPackage,
  changeNumber: number,
  slideNum: number
): string {
  const src = pkg.getSlide(slideNum, changeNumber, 'duplicate_slide')
  const srcXml = pkg.readXml(src.partPath)
  if (!srcXml) {
    throw new OfficeInputError(`Change #${changeNumber} (duplicate_slide): slide ${slideNum} XML missing.`)
  }

  const newSlidePath = pkg.allocateNumberedPart('ppt/slides', 'slide', 'xml')
  pkg.writeXml(newSlidePath, srcXml)
  pkg.ensureOverrideContentType(newSlidePath, SLIDE_CONTENT_TYPE)

  for (const rel of pkg.readPartRels(src.partPath)) {
    if (rel.targetMode === 'External') {
      pkg.addPartRel(newSlidePath, { id: rel.id, type: rel.type, target: rel.target, external: true })
      continue
    }
    const typeLow = rel.type.toLowerCase()
    if (typeLow.endsWith('/comments')) {
      continue
    }
    const targetPath = resolvePartTargetPath(src.partPath, rel.target)
    if (typeLow.endsWith('/notesslide')) {
      if (pkg.hasPart(targetPath)) {
        const clonedNotes = cloneNotesPart(pkg, targetPath, newSlidePath)
        pkg.addPartRel(newSlidePath, {
          id: rel.id,
          type: rel.type,
          target: pkg.relativeTarget(newSlidePath, clonedNotes)
        })
      }
      continue
    }
    if (typeLow.endsWith('/chart')) {
      if (pkg.hasPart(targetPath)) {
        const clonedChart = cloneChartPart(pkg, targetPath)
        pkg.addPartRel(newSlidePath, {
          id: rel.id,
          type: rel.type,
          target: pkg.relativeTarget(newSlidePath, clonedChart)
        })
      }
      continue
    }
    if (typeLow.endsWith('/tags')) {
      const tagBytes = pkg.readBytes(targetPath)
      if (tagBytes) {
        const clonedTag = pkg.allocateNumberedPart('ppt/tags', 'tag', 'xml')
        pkg.writeBytes(clonedTag, new Uint8Array(tagBytes))
        pkg.ensureOverrideContentType(clonedTag, getContentTypeForPart(pkg, targetPath, TAGS_CONTENT_TYPE))
        pkg.addPartRel(newSlidePath, {
          id: rel.id,
          type: rel.type,
          target: pkg.relativeTarget(newSlidePath, clonedTag)
        })
      }
      continue
    }
    pkg.addPartRel(newSlidePath, {
      id: rel.id,
      type: rel.type,
      target: pkg.relativeTarget(newSlidePath, targetPath)
    })
  }

  let presXml = pkg.readXml(pkg.mainPartPath) ?? ''
  const newSlideId = nextSlideId(presXml)
  const newRId = pkg.addPartRel(pkg.mainPartPath, {
    type: `${OFFICE_REL_NS}/slide`,
    target: pkg.relativeTarget(pkg.mainPartPath, newSlidePath)
  })

  const sldIdLst = findPresSldIdLst(presXml)
  if (!sldIdLst) {
    throw new OfficeInputError(`Change #${changeNumber} (duplicate_slide): presentation has no sldIdLst.`)
  }
  const srcSldIdSpan = findDirectChildSpans(presXml, sldIdLst.openEnd, sldIdLst.closeStart).find(
    (c) => c.localName === 'sldId' && (extractXmlAttr(c.attrs, 'r:id') ?? '').trim() === src.rId
  )
  if (!srcSldIdSpan) {
    throw new OfficeInputError(`Change #${changeNumber} (duplicate_slide): source slide ${slideNum} not found.`)
  }
  let newSldIdTag = '<p:sldId/>'
  newSldIdTag = upsertTagAttr(newSldIdTag, 'id', newSlideId)
  newSldIdTag = upsertTagAttr(newSldIdTag, 'r:id', newRId)
  presXml = presXml.slice(0, srcSldIdSpan.end) + newSldIdTag + presXml.slice(srcSldIdSpan.end)
  presXml = updateSectionLst(presXml, {
    kind: 'insert_after',
    anchorSlideId: src.slideId,
    newSlideId
  })
  pkg.writeXml(pkg.mainPartPath, presXml)
  pkg.updateAppXmlCounts()

  return `Duplicated slide ${slideNum} -> new slide ${slideNum + 1}`
}
