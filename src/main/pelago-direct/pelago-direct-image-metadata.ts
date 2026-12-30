// Pure-TS PNG, JPEG, GIF, and WebP header, dimension, orientation, and summary line helpers.
import { extname } from 'node:path'
import { detectImageFileSignature } from '../../shared/file-content/image-file-signature'
import { isSwapAxesOrientation } from '../pelago-office-files/pelago-docx-image-transform'
import { parseJpegMetadata, parseJpegMetadataFromHandle } from './pelago-direct-jpeg-metadata'

export { parseJpegMetadataFromHandle }

export type DirectImageMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

export type DirectImageMetadata = {
  mime: DirectImageMime
  rawWidth: number
  rawHeight: number
  width: number
  height: number
  exifOrientation: number
  animated: boolean
}

const IMAGE_FILE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
const VALID_PNG_BIT_DEPTHS = new Set([1, 2, 4, 8, 16])
const VALID_PNG_COLOR_TYPES = new Set([0, 2, 3, 4, 6])
const MAX_GIF_SCAN_BLOCKS = 4_096

export function hasImageFileExtension(filePath: string): boolean {
  return IMAGE_FILE_EXTENSIONS.has(extname(filePath).toLowerCase())
}

/** Detects PNG, JPEG, GIF, or WebP strictly from binary magic bytes. */
export function detectDirectImageMime(bytes: Uint8Array): DirectImageMime | null {
  return detectImageFileSignature(bytes)?.mimeType ?? null
}

function parsePngMetadata(bytes: Uint8Array, complete: boolean): DirectImageMetadata | null {
  if (bytes.byteLength < 33) {
    return null
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(8, false) !== 13) {
    return null
  }
  const firstType = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!)
  if (firstType !== 'IHDR') {
    return null
  }
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)
  if (
    width <= 0 ||
    height <= 0 ||
    !VALID_PNG_BIT_DEPTHS.has(bytes[24]!) ||
    !VALID_PNG_COLOR_TYPES.has(bytes[25]!) ||
    bytes[26] !== 0 ||
    bytes[27] !== 0 ||
    bytes[28]! > 1
  ) {
    return null
  }
  let offset = 8
  let animated = false
  let seenIdat = false
  let seenIend = false
  while (offset + 12 <= bytes.byteLength) {
    const length = view.getUint32(offset, false)
    const type = String.fromCharCode(
      bytes[offset + 4]!,
      bytes[offset + 5]!,
      bytes[offset + 6]!,
      bytes[offset + 7]!
    )
    const next = offset + 12 + length
    if (next <= offset) {
      return null
    }
    if (next > bytes.byteLength) {
      return complete
        ? null
        : { mime: 'image/png', rawWidth: width, rawHeight: height, width, height, exifOrientation: 1, animated }
    }
    if (type === 'acTL' && !seenIdat && length === 8 && view.getUint32(offset + 8, false) > 1) {
      animated = true
    } else if (type === 'IDAT') {
      seenIdat = true
    } else if (type === 'IEND') {
      seenIend = true
      break
    }
    offset = next
  }
  if (complete && (!seenIdat || !seenIend)) {
    return null
  }
  return { mime: 'image/png', rawWidth: width, rawHeight: height, width, height, exifOrientation: 1, animated }
}

function skipGifSubBlocks(bytes: Uint8Array, start: number): number {
  let pos = start
  while (pos < bytes.byteLength) {
    const subLen = bytes[pos]!
    pos += 1
    if (subLen === 0) {
      return pos
    }
    pos += subLen
    if (pos > bytes.byteLength) {
      return -1
    }
  }
  return -1
}

function parseGifMetadata(bytes: Uint8Array, complete: boolean): DirectImageMetadata | null {
  if (bytes.byteLength < 14) {
    return null
  }
  const width = bytes[6]! | (bytes[7]! << 8)
  const height = bytes[8]! | (bytes[9]! << 8)
  if (width <= 0 || height <= 0) {
    return null
  }
  const packed = bytes[10]!
  const gctBytes = (packed & 0x80) !== 0 ? 3 * (1 << ((packed & 0x07) + 1)) : 0
  let offset = 13 + gctBytes
  if (offset > bytes.byteLength) {
    return complete
      ? null
      : { mime: 'image/gif', rawWidth: width, rawHeight: height, width, height, exifOrientation: 1, animated: false }
  }
  let frameCount = 0
  let blocks = 0
  while (offset < bytes.byteLength && blocks < MAX_GIF_SCAN_BLOCKS) {
    blocks += 1
    const intro = bytes[offset]!
    offset += 1
    if (intro === 0x3b) {
      break
    }
    if (intro === 0x2c) {
      frameCount += 1
      if (frameCount >= 2 || offset + 9 > bytes.byteLength) {
        break
      }
      const imgPacked = bytes[offset + 8]!
      const lctBytes = (imgPacked & 0x80) !== 0 ? 3 * (1 << ((imgPacked & 0x07) + 1)) : 0
      offset += 9 + lctBytes + 1
      if (offset > bytes.byteLength) {
        break
      }
      const after = skipGifSubBlocks(bytes, offset)
      if (after < 0) {
        break
      }
      offset = after
      continue
    }
    if (intro === 0x21) {
      if (offset + 1 > bytes.byteLength) {
        break
      }
      const after = skipGifSubBlocks(bytes, offset + 1)
      if (after < 0) {
        break
      }
      offset = after
      continue
    }
    break
  }
  if (complete && frameCount === 0) {
    return null
  }
  return {
    mime: 'image/gif',
    rawWidth: width,
    rawHeight: height,
    width,
    height,
    exifOrientation: 1,
    animated: frameCount >= 2
  }
}

function parseWebpMetadata(bytes: Uint8Array, complete: boolean): DirectImageMetadata | null {
  if (bytes.byteLength < 20) {
    return null
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(4, true) < 12) {
    return null
  }
  const fourCc = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!)
  const chunkSize = view.getUint32(16, true)
  if (complete && 20 + chunkSize > bytes.byteLength) {
    return null
  }
  let width = 0
  let height = 0
  let animated = false
  if (fourCc === 'VP8 ') {
    if (
      bytes.byteLength < 30 ||
      chunkSize < 10 ||
      (bytes[20]! & 1) !== 0 ||
      bytes[23] !== 0x9d ||
      bytes[24] !== 0x01 ||
      bytes[25] !== 0x2a
    ) {
      return null
    }
    width = (bytes[26]! | (bytes[27]! << 8)) & 0x3fff
    height = (bytes[28]! | (bytes[29]! << 8)) & 0x3fff
  } else if (fourCc === 'VP8L') {
    if (bytes.byteLength < 25 || chunkSize < 5 || bytes[20] !== 0x2f) {
      return null
    }
    const bits = view.getUint32(21, true)
    width = (bits & 0x3fff) + 1
    height = ((bits >>> 14) & 0x3fff) + 1
  } else if (fourCc === 'VP8X') {
    if (bytes.byteLength < 30 || chunkSize < 10) {
      return null
    }
    animated = (bytes[20]! & 0x02) !== 0
    width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16))
    height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16))
  } else {
    return null
  }
  if (width <= 0 || height <= 0) {
    return null
  }
  return { mime: 'image/webp', rawWidth: width, rawHeight: height, width, height, exifOrientation: 1, animated }
}

/** Parses dimensions, EXIF orientation, and animation flags from PNG, JPEG, GIF, or WebP bytes. */
export function parseDirectImageMetadata(
  bytes: Uint8Array,
  options?: { complete?: boolean }
): DirectImageMetadata | null {
  const mime = detectDirectImageMime(bytes)
  if (!mime) {
    return null
  }
  const complete = options?.complete !== false
  if (mime === 'image/png') {
    return parsePngMetadata(bytes, complete)
  }
  if (mime === 'image/jpeg') {
    return parseJpegMetadata(bytes)
  }
  if (mime === 'image/gif') {
    return parseGifMetadata(bytes, complete)
  }
  return parseWebpMetadata(bytes, complete)
}

export function formatPictureByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${bytes} B`
}

function formatExifOrientationNote(orientation: number): string {
  if (isSwapAxesOrientation(orientation)) {
    return ' as you see it (stored on its side)'
  }
  if (orientation === 3) {
    return ' as you see it (stored upside down)'
  }
  if (orientation === 2 || orientation === 4) {
    return ' as you see it (stored flipped)'
  }
  return ''
}

function formatImageTypeLabel(meta: DirectImageMetadata): string {
  switch (meta.mime) {
    case 'image/jpeg':
      return 'JPG'
    case 'image/png':
      return meta.animated ? 'animated PNG' : 'PNG'
    case 'image/gif':
      return meta.animated ? 'animated GIF' : 'GIF'
    case 'image/webp':
      return meta.animated ? 'animated WebP' : 'WebP'
  }
}

/** Formats the canonical single-line summary shared by `read_file` and `pelago bot doc read`. */
export function formatDirectPictureSummaryLine(
  displayPath: string,
  meta: DirectImageMetadata,
  fileSizeBytes: number
): string {
  return `Picture ${displayPath}: ${formatImageTypeLabel(meta)}, ${meta.width} x ${meta.height} pixels${formatExifOrientationNote(meta.exifOrientation)}, ${formatPictureByteSize(fileSizeBytes)}.`
}
