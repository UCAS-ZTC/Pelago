// Pure-TS JPEG dimension & EXIF orientation parser (buffer and positioned-handle scanner).
import type { FileHandle } from 'node:fs/promises'
import {
  isSwapAxesOrientation,
  readJpegExifOrientation
} from '../pelago-office-files/pelago-docx-image-transform'
import type { DirectImageMetadata } from './pelago-direct-image-metadata'

const MAX_JPEG_SCAN_SEGMENTS = 2_048

function isJpegSofMarker(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  )
}

function buildJpegMetadata(
  rawWidth: number,
  rawHeight: number,
  exifOrientation: number
): DirectImageMetadata | null {
  if (rawWidth <= 0 || rawHeight <= 0) {
    return null
  }
  const swap = isSwapAxesOrientation(exifOrientation)
  return {
    mime: 'image/jpeg',
    rawWidth,
    rawHeight,
    width: swap ? rawHeight : rawWidth,
    height: swap ? rawWidth : rawHeight,
    exifOrientation,
    animated: false
  }
}

/** Parses JPEG raw/upright pixel dimensions and EXIF orientation from an in-memory buffer. */
export function parseJpegMetadata(bytes: Uint8Array): DirectImageMetadata | null {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null
  }
  const exifOrientation = readJpegExifOrientation(bytes)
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
    if (isJpegSofMarker(marker)) {
      if (segmentLength < 7) {
        return null
      }
      const rawHeight = (bytes[offset + 3]! << 8) | bytes[offset + 4]!
      const rawWidth = (bytes[offset + 5]! << 8) | bytes[offset + 6]!
      return buildJpegMetadata(rawWidth, rawHeight, exifOrientation)
    }
    offset += segmentLength
  }
  return null
}

/** Scans JPEG EXIF + SOF headers via positioned reads so huge photos never need full buffering. */
export async function parseJpegMetadataFromHandle(
  handle: FileHandle,
  fileSizeBytes: number
): Promise<DirectImageMetadata | null> {
  if (fileSizeBytes < 4) {
    return null
  }
  const probe = Buffer.allocUnsafe(16)
  const lenBuf = Buffer.allocUnsafe(2)
  const sofBuf = Buffer.allocUnsafe(7)
  let offset = 2
  let exifOrientation = 1
  let segments = 0
  while (offset + 2 <= fileSizeBytes && segments < MAX_JPEG_SCAN_SEGMENTS) {
    const want = Math.min(probe.byteLength, fileSizeBytes - offset)
    const { bytesRead } = await handle.read(probe, 0, want, offset)
    if (bytesRead < 2 || probe[0] !== 0xff) {
      return null
    }
    let i = 0
    while (i < bytesRead && probe[i] === 0xff) {
      i += 1
    }
    if (i === bytesRead) {
      offset += i
      continue
    }
    const marker = probe[i]!
    const afterMarker = offset + i + 1
    if (marker === 0xd9 || marker === 0xda) {
      return null
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      offset = afterMarker
      continue
    }
    if (afterMarker + 2 > fileSizeBytes) {
      return null
    }
    const lenRead = await handle.read(lenBuf, 0, 2, afterMarker)
    if (lenRead.bytesRead < 2) {
      return null
    }
    const segmentLength = (lenBuf[0]! << 8) | lenBuf[1]!
    if (segmentLength < 2 || afterMarker + segmentLength > fileSizeBytes) {
      return null
    }
    segments += 1
    if (marker === 0xe1 && exifOrientation === 1 && segmentLength >= 16) {
      const segBuf = Buffer.allocUnsafe(segmentLength)
      const segRead = await handle.read(segBuf, 0, segmentLength, afterMarker)
      if (segRead.bytesRead === segmentLength) {
        const synthetic = Buffer.concat([
          Buffer.from([0xff, 0xd8, 0xff, 0xe1]),
          segBuf,
          Buffer.from([0xff, 0xd9])
        ])
        exifOrientation = readJpegExifOrientation(synthetic)
      }
    }
    if (isJpegSofMarker(marker)) {
      if (segmentLength < 7) {
        return null
      }
      const sofRead = await handle.read(sofBuf, 0, 7, afterMarker)
      if (sofRead.bytesRead < 7) {
        return null
      }
      const rawHeight = (sofBuf[3]! << 8) | sofBuf[4]!
      const rawWidth = (sofBuf[5]! << 8) | sofBuf[6]!
      return buildJpegMetadata(rawWidth, rawHeight, exifOrientation)
    }
    offset = afterMarker + segmentLength
  }
  return null
}
