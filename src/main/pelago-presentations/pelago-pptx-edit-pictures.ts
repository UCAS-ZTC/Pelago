// Picture replace (exact position/box preserved via proportional center-crop or contain) and delete (with timing spTgt cleanup).
import type { DocxImageAsset } from '../pelago-office-files/pelago-docx-image-codec'
import { imageSizeInCm } from '../pelago-office-files/pelago-docx-image-size'
import { removeTagAttr, upsertTagAttr } from '../pelago-office-files/pelago-docx-xml-mutate'
import { findDirectChildSpans, type XmlSpan } from '../pelago-office-files/pelago-docx-xml-span'
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import { pruneTimingForDeletedShape } from './pelago-pptx-edit-anim'
import {
  OFFICE_REL_NS,
  resolvePartTargetPath,
  type PptxPackage
} from './pelago-pptx-edit-package'
import {
  describeSlidePic,
  resolveInheritedFrameSize,
  scanSlidePictures,
  selectSlidePicture
} from './pelago-pptx-edit-picture-locate'

const RATIO_EPSILON = 0.005

export type PptxPictureFitMode = 'crop' | 'contain'

export type PptxPictureChange = {
  slide: number
  picture: number | string
  replace_with?: string
  fit?: PptxPictureFitMode
  delete?: boolean
}

function cleanupOrphanedSlideRel(pkg: PptxPackage, slidePath: string, relId: string): void {
  if (!relId) {
    return
  }
  const updatedXml = pkg.readXml(slidePath) ?? ''
  const escaped = relId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (new RegExp(`"(?:${escaped})"`).test(updatedXml)) {
    return
  }
  const rel = pkg.readPartRels(slidePath).find((r) => r.id === relId)
  if (!rel || rel.targetMode === 'External') {
    return
  }
  const mediaPart = resolvePartTargetPath(slidePath, rel.target)
  pkg.removePartRel(slidePath, relId)
  if (mediaPart.toLowerCase().startsWith('ppt/media/') && !pkg.isPartReferencedByAnyRel(mediaPart)) {
    pkg.deletePart(mediaPart)
    pkg.removeOverrideContentType(mediaPart)
  }
}

function buildFittedBlipFill(args: {
  xml: string
  blipFill: XmlSpan
  newRelId: string
  frameSize: { cx: number; cy: number } | null
  asset: DocxImageAsset
  fit: PptxPictureFitMode
}): { blipFillXml: string; fitSummary: string } {
  const { xml, blipFill, newRelId, frameSize, asset, fit } = args
  const openTag = blipFill.selfClosing
    ? `<${blipFill.tagName}${blipFill.attrs}>`
    : xml.slice(blipFill.start, blipFill.openEnd)
  const existingBlip = findDirectChildSpans(xml, blipFill.openEnd, blipFill.closeStart).find(
    (c) => c.localName === 'blip'
  )
  let blipXml = `<a:blip r:embed="${newRelId}"/>`
  if (existingBlip) {
    let blipOpen = xml.slice(existingBlip.start, existingBlip.openEnd)
    blipOpen = removeTagAttr(blipOpen, 'r:link')
    blipOpen = upsertTagAttr(blipOpen, 'r:embed', newRelId)
    if (existingBlip.selfClosing) {
      blipXml = blipOpen
    } else {
      let inner = xml.slice(existingBlip.openEnd, existingBlip.closeStart)
      const extLst = findDirectChildSpans(inner, 0, inner.length).find((c) => c.localName === 'extLst')
      if (extLst && inner.slice(extLst.openEnd, extLst.closeStart).includes('svgBlip')) {
        const exts = findDirectChildSpans(inner, extLst.openEnd, extLst.closeStart).filter(
          (e) => !(e.localName === 'ext' && inner.slice(e.openEnd, e.closeStart).includes('svgBlip'))
        )
        const replacement =
          exts.length === 0
            ? ''
            : `${inner.slice(extLst.start, extLst.openEnd)}${exts.map((e) => inner.slice(e.start, e.end)).join('')}</${extLst.tagName}>`
        inner = inner.slice(0, extLst.start) + replacement + inner.slice(extLst.end)
      }
      blipXml = `${blipOpen}${inner}</${existingBlip.tagName}>`
    }
  }

  let srcRectXml = ''
  let stretchXml = '<a:stretch><a:fillRect/></a:stretch>'
  let fitSummary =
    fit === 'contain'
      ? 'kept box size; proportional contain (exact aspect match)'
      : 'kept box size; proportional center-crop (exact aspect match)'

  if (frameSize) {
    const frameRatio = frameSize.cx / frameSize.cy
    const imgRatio = (asset.widthPx / asset.dpiX) / (asset.heightPx / asset.dpiY)
    if (Math.abs(imgRatio - frameRatio) / frameRatio >= RATIO_EPSILON) {
      if (fit === 'contain') {
        if (imgRatio > frameRatio) {
          const pad = Math.min(49_000, Math.max(1, Math.round(((1 - frameRatio / imgRatio) / 2) * 100_000)))
          stretchXml = `<a:stretch><a:fillRect t="${pad}" b="${pad}"/></a:stretch>`
          fitSummary = `kept box size; proportional contain/letterbox via a:fillRect (${(pad / 1000).toFixed(1)}% top/bottom margin)`
        } else {
          const pad = Math.min(49_000, Math.max(1, Math.round(((1 - imgRatio / frameRatio) / 2) * 100_000)))
          stretchXml = `<a:stretch><a:fillRect l="${pad}" r="${pad}"/></a:stretch>`
          fitSummary = `kept box size; proportional contain/letterbox via a:fillRect (${(pad / 1000).toFixed(1)}% left/right margin)`
        }
      } else if (imgRatio > frameRatio) {
        const crop = Math.min(49_000, Math.max(1, Math.round(((1 - frameRatio / imgRatio) / 2) * 100_000)))
        srcRectXml = `<a:srcRect l="${crop}" r="${crop}"/>`
        fitSummary = `kept box size; proportional center-crop via a:srcRect (${(crop / 1000).toFixed(1)}% cropped left/right)`
      } else {
        const crop = Math.min(49_000, Math.max(1, Math.round(((1 - imgRatio / frameRatio) / 2) * 100_000)))
        srcRectXml = `<a:srcRect t="${crop}" b="${crop}"/>`
        fitSummary = `kept box size; proportional center-crop via a:srcRect (${(crop / 1000).toFixed(1)}% cropped top/bottom)`
      }
    }
  }

  return {
    blipFillXml: `${openTag}${blipXml}${srcRectXml}${stretchXml}</${blipFill.tagName}>`,
    fitSummary
  }
}

/** Replaces or deletes a picture on a slide, keeping exact frame bounds or cleaning `<p:timing>` `spTgt`. */
export function applyPptxPictureChange(
  pkg: PptxPackage,
  changeNumber: number,
  op: PptxPictureChange,
  loadedImages: ReadonlyMap<string, DocxImageAsset>
): string {
  const slideRef = pkg.getSlide(op.slide, changeNumber, 'picture')
  const xml = pkg.readXml(slideRef.partPath) ?? ''
  const pictures = scanSlidePictures(pkg, slideRef.partPath, xml)
  const pic = selectSlidePicture(pictures, op.slide, op.picture, changeNumber)

  if (op.delete === true) {
    let nextXml = xml.slice(0, pic.span.start) + xml.slice(pic.span.end)
    if (pic.shapeId) {
      nextXml = pruneTimingForDeletedShape(nextXml, pic.shapeId)
    }
    pkg.writeXml(slideRef.partPath, nextXml)
    cleanupOrphanedSlideRel(pkg, slideRef.partPath, pic.embedRelId)
    for (const svgRel of pic.svgRelIds) {
      cleanupOrphanedSlideRel(pkg, slideRef.partPath, svgRel)
    }
    return `Deleted picture ${describeSlidePic(pic)} on slide ${op.slide}`
  }

  if (!op.replace_with) {
    throw new OfficeInputError(
      `Change #${changeNumber} (picture): specify either "replace_with" or "delete": true.`
    )
  }
  const asset = loadedImages.get(op.replace_with)
  if (!asset) {
    throw new OfficeInputError(
      `Change #${changeNumber} (picture): replacement image "${op.replace_with}" could not be loaded.`
    )
  }
  const blipFill = findDirectChildSpans(xml, pic.span.openEnd, pic.span.closeStart).find(
    (c) => c.localName === 'blipFill'
  )
  if (!blipFill) {
    throw new OfficeInputError(
      `Change #${changeNumber} (picture): picture #${pic.index} on slide ${op.slide} has no blipFill.`
    )
  }

  const fileExt = asset.ext === 'jpeg' ? 'jpg' : 'png'
  const mediaPath = pkg.allocateNumberedPart('ppt/media', 'image', fileExt)
  pkg.writeBytes(mediaPath, asset.bytes)
  pkg.ensureDefaultContentType(fileExt, asset.mime)
  const newRelId = pkg.addPartRel(slideRef.partPath, {
    type: `${OFFICE_REL_NS}/image`,
    target: pkg.relativeTarget(slideRef.partPath, mediaPath)
  })

  const frameSize = resolveInheritedFrameSize(pkg, slideRef.partPath, pic)
  const fit: PptxPictureFitMode = op.fit ?? 'crop'
  const { blipFillXml, fitSummary } = buildFittedBlipFill({
    xml,
    blipFill,
    newRelId,
    frameSize,
    asset,
    fit
  })
  const nextXml = xml.slice(0, blipFill.start) + blipFillXml + xml.slice(blipFill.end)
  pkg.writeXml(slideRef.partPath, nextXml)
  cleanupOrphanedSlideRel(pkg, slideRef.partPath, pic.embedRelId)
  for (const svgRel of pic.svgRelIds) {
    cleanupOrphanedSlideRel(pkg, slideRef.partPath, svgRel)
  }

  const boxDesc = frameSize ? ` (${imageSizeInCm(frameSize)})` : ''
  return `Replaced picture #${pic.index} on slide ${op.slide} with "${asset.displayName}"${boxDesc} — ${fitSummary}`
}
