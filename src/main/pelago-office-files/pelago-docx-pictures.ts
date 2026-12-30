// Picture resize (wp:extent + a:ext), replace (with shrink/EXIF pipeline), and delete for existing .docx files.
import type { DocxImageAsset } from './pelago-docx-image-codec'
import { imageSizeInCm } from './pelago-docx-image-size'
import { OFFICE_REL_NS, resolvePartTargetPath, type DocxPackage } from './pelago-docx-package'
import {
  describeEditablePic,
  listEditablePictures,
  parsePictureLengthEmu,
  readPageBoundsEmu,
  resolvePictureTarget,
  type EditablePicture
} from './pelago-docx-picture-locate'
import { removeTagAttr, upsertTagAttr } from './pelago-docx-xml-mutate'
import {
  applySpanEdits,
  findDirectChildSpans,
  findElementSpans,
  type XmlSpan,
  type XmlTextEdit
} from './pelago-docx-xml-span'
import { OfficeInputError } from './pelago-office-xml'

const SKIP_SCAN = new Set(['Fallback', 'del'])
const MEANINGFUL_RUN_CHILD = new Set([
  't', 'tab', 'br', 'cr', 'drawing', 'pict', 'fldChar', 'instrText', 'footnoteReference', 'endnoteReference'
])
const MEANINGFUL_PARA_CHILD = new Set(['r', 'hyperlink', 'sdt', 'ins', 'fldSimple', 'smartTag'])

export type DocxPictureChange = {
  picture: number | string
  width?: string
  height?: string
  replace_with?: string
  delete?: boolean
}

function updateDrawingDimensions(xml: string, drawing: XmlSpan, cx: number, cy: number): string {
  const edits: XmlTextEdit[] = []
  for (const el of findElementSpans(xml, new Set(['extent']), {
    rangeStart: drawing.openEnd,
    rangeEnd: drawing.closeStart
  })) {
    let tag = xml.slice(el.start, el.openEnd)
    tag = upsertTagAttr(tag, 'cx', String(cx))
    tag = upsertTagAttr(tag, 'cy', String(cy))
    edits.push({ start: el.start, end: el.openEnd, replacement: tag })
  }
  for (const xfrm of findElementSpans(xml, new Set(['xfrm']), {
    rangeStart: drawing.openEnd,
    rangeEnd: drawing.closeStart
  })) {
    const ext = findDirectChildSpans(xml, xfrm.openEnd, xfrm.closeStart).find((c) => c.localName === 'ext')
    if (ext) {
      let tag = xml.slice(ext.start, ext.openEnd)
      tag = upsertTagAttr(tag, 'cx', String(cx))
      tag = upsertTagAttr(tag, 'cy', String(cy))
      edits.push({ start: ext.start, end: ext.openEnd, replacement: tag })
    }
  }
  return applySpanEdits(xml, edits)
}

function cleanupOrphanedRel(pkg: DocxPackage, partPath: string, oldRelId: string): void {
  const updatedXml = pkg.readXml(partPath) ?? ''
  const escaped = oldRelId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (new RegExp(`"(?:${escaped})"`).test(updatedXml)) {
    return
  }
  const rel = pkg.readPartRels(partPath).find((r) => r.id === oldRelId)
  if (!rel || rel.targetMode === 'External') {
    return
  }
  const mediaPart = resolvePartTargetPath(partPath, rel.target)
  pkg.removePartRel(partPath, oldRelId)
  if (mediaPart.toLowerCase().startsWith('word/media/') && !pkg.isPartReferencedByAnyRel(mediaPart)) {
    pkg.deletePart(mediaPart)
    pkg.removeOverrideContentType(mediaPart)
  }
}

function deletePictureFromPart(pkg: DocxPackage, pic: EditablePicture): void {
  const xml = pkg.readXml(pic.partPath) ?? ''
  const enclosingRun = findElementSpans(xml, new Set(['r'])).find(
    (r) => r.start <= pic.span.start && r.end >= pic.span.end
  )
  let delStart = pic.span.start
  let delEnd = pic.span.end
  if (enclosingRun) {
    const otherChildren = findDirectChildSpans(xml, enclosingRun.openEnd, enclosingRun.closeStart).filter(
      (c) => c.start !== pic.span.start && MEANINGFUL_RUN_CHILD.has(c.localName)
    )
    if (otherChildren.length === 0) {
      delStart = enclosingRun.start
      delEnd = enclosingRun.end
    }
  }
  const afterRun = xml.slice(0, delStart) + xml.slice(delEnd)
  const para = findElementSpans(afterRun, new Set(['p']), { skipLocalNames: SKIP_SCAN }).find(
    (p) => p.start <= delStart && p.end >= delStart
  )
  if (para) {
    const children = findDirectChildSpans(afterRun, para.openEnd, para.closeStart)
    const pPr = children.find((c) => c.localName === 'pPr')
    const hasSectPr =
      pPr !== undefined &&
      findDirectChildSpans(afterRun, pPr.openEnd, pPr.closeStart).some((c) => c.localName === 'sectPr')
    const hasContent = children.some((c) => MEANINGFUL_PARA_CHILD.has(c.localName))
    const allParas = findElementSpans(afterRun, new Set(['p']), { skipLocalNames: SKIP_SCAN })
    // Never remove the sole (or trailing) <w:p> inside <w:tc> or <w:txbxContent> (ECMA-376 §17.4.66).
    const container = findElementSpans(afterRun, new Set(['tc', 'txbxContent']), { skipLocalNames: SKIP_SCAN })
      .filter((c) => c.start < para.start && c.end > para.end)
      .toSorted((a, b) => b.start - a.start)[0]
    let canRemovePara = allParas.length > 1
    if (container) {
      const directBlocks = findDirectChildSpans(afterRun, container.openEnd, container.closeStart).filter(
        (c) => c.localName !== 'tcPr'
      )
      const directPs = directBlocks.filter((c) => c.localName === 'p')
      const isLastBlock = directBlocks.at(-1)?.start === para.start
      const prevIsP = directBlocks.length >= 2 && directBlocks.at(-2)?.localName === 'p'
      canRemovePara = directPs.length > 1 && !(container.localName === 'tc' && isLastBlock && !prevIsP)
    }
    if (!hasSectPr && !hasContent && canRemovePara) {
      pkg.writeXml(pic.partPath, afterRun.slice(0, para.start) + afterRun.slice(para.end))
      cleanupOrphanedRel(pkg, pic.partPath, pic.embedRelId)
      return
    }
  }
  pkg.writeXml(pic.partPath, afterRun)
  cleanupOrphanedRel(pkg, pic.partPath, pic.embedRelId)
}

export function applyDocxPictureChange(
  pkg: DocxPackage,
  changeNumber: number,
  op: DocxPictureChange,
  loadedImages: ReadonlyMap<string, DocxImageAsset>
): string {
  const pictures = listEditablePictures(pkg)
  const pic = resolvePictureTarget(pictures, op.picture, changeNumber)
  if (op.delete === true) {
    deletePictureFromPart(pkg, pic)
    return `Deleted picture ${describeEditablePic(pic)}`
  }
  if (pic.isVml) {
    throw new OfficeInputError(
      `Change #${changeNumber} (picture): picture #${pic.index} uses legacy VML format and cannot be resized or replaced safely (delete is supported).`
    )
  }
  const bounds = readPageBoundsEmu(pkg)
  let xml = pkg.readXml(pic.partPath) ?? ''
  let currentCx = pic.cx ?? Math.round(bounds.contentW * 0.5)
  let currentCy = pic.cy ?? Math.round(currentCx * 0.75)
  const beforeSize = pic.cx && pic.cy ? imageSizeInCm({ cx: pic.cx, cy: pic.cy }) : 'size unknown'
  let ratio = currentCy / currentCx
  let oldRelIdToClean: string | null = null
  let replacedName = ''

  if (op.replace_with !== undefined) {
    const asset = loadedImages.get(op.replace_with)
    if (!asset) {
      throw new OfficeInputError(
        `Change #${changeNumber} (picture): replacement image "${op.replace_with}" could not be loaded.`
      )
    }
    const { partPath: mediaPath, relTarget } = pkg.allocateMediaPath(asset.ext)
    pkg.writeBytes(mediaPath, asset.bytes)
    pkg.ensureDefaultContentType(asset.ext, asset.mime)
    const newRelId = pkg.addPartRel(pic.partPath, {
      type: `${OFFICE_REL_NS}/image`,
      target: relTarget
    })
    const blip = findElementSpans(xml, new Set(['blip']), {
      rangeStart: pic.span.openEnd,
      rangeEnd: pic.span.closeStart
    })[0]
    if (!blip) {
      throw new OfficeInputError(
        `Change #${changeNumber} (picture): picture #${pic.index} has no image blip to replace.`
      )
    }
    const blipTag = upsertTagAttr(removeTagAttr(xml.slice(blip.start, blip.openEnd), 'r:link'), 'r:embed', newRelId)
    const replaceEdits: XmlTextEdit[] = [{ start: blip.start, end: blip.openEnd, replacement: blipTag }]
    for (const pr of findElementSpans(xml, new Set(['docPr', 'cNvPr']), {
      rangeStart: pic.span.openEnd,
      rangeEnd: pic.span.closeStart
    })) {
      replaceEdits.push({
        start: pr.start,
        end: pr.openEnd,
        replacement: upsertTagAttr(xml.slice(pr.start, pr.openEnd), 'name', asset.displayName)
      })
    }
    xml = applySpanEdits(xml, replaceEdits)
    pkg.writeXml(pic.partPath, xml)
    oldRelIdToClean = pic.embedRelId
    replacedName = asset.displayName
    ratio = asset.heightPx / asset.widthPx
    if (!op.width && !op.height) {
      currentCy = Math.max(1, Math.round(currentCx * ratio))
      const maxH = Math.floor(bounds.contentH * 0.85)
      if (currentCy > maxH) {
        currentCy = maxH
        currentCx = Math.max(1, Math.round(currentCy / ratio))
      }
    }
  }

  if (op.width || op.height) {
    const reqW = op.width
      ? parsePictureLengthEmu(op.width, 'width', bounds.contentW, bounds.pageW, changeNumber)
      : null
    const reqH = op.height
      ? parsePictureLengthEmu(op.height, 'height', bounds.contentH, bounds.pageH, changeNumber)
      : null
    if (reqW !== null && reqH !== null) {
      const scale = Math.min(reqW / currentCx, reqH / (currentCx * ratio))
      currentCx = Math.max(1, Math.round(currentCx * scale))
      currentCy = Math.max(1, Math.round(currentCx * ratio))
    } else if (reqW !== null) {
      currentCx = reqW
      currentCy = Math.max(1, Math.round(reqW * ratio))
    } else if (reqH !== null) {
      currentCy = reqH
      currentCx = Math.max(1, Math.round(reqH / ratio))
    }
  }

  const refreshed = listEditablePictures(pkg)[pic.index - 1]
  if (!refreshed) {
    throw new OfficeInputError(`Change #${changeNumber} (picture): picture #${pic.index} could not be updated.`)
  }
  const updatedXml = updateDrawingDimensions(pkg.readXml(pic.partPath) ?? '', refreshed.span, currentCx, currentCy)
  pkg.writeXml(pic.partPath, updatedXml)
  if (oldRelIdToClean) {
    cleanupOrphanedRel(pkg, pic.partPath, oldRelIdToClean)
  }

  const afterSize = imageSizeInCm({ cx: currentCx, cy: currentCy })
  return replacedName
    ? `Replaced picture #${pic.index} with "${replacedName}" (${beforeSize} -> ${afterSize})`
    : `Resized picture #${pic.index} "${pic.alt || pic.name || pic.targetName}": ${beforeSize} -> ${afterSize}`
}
