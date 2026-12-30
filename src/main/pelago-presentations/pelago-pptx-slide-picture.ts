// Pictures of a slide: read by content (PNG or JPG), upright, small enough, and placed without squeezing them.
import { parseDocxImageAsset } from '../pelago-office-files/pelago-docx-image-codec'
import { prepareLoadedDocxImageAsset } from '../pelago-office-files/pelago-docx-image-shrink'
import { getRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import type { BoxRect } from './pelago-pptx-xml-helpers'

export type SlidePictureSize = { width: number; height: number }

export type ResolvedSlideMediaAsset = {
  extension: 'png' | 'jpeg' | 'svg'
  bytes: Uint8Array
  altText: string
  /** Only the proportion counts; without it the picture fills its place. */
  size?: SlidePictureSize
}

/** Reads a PNG or JPG file for a slide; a photo from a phone is turned upright and made smaller first. */
export function loadSlidePicture(
  bytes: Buffer,
  displayPath: string,
  altText: string
): ResolvedSlideMediaAsset {
  const asset = prepareLoadedDocxImageAsset(
    bytes,
    parseDocxImageAsset(bytes, displayPath),
    getRuntimeDesktopSurface().prepareDocxImage
  ).asset
  return {
    extension: asset.ext,
    bytes: asset.bytes,
    altText,
    size: { width: asset.widthPx, height: asset.heightPx }
  }
}

function svgLength(tag: string, name: string): number | undefined {
  const found = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([0-9.]+)\\s*(?:px|pt|mm|cm|in)?\\s*["']`, 'i').exec(tag)
  const value = found ? Number(found[1]) : Number.NaN
  return Number.isFinite(value) && value > 0 ? value : undefined
}

/** The proportion a drawing was made for: its width and height, else its view box. */
export function readSvgSize(svg: string): SlidePictureSize | undefined {
  const tag = /<svg\b[^>]*>/i.exec(svg)?.[0]
  if (!tag) {
    return undefined
  }
  const width = svgLength(tag, 'width')
  const height = svgLength(tag, 'height')
  if (width && height) {
    return { width, height }
  }
  const box = /\sviewBox\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.trim().split(/[\s,]+/).map(Number)
  return box?.length === 4 && box[2]! > 0 && box[3]! > 0
    ? { width: box[2]!, height: box[3]! }
    : undefined
}

/** The largest rectangle of the picture's own proportion inside the place kept for it, in the middle. */
export function fitPictureInRect(rect: BoxRect, size: SlidePictureSize | undefined): BoxRect {
  if (!size || size.width <= 0 || size.height <= 0) {
    return rect
  }
  const scale = Math.min(rect.w / size.width, rect.h / size.height)
  const w = size.width * scale
  const h = size.height * scale
  return { x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - h) / 2, w, h }
}
