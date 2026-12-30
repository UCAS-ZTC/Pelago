// Locates editable pictures in a DocxPackage, matches selectors, and parses picture length units.
import { posix } from 'node:path'
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import {
  DEFAULT_MARGIN,
  DEFAULT_PAGE_H,
  DEFAULT_PAGE_W,
  parseSectGeometry
} from '../pelago-grounding/pelago-docx-layout'
import { EMU_PER_INCH, imageSizeInCm } from './pelago-docx-image-size'
import type { DocxPackage } from './pelago-docx-package'
import { findElementSpans, type XmlSpan } from './pelago-docx-xml-span'
import { OfficeInputError } from './pelago-office-xml'

const EMU_PER_CM = 360_000
const EMU_PER_TWIP = 635
const SKIP_SCAN = new Set(['Fallback', 'del'])
const DRAWING_TAGS = new Set(['drawing', 'pict'])
const LENGTH_RE = /^(\d{1,4}(?:\.\d{1,3})?)\s*(cm|mm|in|pt|px|%)$/i
const EMU_UNITS: Readonly<Record<string, number>> = {
  cm: EMU_PER_CM,
  mm: EMU_PER_CM / 10,
  in: EMU_PER_INCH,
  pt: EMU_PER_INCH / 72,
  px: EMU_PER_INCH / 96
}

export type EditablePicture = {
  index: number
  partPath: string
  partKind: 'body' | 'header' | 'footer'
  span: XmlSpan
  cx: number | null
  cy: number | null
  name: string
  alt: string
  targetName: string
  embedRelId: string
  isVml: boolean
}

function scanEditablePicturesInPart(
  pkg: DocxPackage,
  partPath: string,
  partKind: 'body' | 'header' | 'footer',
  into: EditablePicture[]
): void {
  const xml = pkg.readXml(partPath)
  if (!xml) {
    return
  }
  const relMap = new Map(pkg.readPartRels(partPath).map((r) => [r.id, r.target]))
  const pushDrawing = (span: XmlSpan): void => {
    const inner = xml.slice(span.openEnd, span.closeStart)
    if (span.localName === 'pict') {
      const imgData = findElementSpans(xml, new Set(['imagedata']), {
        rangeStart: span.openEnd,
        rangeEnd: span.closeStart
      })[0]
      const embedRelId = imgData
        ? (extractXmlAttr(imgData.attrs, 'r:id') ?? extractXmlAttr(imgData.attrs, 'o:relid') ?? '')
        : ''
      if (!embedRelId) {
        return
      }
      const shape = findElementSpans(xml, new Set(['shape']), {
        rangeStart: span.openEnd,
        rangeEnd: span.closeStart
      })[0]
      const target = relMap.get(embedRelId) ?? ''
      into.push({
        index: into.length + 1,
        partPath,
        partKind,
        span,
        cx: null,
        cy: null,
        name: (shape ? extractXmlAttr(shape.attrs, 'id') : null) ?? '',
        alt:
          (shape ? extractXmlAttr(shape.attrs, 'alt') : null) ??
          (imgData ? extractXmlAttr(imgData.attrs, 'o:title') : null) ??
          '',
        targetName: target ? posix.basename(target.replace(/\\/g, '/')) : '',
        embedRelId,
        isVml: true
      })
      return
    }
    if (inner.includes('txbxContent')) {
      for (const nested of findElementSpans(xml, DRAWING_TAGS, {
        rangeStart: span.openEnd,
        rangeEnd: span.closeStart,
        skipLocalNames: SKIP_SCAN
      })) {
        pushDrawing(nested)
      }
      return
    }
    const blip = findElementSpans(xml, new Set(['blip']), {
      rangeStart: span.openEnd,
      rangeEnd: span.closeStart
    })[0]
    const embedRelId = blip
      ? (extractXmlAttr(blip.attrs, 'r:embed') ?? extractXmlAttr(blip.attrs, 'r:link') ?? '').trim()
      : ''
    if (!embedRelId) {
      return
    }
    const extent = findElementSpans(xml, new Set(['extent']), {
      rangeStart: span.openEnd,
      rangeEnd: span.closeStart
    })[0]
    const ext = findElementSpans(xml, new Set(['ext']), {
      rangeStart: span.openEnd,
      rangeEnd: span.closeStart
    })[0]
    const dimSpan = extent ?? ext
    const cx = dimSpan ? Number.parseInt(extractXmlAttr(dimSpan.attrs, 'cx') ?? '', 10) : Number.NaN
    const cy = dimSpan ? Number.parseInt(extractXmlAttr(dimSpan.attrs, 'cy') ?? '', 10) : Number.NaN
    const docPr = findElementSpans(xml, new Set(['docPr', 'cNvPr']), {
      rangeStart: span.openEnd,
      rangeEnd: span.closeStart
    })
    let name = ''
    let alt = ''
    for (const pr of docPr) {
      if (!name) {
        name = (extractXmlAttr(pr.attrs, 'name') ?? '').trim()
      }
      if (!alt) {
        alt = (extractXmlAttr(pr.attrs, 'descr') ?? extractXmlAttr(pr.attrs, 'title') ?? '').trim()
      }
    }
    const target = relMap.get(embedRelId) ?? ''
    into.push({
      index: into.length + 1,
      partPath,
      partKind,
      span,
      cx: Number.isFinite(cx) && cx > 0 ? cx : null,
      cy: Number.isFinite(cy) && cy > 0 ? cy : null,
      name,
      alt,
      targetName: target ? posix.basename(target.replace(/\\/g, '/')) : '',
      embedRelId,
      isVml: false
    })
  }
  for (const span of findElementSpans(xml, DRAWING_TAGS, { skipLocalNames: SKIP_SCAN })) {
    pushDrawing(span)
  }
}

export function listEditablePictures(pkg: DocxPackage): EditablePicture[] {
  const out: EditablePicture[] = []
  scanEditablePicturesInPart(pkg, pkg.mainPartPath, 'body', out)
  for (const h of pkg.listHeaderFooterParts('header')) {
    scanEditablePicturesInPart(pkg, h, 'header', out)
  }
  for (const f of pkg.listHeaderFooterParts('footer')) {
    scanEditablePicturesInPart(pkg, f, 'footer', out)
  }
  return out
}

export function describeEditablePic(pic: EditablePicture): string {
  const size = pic.cx && pic.cy ? imageSizeInCm({ cx: pic.cx, cy: pic.cy }) : 'size unknown'
  const label = pic.alt || pic.name || pic.targetName || `Picture ${pic.index}`
  return `#${pic.index} "${label}" (${size})`
}

export function resolvePictureTarget(
  pictures: readonly EditablePicture[],
  selector: number | string,
  changeNumber: number
): EditablePicture {
  if (pictures.length === 0) {
    throw new OfficeInputError(`Change #${changeNumber} (picture): this document has no pictures.`)
  }
  if (typeof selector === 'number') {
    if (!Number.isInteger(selector) || selector < 1 || selector > pictures.length) {
      throw new OfficeInputError(
        `Change #${changeNumber} (picture): picture #${selector} does not exist (this document has ${pictures.length}: ${pictures.map(describeEditablePic).join('; ')}).`
      )
    }
    return pictures[selector - 1]!
  }
  const needle = selector.trim().toLowerCase()
  if (!needle) {
    throw new OfficeInputError(`Change #${changeNumber} (picture): picture selector cannot be empty.`)
  }
  const fieldsOf = (p: EditablePicture): string[] =>
    [p.alt, p.name, p.targetName].map((s) => s.toLowerCase()).filter(Boolean)
  const exact = pictures.filter((p) => fieldsOf(p).some((f) => f === needle))
  const matched =
    exact.length > 0
      ? exact
      : pictures.filter((p) => fieldsOf(p).some((f) => f.includes(needle)))
  if (matched.length === 0) {
    throw new OfficeInputError(
      `Change #${changeNumber} (picture): could not find a picture matching "${selector}". Available pictures: ${pictures.map(describeEditablePic).join('; ')}.`
    )
  }
  if (matched.length > 1) {
    throw new OfficeInputError(
      `Change #${changeNumber} (picture): "${selector}" matched ${matched.length} pictures (${matched.map(describeEditablePic).join('; ')}). Pick one by number.`
    )
  }
  return matched[0]!
}

export function parsePictureLengthEmu(
  raw: string,
  side: 'width' | 'height',
  areaEmu: number,
  pageEmu: number,
  changeNumber: number
): number {
  const m = LENGTH_RE.exec(raw.trim())
  if (!m) {
    throw new OfficeInputError(
      `Change #${changeNumber} (picture): invalid ${side} "${raw}". Use a number with unit: cm, mm, in, pt, px, or %, e.g. "7cm".`
    )
  }
  const val = Number(m[1])
  const unit = m[2]!.toLowerCase()
  if (!Number.isFinite(val) || val <= 0) {
    throw new OfficeInputError(`Change #${changeNumber} (picture): ${side} must be greater than 0.`)
  }
  const emu =
    unit === '%' ? Math.round((areaEmu * Math.min(100, val)) / 100) : Math.round(val * EMU_UNITS[unit]!)
  if (emu > pageEmu) {
    const pageCm = Math.round((pageEmu / EMU_PER_CM) * 10) / 10
    throw new OfficeInputError(
      `Change #${changeNumber} (picture): requested ${side} "${raw}" exceeds the page ${side} (${pageCm} cm).`
    )
  }
  return Math.max(1, emu)
}

export function readPageBoundsEmu(pkg: DocxPackage): {
  pageW: number
  pageH: number
  contentW: number
  contentH: number
} {
  const docXml = pkg.readXml(pkg.mainPartPath) ?? ''
  const sectPrs = findElementSpans(docXml, new Set(['sectPr']))
  const geo = sectPrs.at(-1)
    ? parseSectGeometry(docXml.slice(sectPrs.at(-1)!.openEnd, sectPrs.at(-1)!.closeStart))
    : { w: DEFAULT_PAGE_W, h: DEFAULT_PAGE_H, top: DEFAULT_MARGIN, bottom: DEFAULT_MARGIN, left: DEFAULT_MARGIN, right: DEFAULT_MARGIN }
  return {
    pageW: geo.w * EMU_PER_TWIP,
    pageH: geo.h * EMU_PER_TWIP,
    contentW: Math.max(EMU_PER_INCH, (geo.w - geo.left - geo.right) * EMU_PER_TWIP),
    contentH: Math.max(EMU_PER_INCH, (geo.h - geo.top - geo.bottom) * EMU_PER_TWIP)
  }
}
