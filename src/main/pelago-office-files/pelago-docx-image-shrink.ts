// Desktop image shrinking orchestration and post-shrink size limit errors for Word documents.
import type {
  DocxImagePrepareResult,
  RuntimeDesktopSurface
} from '../runtime/construction/runtime-desktop-surface'
import {
  MAX_DOCX_IMAGE_BYTES,
  MAX_DOCX_TOTAL_IMAGE_BYTES,
  parseDocxImageAsset,
  type DocxImageAsset
} from './pelago-docx-image-codec'
import {
  DOCX_IMAGE_JPEG_QUALITY,
  DOCX_IMAGE_SHRINK_THRESHOLD_BYTES,
  isSwapAxesOrientation,
  MAX_DOCX_DECODE_PIXELS,
  MAX_DOCX_IMAGE_WIDTH_PX,
  readJpegExifOrientation
} from './pelago-docx-image-transform'
import { OfficeInputError } from './pelago-office-xml'

const MAX_REPORTED_IMAGE_NAMES = 10

export type OversizedDocxImageEntry = {
  rawUrl: string
  byteLength: number | null
  limitBytes: number
  shrunk: boolean
}

export type LoadedDocxImageRecord = {
  rawUrl: string
  byteLength: number
}

function formatMb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(2)
}

function formatImageSizeList(
  items: readonly { rawUrl: string; byteLength: number | null }[]
): string {
  const shown = items
    .slice(0, MAX_REPORTED_IMAGE_NAMES)
    .map((item) =>
      item.byteLength !== null
        ? `"${item.rawUrl}" (${formatMb(item.byteLength)} MB)`
        : `"${item.rawUrl}"`
    )
  if (items.length > MAX_REPORTED_IMAGE_NAMES) {
    shown.push(`and ${items.length - MAX_REPORTED_IMAGE_NAMES} more`)
  }
  return shown.join(', ')
}

/** Shrinks oversized images and uprights EXIF-rotated JPEGs when a desktop image processor is injected. */
export function prepareLoadedDocxImageAsset(
  rawBytes: Buffer,
  asset: DocxImageAsset,
  prepareImage: RuntimeDesktopSurface['prepareDocxImage']
): { asset: DocxImageAsset; shrunk: boolean } {
  if (!prepareImage) {
    return { asset, shrunk: false }
  }
  const exifOrientation = asset.mime === 'image/jpeg' ? readJpegExifOrientation(rawBytes) : 1
  const uprightWidth = isSwapAxesOrientation(exifOrientation) ? asset.heightPx : asset.widthPx
  const needsResize = uprightWidth > MAX_DOCX_IMAGE_WIDTH_PX
  const needsShrink = rawBytes.byteLength > DOCX_IMAGE_SHRINK_THRESHOLD_BYTES || needsResize
  const needsOrient = exifOrientation !== 1
  if (!needsShrink && !needsOrient) {
    return { asset, shrunk: false }
  }
  if (asset.widthPx * asset.heightPx > MAX_DOCX_DECODE_PIXELS) {
    return { asset, shrunk: false }
  }
  let prepared: DocxImagePrepareResult | null = null
  try {
    prepared = prepareImage({
      bytes: rawBytes,
      mime: asset.mime,
      maxWidthPx: MAX_DOCX_IMAGE_WIDTH_PX,
      jpegQuality: DOCX_IMAGE_JPEG_QUALITY,
      exifOrientation
    })
  } catch {
    return { asset, shrunk: false }
  }
  if (!prepared || prepared.bytes.byteLength === 0) {
    return { asset, shrunk: false }
  }
  let nextAsset: DocxImageAsset
  try {
    nextAsset = parseDocxImageAsset(Buffer.from(prepared.bytes), asset.displayName)
  } catch {
    return { asset, shrunk: false }
  }
  // Never bloat an unresized, unrotated image (for example an already-crushed transparent PNG).
  if (!needsResize && !needsOrient && nextAsset.bytes.byteLength >= rawBytes.byteLength) {
    return { asset, shrunk: false }
  }
  const shrunk = needsResize || (needsShrink && nextAsset.bytes.byteLength < rawBytes.byteLength)
  return { asset: nextAsset, shrunk }
}

export function throwOversizedDocxImagesError(oversized: readonly OversizedDocxImageEntry[]): never {
  if (oversized.length === 1) {
    const entry = oversized[0]!
    const limitMb = entry.limitBytes / (1024 * 1024)
    const sizePart =
      entry.byteLength !== null
        ? ` is ${formatMb(entry.byteLength)} MB${entry.shrunk ? ' even after shrinking' : ''}, which`
        : ''
    const limitText =
      entry.limitBytes > MAX_DOCX_IMAGE_BYTES
        ? `${limitMb} MB maximum input size for Word images`
        : `${limitMb} MB per-image limit`
    throw new OfficeInputError(`Image "${entry.rawUrl}"${sizePart} exceeds the ${limitText}.`)
  }
  const allStandard = oversized.every((entry) => entry.limitBytes === MAX_DOCX_IMAGE_BYTES)
  const limitLabel = allStandard
    ? `${MAX_DOCX_IMAGE_BYTES / (1024 * 1024)} MB per-image limit`
    : 'per-image size limit'
  const suffix = oversized.some((entry) => entry.shrunk) ? ' even after shrinking' : ''
  throw new OfficeInputError(
    `These images exceed the ${limitLabel}${suffix}: ${formatImageSizeList(oversized)}. Use smaller images.`
  )
}

export function throwTotalDocxImagesError(
  totalBytes: number,
  shrunkCount: number,
  records: readonly LoadedDocxImageRecord[]
): never {
  const ranked = [...records].sort((a, b) => b.byteLength - a.byteLength)
  throw new OfficeInputError(
    `Images in this document total ${formatMb(totalBytes)} MB${shrunkCount > 0 ? ' after shrinking' : ''}, which exceeds the ${MAX_DOCX_TOTAL_IMAGE_BYTES / (1024 * 1024)} MB total image limit: ${formatImageSizeList(ranked)}. Use fewer or smaller images.`
  )
}
