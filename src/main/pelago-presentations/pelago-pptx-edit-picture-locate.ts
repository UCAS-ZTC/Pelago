// Locates editable <p:pic> shapes on a PPTX slide (entering groups and resolving layout placeholder dimensions).
import { posix } from 'node:path'
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { imageSizeInCm } from '../pelago-office-files/pelago-docx-image-size'
import {
  findDirectChildSpans,
  findElementSpans,
  type XmlSpan
} from '../pelago-office-files/pelago-docx-xml-span'
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import { resolvePartTargetPath, type PptxPackage } from './pelago-pptx-edit-package'

const SKIP_SCAN = new Set(['Fallback'])

export type EditableSlidePicture = {
  index: number
  span: XmlSpan
  shapeId: string
  name: string
  alt: string
  targetName: string
  embedRelId: string
  svgRelIds: string[]
  cx: number | null
  cy: number | null
  phType: string | null
  phIdx: string | null
}

function parsePosInt(raw: string | null): number | null {
  if (!raw) {
    return null
  }
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) && n > 0 ? n : null
}

function readGroupScale(xml: string, grpSpan: XmlSpan): { scaleX: number; scaleY: number } {
  let scaleX = 1
  let scaleY = 1
  const grpSpPr = findDirectChildSpans(xml, grpSpan.openEnd, grpSpan.closeStart).find(
    (c) => c.localName === 'grpSpPr'
  )
  const xfrm = grpSpPr
    ? findDirectChildSpans(xml, grpSpPr.openEnd, grpSpPr.closeStart).find((c) => c.localName === 'xfrm')
    : undefined
  if (!xfrm) {
    return { scaleX, scaleY }
  }
  let extCx: number | null = null
  let extCy: number | null = null
  let chCx: number | null = null
  let chCy: number | null = null
  for (const c of findDirectChildSpans(xml, xfrm.openEnd, xfrm.closeStart)) {
    if (c.localName === 'ext') {
      extCx = parsePosInt(extractXmlAttr(c.attrs, 'cx'))
      extCy = parsePosInt(extractXmlAttr(c.attrs, 'cy'))
    } else if (c.localName === 'chExt') {
      chCx = parsePosInt(extractXmlAttr(c.attrs, 'cx'))
      chCy = parsePosInt(extractXmlAttr(c.attrs, 'cy'))
    }
  }
  if (extCx && chCx) {
    scaleX = extCx / chCx
  }
  if (extCy && chCy) {
    scaleY = extCy / chCy
  }
  return { scaleX, scaleY }
}

/** Scans `<p:pic>` elements on a slide in exact document order matching `scanPptxSlideInventory`. */
export function scanSlidePictures(
  pkg: PptxPackage,
  slidePath: string,
  xml: string
): EditableSlidePicture[] {
  const relMap = new Map(pkg.readPartRels(slidePath).map((r) => [r.id, r.target]))
  const out: EditableSlidePicture[] = []

  const walk = (rangeStart: number, rangeEnd: number, scaleX: number, scaleY: number): void => {
    for (const child of findDirectChildSpans(xml, rangeStart, rangeEnd)) {
      if (SKIP_SCAN.has(child.localName)) {
        continue
      }
      if (child.localName === 'AlternateContent') {
        const choice = findDirectChildSpans(xml, child.openEnd, child.closeStart).find(
          (c) => c.localName === 'Choice'
        )
        if (choice) {
          walk(choice.openEnd, choice.closeStart, scaleX, scaleY)
        }
        continue
      }
      if (child.localName === 'grpSp') {
        const gScale = readGroupScale(xml, child)
        walk(child.openEnd, child.closeStart, scaleX * gScale.scaleX, scaleY * gScale.scaleY)
        continue
      }
      if (child.localName !== 'pic') {
        continue
      }
      const picChildren = findDirectChildSpans(xml, child.openEnd, child.closeStart)
      const nvPicPr = picChildren.find((c) => c.localName === 'nvPicPr')
      const blipFill = picChildren.find((c) => c.localName === 'blipFill')
      const spPr = picChildren.find((c) => c.localName === 'spPr')

      const cNvPr = nvPicPr
        ? findElementSpans(xml, new Set(['cNvPr']), { rangeStart: nvPicPr.openEnd, rangeEnd: nvPicPr.closeStart })[0]
        : undefined
      const ph = nvPicPr
        ? findElementSpans(xml, new Set(['ph']), { rangeStart: nvPicPr.openEnd, rangeEnd: nvPicPr.closeStart })[0]
        : undefined
      const blip = blipFill
        ? findElementSpans(xml, new Set(['blip']), { rangeStart: blipFill.openEnd, rangeEnd: blipFill.closeStart })[0]
        : undefined
      const svgRelIds: string[] = []
      if (blipFill) {
        for (const svg of findElementSpans(xml, new Set(['svgBlip']), {
          rangeStart: blipFill.openEnd,
          rangeEnd: blipFill.closeStart
        })) {
          const rid = (extractXmlAttr(svg.attrs, 'r:embed') ?? '').trim()
          if (rid) {
            svgRelIds.push(rid)
          }
        }
      }
      let cx: number | null = null
      let cy: number | null = null
      if (spPr) {
        const xfrm = findDirectChildSpans(xml, spPr.openEnd, spPr.closeStart).find((c) => c.localName === 'xfrm')
        const ext = xfrm
          ? findDirectChildSpans(xml, xfrm.openEnd, xfrm.closeStart).find((c) => c.localName === 'ext')
          : undefined
        const rawCx = ext ? parsePosInt(extractXmlAttr(ext.attrs, 'cx')) : null
        const rawCy = ext ? parsePosInt(extractXmlAttr(ext.attrs, 'cy')) : null
        if (rawCx && rawCy) {
          cx = Math.max(1, Math.round(rawCx * scaleX))
          cy = Math.max(1, Math.round(rawCy * scaleY))
        }
      }
      const shapeId = (cNvPr ? extractXmlAttr(cNvPr.attrs, 'id') : null)?.trim() ?? ''
      const name = (cNvPr ? extractXmlAttr(cNvPr.attrs, 'name') : null)?.trim() ?? ''
      const alt = (cNvPr ? (extractXmlAttr(cNvPr.attrs, 'descr') ?? extractXmlAttr(cNvPr.attrs, 'title')) : null)?.trim() ?? ''
      const embedRelId = blip
        ? (extractXmlAttr(blip.attrs, 'r:embed') ?? extractXmlAttr(blip.attrs, 'r:link') ?? '').trim()
        : ''
      if (!embedRelId && !shapeId) {
        continue
      }
      const target = embedRelId ? (relMap.get(embedRelId) ?? '') : ''
      out.push({
        index: out.length + 1,
        span: child,
        shapeId,
        name,
        alt,
        targetName: target ? posix.basename(target.replace(/\\/g, '/')) : '',
        embedRelId,
        svgRelIds,
        cx,
        cy,
        phType: ph ? extractXmlAttr(ph.attrs, 'type') : null,
        phIdx: ph ? extractXmlAttr(ph.attrs, 'idx') : null
      })
    }
  }

  const spTree = findElementSpans(xml, new Set(['spTree']), { skipLocalNames: SKIP_SCAN })[0]
  if (spTree) {
    walk(spTree.openEnd, spTree.closeStart, 1, 1)
  }
  return out
}

export function resolveInheritedFrameSize(
  pkg: PptxPackage,
  slidePath: string,
  pic: EditableSlidePicture
): { cx: number; cy: number } | null {
  if (pic.cx && pic.cy) {
    return { cx: pic.cx, cy: pic.cy }
  }
  if (!pic.phType && !pic.phIdx) {
    return null
  }
  const layoutRel = pkg
    .readPartRels(slidePath)
    .find((r) => r.targetMode !== 'External' && r.type.toLowerCase().endsWith('/slidelayout'))
  if (!layoutRel) {
    return null
  }
  const layoutPath = resolvePartTargetPath(slidePath, layoutRel.target)
  const layoutXml = pkg.readXml(layoutPath)
  if (!layoutXml) {
    return null
  }
  for (const sp of findElementSpans(layoutXml, new Set(['sp', 'pic']), { skipLocalNames: SKIP_SCAN })) {
    const ph = findElementSpans(layoutXml, new Set(['ph']), { rangeStart: sp.openEnd, rangeEnd: sp.closeStart })[0]
    if (!ph) {
      continue
    }
    const t = extractXmlAttr(ph.attrs, 'type')
    const i = extractXmlAttr(ph.attrs, 'idx')
    if ((pic.phIdx && i === pic.phIdx) || (pic.phType && t === pic.phType)) {
      const ext = findElementSpans(layoutXml, new Set(['ext']), { rangeStart: sp.openEnd, rangeEnd: sp.closeStart })[0]
      const cx = ext ? parsePosInt(extractXmlAttr(ext.attrs, 'cx')) : null
      const cy = ext ? parsePosInt(extractXmlAttr(ext.attrs, 'cy')) : null
      if (cx && cy) {
        return { cx, cy }
      }
    }
  }
  return null
}

export function describeSlidePic(p: EditableSlidePicture): string {
  const size = p.cx && p.cy ? ` (${imageSizeInCm({ cx: p.cx, cy: p.cy })})` : ''
  const label = p.alt || p.name || p.targetName || `Picture ${p.index}`
  return `#${p.index} "${label}"${size}`
}

export function selectSlidePicture(
  pictures: readonly EditableSlidePicture[],
  slideNum: number,
  selector: number | string,
  changeNumber: number
): EditableSlidePicture {
  if (pictures.length === 0) {
    throw new OfficeInputError(`Change #${changeNumber} (picture): slide ${slideNum} has no pictures.`)
  }
  if (typeof selector === 'number') {
    if (!Number.isInteger(selector) || selector < 1 || selector > pictures.length) {
      throw new OfficeInputError(
        `Change #${changeNumber} (picture): picture #${selector} does not exist on slide ${slideNum} (slide has ${pictures.length}: ${pictures.map(describeSlidePic).join('; ')}).`
      )
    }
    return pictures[selector - 1]!
  }
  const needle = selector.trim().toLowerCase()
  if (!needle) {
    throw new OfficeInputError(`Change #${changeNumber} (picture): picture selector cannot be empty.`)
  }
  const fields = (p: EditableSlidePicture): string[] =>
    [p.alt, p.name, p.targetName].map((s) => s.toLowerCase()).filter(Boolean)
  const exact = pictures.filter((p) => fields(p).some((f) => f === needle))
  const matched = exact.length > 0 ? exact : pictures.filter((p) => fields(p).some((f) => f.includes(needle)))
  if (matched.length === 0) {
    throw new OfficeInputError(
      `Change #${changeNumber} (picture): could not find picture "${selector}" on slide ${slideNum}. Available: ${pictures.map(describeSlidePic).join('; ')}.`
    )
  }
  if (matched.length > 1) {
    throw new OfficeInputError(
      `Change #${changeNumber} (picture): "${selector}" matched ${matched.length} pictures on slide ${slideNum} (${matched.map(describeSlidePic).join('; ')}). Pick one by number.`
    )
  }
  return matched[0]!
}
