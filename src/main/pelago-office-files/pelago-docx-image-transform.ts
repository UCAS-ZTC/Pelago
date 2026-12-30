// Pure EXIF orientation parsing, upright scaling math, and bitmap pixel transforms for Word images.

export const DOCX_IMAGE_SHRINK_THRESHOLD_BYTES = 1 * 1024 * 1024
export const MAX_DOCX_IMAGE_WIDTH_PX = 2_000
export const DOCX_IMAGE_JPEG_QUALITY = 85
export const MAX_DOCX_RAW_IMAGE_BYTES = 40 * 1024 * 1024
export const MAX_DOCX_DECODE_PIXELS = 100_000_000

const EXIF_ORIENTATION_TAG = 0x0112
const TIFF_SHORT_TYPE = 3

export type DocxImageScalePlan = {
  uprightWidth: number
  uprightHeight: number
  targetRawWidth: number
  targetRawHeight: number
  targetUprightWidth: number
  targetUprightHeight: number
  needsResize: boolean
}

export function isSwapAxesOrientation(orientation: number): boolean {
  return orientation >= 5 && orientation <= 8
}

function parseExifTiffOrientation(
  bytes: Uint8Array,
  tiffStart: number,
  segmentEnd: number
): number {
  if (tiffStart + 8 > segmentEnd) {
    return 1
  }
  const b0 = bytes[tiffStart]
  const b1 = bytes[tiffStart + 1]
  let littleEndian: boolean
  if (b0 === 0x49 && b1 === 0x49) {
    littleEndian = true
  } else if (b0 === 0x4d && b1 === 0x4d) {
    littleEndian = false
  } else {
    return 1
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint16(tiffStart + 2, littleEndian) !== 0x002a) {
    return 1
  }
  const ifdOffset = view.getUint32(tiffStart + 4, littleEndian)
  const ifdStart = tiffStart + ifdOffset
  if (ifdStart < tiffStart || ifdStart + 2 > segmentEnd) {
    return 1
  }
  const entryCount = view.getUint16(ifdStart, littleEndian)
  for (let i = 0; i < entryCount; i += 1) {
    const entry = ifdStart + 2 + i * 12
    if (entry + 12 > segmentEnd) {
      break
    }
    if (view.getUint16(entry, littleEndian) !== EXIF_ORIENTATION_TAG) {
      continue
    }
    const type = view.getUint16(entry + 2, littleEndian)
    const count = view.getUint32(entry + 4, littleEndian)
    if (type === TIFF_SHORT_TYPE && count >= 1) {
      const value = view.getUint16(entry + 8, littleEndian)
      return value >= 1 && value <= 8 ? value : 1
    }
    return 1
  }
  return 1
}

/** Reads the EXIF Orientation tag (1..8) from a JPEG APP1 Exif segment; returns 1 if absent or malformed. */
export function readJpegExifOrientation(bytes: Uint8Array): number {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return 1
  }
  let offset = 2
  while (offset + 3 < bytes.byteLength) {
    while (offset < bytes.byteLength && bytes[offset] === 0xff) {
      offset += 1
    }
    if (offset >= bytes.byteLength) {
      return 1
    }
    const marker = bytes[offset]!
    offset += 1
    if (marker === 0xd9 || marker === 0xda) {
      return 1
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      continue
    }
    if (offset + 2 > bytes.byteLength) {
      return 1
    }
    const segmentLength = (bytes[offset]! << 8) | bytes[offset + 1]!
    const segmentEnd = offset + segmentLength
    if (segmentLength < 2 || segmentEnd > bytes.byteLength) {
      return 1
    }
    // APP1 carrying "Exif\0\0"; skip other APP1 blocks such as XMP.
    if (
      marker === 0xe1 &&
      segmentLength >= 16 &&
      bytes[offset + 2] === 0x45 &&
      bytes[offset + 3] === 0x78 &&
      bytes[offset + 4] === 0x69 &&
      bytes[offset + 5] === 0x66 &&
      bytes[offset + 6] === 0x00 &&
      bytes[offset + 7] === 0x00
    ) {
      return parseExifTiffOrientation(bytes, offset + 8, segmentEnd)
    }
    offset = segmentEnd
  }
  return 1
}

/** Computes raw and upright target pixel dimensions so upright width never exceeds `maxWidthPx`. */
export function computeUprightScaledSize(
  rawWidth: number,
  rawHeight: number,
  orientation: number,
  maxWidthPx: number
): DocxImageScalePlan {
  const swap = isSwapAxesOrientation(orientation)
  const uprightWidth = swap ? rawHeight : rawWidth
  const uprightHeight = swap ? rawWidth : rawHeight
  const needsResize = uprightWidth > maxWidthPx
  const targetUprightWidth = needsResize ? maxWidthPx : uprightWidth
  const targetUprightHeight = needsResize
    ? Math.max(1, Math.round((uprightHeight * maxWidthPx) / uprightWidth))
    : uprightHeight
  return {
    uprightWidth,
    uprightHeight,
    targetRawWidth: swap ? targetUprightHeight : targetUprightWidth,
    targetRawHeight: swap ? targetUprightWidth : targetUprightHeight,
    targetUprightWidth,
    targetUprightHeight,
    needsResize
  }
}

/** Fast header check: grayscale/RGB/palette PNGs without a tRNS chunk cannot contain transparent pixels. */
export function pngCanHaveTransparency(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 33) {
    return true
  }
  const colorType = bytes[25]
  if (colorType === 4 || colorType === 6) {
    return true
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8
  while (offset + 12 <= bytes.byteLength) {
    const length = view.getUint32(offset, false)
    const type = String.fromCharCode(
      bytes[offset + 4]!,
      bytes[offset + 5]!,
      bytes[offset + 6]!,
      bytes[offset + 7]!
    )
    const next = offset + 12 + length
    if (next > bytes.byteLength || next <= offset) {
      break
    }
    if (type === 'tRNS') {
      return true
    }
    if (type === 'IDAT' || type === 'IEND') {
      return false
    }
    offset = next
  }
  return false
}

/** True if any pixel in a 4-byte-per-pixel (BGRA or RGBA) bitmap has alpha < 255. */
export function bitmapHasTransparency(bitmap: Uint8Array): boolean {
  for (let i = 3; i < bitmap.byteLength; i += 4) {
    if (bitmap[i]! < 255) {
      return true
    }
  }
  return false
}

/** Applies an EXIF orientation (1..8) to a 4-byte-per-pixel bitmap without assuming RGB vs BGR order. */
export function orientBitmapPixels(
  bitmap: Uint8Array,
  width: number,
  height: number,
  orientation: number
): { bitmap: Buffer; width: number; height: number } {
  const expectedBytes = width * height * 4
  if (
    orientation < 2 ||
    orientation > 8 ||
    width <= 0 ||
    height <= 0 ||
    bitmap.byteLength !== expectedBytes
  ) {
    return {
      bitmap: Buffer.from(bitmap.buffer, bitmap.byteOffset, bitmap.byteLength),
      width,
      height
    }
  }
  const swap = isSwapAxesOrientation(orientation)
  const dstWidth = swap ? height : width
  const dstHeight = swap ? width : height
  const out = Buffer.allocUnsafe(expectedBytes)

  for (let sy = 0; sy < height; sy += 1) {
    const srcRow = sy * width
    for (let sx = 0; sx < width; sx += 1) {
      let dx: number
      let dy: number
      switch (orientation) {
        case 2:
          dx = width - 1 - sx
          dy = sy
          break
        case 3:
          dx = width - 1 - sx
          dy = height - 1 - sy
          break
        case 4:
          dx = sx
          dy = height - 1 - sy
          break
        case 5:
          dx = sy
          dy = sx
          break
        case 6:
          dx = height - 1 - sy
          dy = sx
          break
        case 7:
          dx = height - 1 - sy
          dy = width - 1 - sx
          break
        case 8:
          dx = sy
          dy = width - 1 - sx
          break
        default:
          dx = sx
          dy = sy
          break
      }
      const srcIdx = (srcRow + sx) * 4
      const dstIdx = (dy * dstWidth + dx) * 4
      out[dstIdx] = bitmap[srcIdx]!
      out[dstIdx + 1] = bitmap[srcIdx + 1]!
      out[dstIdx + 2] = bitmap[srcIdx + 2]!
      out[dstIdx + 3] = bitmap[srcIdx + 3]!
    }
  }
  return { bitmap: out, width: dstWidth, height: dstHeight }
}
