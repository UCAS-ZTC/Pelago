// Electron nativeImage adapter that resizes, applies EXIF orientation, and re-encodes Word images.
import { nativeImage } from 'electron'
import {
  bitmapHasTransparency,
  computeUprightScaledSize,
  orientBitmapPixels,
  pngCanHaveTransparency
} from '../pelago-office-files/pelago-docx-image-transform'
import type {
  DocxImagePrepareInput,
  DocxImagePrepareResult
} from '../runtime/construction/runtime-desktop-surface'

/** Shrinks and uprights a PNG/JPEG via Electron nativeImage; preserves alpha PNGs and encodes photos as JPEG. */
export function prepareElectronDocxImage(
  input: DocxImagePrepareInput
): DocxImagePrepareResult | null {
  const decoded = nativeImage.createFromBuffer(Buffer.from(input.bytes))
  const { width, height } = decoded.getSize()
  if (decoded.isEmpty() || width <= 0 || height <= 0) {
    return null
  }
  const orientation =
    input.mime === 'image/jpeg' && input.exifOrientation >= 1 && input.exifOrientation <= 8
      ? input.exifOrientation
      : 1
  const plan = computeUprightScaledSize(width, height, orientation, input.maxWidthPx)
  // Resize before rotating so large phone photos avoid copying full-resolution bitmaps in JS.
  const resized = plan.needsResize
    ? decoded.resize({
        width: plan.targetRawWidth,
        height: plan.targetRawHeight,
        quality: 'best'
      })
    : decoded
  const resizedSize = resized.getSize()
  if (resized.isEmpty() || resizedSize.width <= 0 || resizedSize.height <= 0) {
    return null
  }

  let finalImage = resized
  if (orientation !== 1) {
    const bitmap = resized.toBitmap()
    if (bitmap.byteLength !== resizedSize.width * resizedSize.height * 4) {
      return null
    }
    const oriented = orientBitmapPixels(
      bitmap,
      resizedSize.width,
      resizedSize.height,
      orientation
    )
    finalImage = nativeImage.createFromBitmap(oriented.bitmap, {
      width: oriented.width,
      height: oriented.height
    })
    if (finalImage.isEmpty()) {
      return null
    }
  }

  const keepPng =
    input.mime === 'image/png' &&
    pngCanHaveTransparency(input.bytes) &&
    bitmapHasTransparency(finalImage.toBitmap())
  const encoded = keepPng ? finalImage.toPNG() : finalImage.toJPEG(input.jpegQuality)
  if (encoded.byteLength === 0) {
    return null
  }
  return {
    bytes: encoded,
    mime: keepPng ? 'image/png' : 'image/jpeg'
  }
}
