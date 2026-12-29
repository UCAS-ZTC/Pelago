// Pure PNG/JPEG dimension parsing, EMU scaling, and DrawingML XML for Word images.
import type { Definition, RootContent } from 'mdast'
import { detectImageMagicMime } from '../pelago-direct/pelago-direct-image-decode'
import { escapeOfficeXml, OFFICE_REL_NS, OfficeInputError, type OfficeRelationship } from './pelago-office-xml'

/** A photo from a phone fits; all of them together stay below what an Office file may have to be read again. */
export const MAX_DOCX_IMAGE_BYTES = 8 * 1024 * 1024
export const MAX_DOCX_TOTAL_IMAGE_BYTES = 9 * 1024 * 1024
export const MAX_DOCX_IMAGE_COUNT = 50

const EMU_PER_INCH = 914_400
const EMU_PER_TWIP = 635
const DEFAULT_DPI = 96
const MIN_REASONABLE_DPI = 72
const MAX_REASONABLE_DPI = 600
const MAX_PAGE_HEIGHT_FRACTION = 0.85

const WEB_URL_RE = /^(?:https?:\/\/|\/\/|ftp:\/\/|data:|blob:)/i
const FILE_URL_RE = /^file:/i

export type DocxImageAsset = {
  bytes: Buffer
  mime: 'image/png' | 'image/jpeg'
  ext: 'png' | 'jpeg'
  widthPx: number
  heightPx: number
  dpiX: number
  dpiY: number
  displayName: string
}

export type DocxMediaPart = {
  path: string
  bytes: Buffer
  ext: 'png' | 'jpeg'
}

function clampDpi(raw: number): number {
  return Number.isFinite(raw) && raw >= MIN_REASONABLE_DPI && raw <= MAX_REASONABLE_DPI
    ? raw
    : DEFAULT_DPI
}

function readPngDimensions(bytes: Uint8Array): { widthPx: number; heightPx: number; dpiX: number; dpiY: number } | null {
  if (bytes.byteLength < 24) {
    return null
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const widthPx = view.getUint32(16, false)
  const heightPx = view.getUint32(20, false)
  if (widthPx <= 0 || heightPx <= 0) {
    return null
  }
  let dpiX = DEFAULT_DPI
  let dpiY = DEFAULT_DPI
  let offset = 8
  while (offset + 12 <= bytes.byteLength) {
    const length = view.getUint32(offset, false)
    const type = String.fromCharCode(
      bytes[offset + 4]!,
      bytes[offset + 5]!,
      bytes[offset + 6]!,
      bytes[offset + 7]!
    )
    const dataStart = offset + 8
    const next = dataStart + length + 4
    if (next > bytes.byteLength || next <= offset) {
      break
    }
    if (type === 'pHYs' && length === 9 && bytes[dataStart + 8] === 1) {
      dpiX = clampDpi(Math.round(view.getUint32(dataStart, false) * 0.0254))
      dpiY = clampDpi(Math.round(view.getUint32(dataStart + 4, false) * 0.0254))
      break
    }
    if (type === 'IDAT' || type === 'IEND') {
      break
    }
    offset = next
  }
  return { widthPx, heightPx, dpiX, dpiY }
}

function isJpegSofMarker(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  )
}

function readJpegDimensions(bytes: Uint8Array): { widthPx: number; heightPx: number; dpiX: number; dpiY: number } | null {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null
  }
  let dpiX = DEFAULT_DPI
  let dpiY = DEFAULT_DPI
  let offset = 2
  while (offset + 3 < bytes.byteLength) {
    while (offset < bytes.byteLength && bytes[offset] === 0xff) {
      offset += 1
    }
    if (offset >= bytes.byteLength) {
      return null
    }
    const marker = bytes[offset]!
    offset += 1
    if (marker === 0xd9 || marker === 0xda) {
      return null
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      continue
    }
    if (offset + 2 > bytes.byteLength) {
      return null
    }
    const segmentLength = (bytes[offset]! << 8) | bytes[offset + 1]!
    if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) {
      return null
    }
    if (
      marker === 0xe0 &&
      segmentLength >= 16 &&
      bytes[offset + 2] === 0x4a &&
      bytes[offset + 3] === 0x46 &&
      bytes[offset + 4] === 0x49 &&
      bytes[offset + 5] === 0x46 &&
      bytes[offset + 6] === 0x00
    ) {
      const units = bytes[offset + 9]!
      const xDensity = (bytes[offset + 10]! << 8) | bytes[offset + 11]!
      const yDensity = (bytes[offset + 12]! << 8) | bytes[offset + 13]!
      if (units === 1) {
        dpiX = clampDpi(xDensity)
        dpiY = clampDpi(yDensity)
      } else if (units === 2) {
        dpiX = clampDpi(Math.round(xDensity * 2.54))
        dpiY = clampDpi(Math.round(yDensity * 2.54))
      }
    }
    if (isJpegSofMarker(marker)) {
      if (segmentLength < 7) {
        return null
      }
      const heightPx = (bytes[offset + 3]! << 8) | bytes[offset + 4]!
      const widthPx = (bytes[offset + 5]! << 8) | bytes[offset + 6]!
      return widthPx > 0 && heightPx > 0 ? { widthPx, heightPx, dpiX, dpiY } : null
    }
    offset += segmentLength
  }
  return null
}

/** Validates real PNG/JPEG magic bytes and extracts pixel size and DPI. */
export function parseDocxImageAsset(bytes: Buffer, displayName: string): DocxImageAsset {
  const mime = detectImageMagicMime(bytes)
  if (mime !== 'image/png' && mime !== 'image/jpeg') {
    throw new OfficeInputError(
      `Image "${displayName}" is not a supported PNG or JPG image. Only local PNG and JPG files can be inserted into a Word document.`
    )
  }
  const dims = mime === 'image/png' ? readPngDimensions(bytes) : readJpegDimensions(bytes)
  if (!dims) {
    throw new OfficeInputError(
      `Image "${displayName}" could not be read as a valid ${mime === 'image/png' ? 'PNG' : 'JPG'} image (missing or invalid image dimensions).`
    )
  }
  return { bytes, mime, ext: mime === 'image/png' ? 'png' : 'jpeg', ...dims, displayName }
}

/** Scales an image proportionally to fit page content width and height without ever upscaling. */
export function computeDocxImageExtentEmu(
  asset: Pick<DocxImageAsset, 'widthPx' | 'heightPx' | 'dpiX' | 'dpiY'>,
  contentWidthTwips: number,
  contentHeightTwips: number
): { cx: number; cy: number } {
  const naturalW = (asset.widthPx / asset.dpiX) * EMU_PER_INCH
  const naturalH = (asset.heightPx / asset.dpiY) * EMU_PER_INCH
  const maxW = Math.max(EMU_PER_INCH, contentWidthTwips * EMU_PER_TWIP)
  const maxH = Math.max(EMU_PER_INCH, Math.floor(contentHeightTwips * EMU_PER_TWIP * MAX_PAGE_HEIGHT_FRACTION))
  const scale = Math.min(1, maxW / naturalW, maxH / naturalH)
  return {
    cx: Math.max(1, Math.round(naturalW * scale)),
    cy: Math.max(1, Math.round(naturalH * scale))
  }
}

export function buildDocxImageRunXml(args: {
  rId: string
  docPrId: number
  cx: number
  cy: number
  name: string
  alt: string
}): string {
  const safeName = escapeOfficeXml(args.name || `Image ${args.docPrId}`)
  const safeAlt = escapeOfficeXml(args.alt || safeName)
  return (
    '<w:r><w:drawing>' +
    '<wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
    `<wp:extent cx="${args.cx}" cy="${args.cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${args.docPrId}" name="${safeName}" descr="${safeAlt}"/>` +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    `<pic:nvPicPr><pic:cNvPr id="${args.docPrId}" name="${safeName}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${args.rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${args.cx}" cy="${args.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'
  )
}

export function assertSupportedDocxImageUrl(rawUrl: string): void {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new OfficeInputError('An image reference has an empty file path. Give a local PNG or JPG file path.')
  }
  if (WEB_URL_RE.test(trimmed)) {
    throw new OfficeInputError(
      `Image "${trimmed}" is a web or inline URL. Remote images are not downloaded when creating a Word document; save the image as a local PNG or JPG file first, then use its local path.`
    )
  }
  if (FILE_URL_RE.test(trimmed)) {
    throw new OfficeInputError(
      `Image "${trimmed}" uses a file:// URL. Use a normal local file path inside your allowed folders instead.`
    )
  }
}

/** Walks a Markdown AST and returns all image URLs in document order. */
export function collectMarkdownImageUrls(
  nodes: readonly RootContent[],
  definitions: ReadonlyMap<string, Definition>
): string[] {
  const urls: string[] = []
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') {
      return
    }
    const typed = node as { type?: string; url?: string; identifier?: string; children?: unknown[] }
    if (typed.type === 'image' && typeof typed.url === 'string') {
      urls.push(typed.url)
    } else if (typed.type === 'imageReference' && typeof typed.identifier === 'string') {
      const def = definitions.get(typed.identifier)
      if (def) {
        urls.push(def.url)
      }
    }
    if (Array.isArray(typed.children)) {
      for (const child of typed.children) {
        visit(child)
      }
    }
  }
  for (const node of nodes) {
    visit(node)
  }
  return urls
}

/** Deduplicates media parts and issues unique `wp:docPr` IDs while rendering Word image runs. */
export class DocxImageRegistry {
  count = 0
  readonly mediaParts: DocxMediaPart[] = []
  private readonly assetRelIds = new Map<DocxImageAsset, string>()
  private nextDocPrId = 1

  constructor(
    private readonly assets: ReadonlyMap<string, DocxImageAsset> | undefined,
    private readonly relationships: OfficeRelationship[],
    private readonly contentHeightTwips: number
  ) {}

  renderRun(url: string, alt: string, availWidthTwips: number): string | null {
    assertSupportedDocxImageUrl(url)
    const asset = this.assets?.get(url)
    if (!asset) {
      if (this.assets) {
        throw new OfficeInputError(`Image "${url}" could not be loaded.`)
      }
      return null
    }
    let rId = this.assetRelIds.get(asset)
    if (!rId) {
      const index = this.mediaParts.length + 1
      rId = `rIdImage${index}`
      const target = `media/image${index}.${asset.ext}`
      this.mediaParts.push({ path: `word/${target}`, bytes: asset.bytes, ext: asset.ext })
      this.relationships.push({ id: rId, type: `${OFFICE_REL_NS}/image`, target })
      this.assetRelIds.set(asset, rId)
    }
    const { cx, cy } = computeDocxImageExtentEmu(asset, availWidthTwips, this.contentHeightTwips)
    this.count += 1
    return buildDocxImageRunXml({
      rId,
      docPrId: this.nextDocPrId++,
      cx,
      cy,
      name: asset.displayName,
      alt
    })
  }
}
