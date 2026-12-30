// Image output assembly for `read_file` / `pelago bot doc read`: desktop resizing, vision gate, and CLI mode.
import {
  DOCX_IMAGE_JPEG_QUALITY,
  MAX_DOCX_DECODE_PIXELS,
  MAX_DOCX_RAW_IMAGE_BYTES
} from '../pelago-office-files/pelago-docx-image-transform'
import { getRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import { MAX_DIRECT_IMAGE_BYTES } from './pelago-direct-image-decode'
import {
  detectDirectImageMime,
  formatDirectPictureSummaryLine,
  formatPictureByteSize,
  type DirectImageMetadata,
  type DirectImageMime
} from './pelago-direct-image-metadata'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'
import {
  gateToolResultImagesForVision,
  resolveDirectModelSupportsVision
} from './pelago-direct-vision-gate'

export const MAX_DIRECT_READ_IMAGE_LONG_EDGE_PX = 1_600
export const MAX_DIRECT_READ_IMAGE_RAW_BYTES = MAX_DOCX_RAW_IMAGE_BYTES
const CLI_IMAGE_VIEWER_HINT = 'To view the picture itself, open it with your own image viewer tool.'
const ANIMATED_IMAGE_NOTE = 'Original animation attached (the model may only see the first frame).'

export function formatDamagedPictureError(displayPath: string): DirectToolExecutionOutput {
  return {
    text: `Cannot open picture "${displayPath}": the file is damaged or not a valid picture.`,
    isError: true
  }
}

export function isBinaryDecodeFailure(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error)
  return /appears to be binary|not valid UTF-8 text/i.test(msg)
}

function computeReadImageTargetMaxWidthPx(meta: DirectImageMetadata): number {
  const longEdge = Math.max(meta.width, meta.height)
  if (longEdge <= MAX_DIRECT_READ_IMAGE_LONG_EDGE_PX) {
    return meta.width
  }
  if (meta.width >= meta.height) {
    return MAX_DIRECT_READ_IMAGE_LONG_EDGE_PX
  }
  // `prepareDocxImage` caps upright width; convert the long-edge cap to width for portrait pictures.
  return Math.max(1, Math.round((meta.width * MAX_DIRECT_READ_IMAGE_LONG_EDGE_PX) / meta.height))
}

function formatOversizedImageReason(
  mime: DirectImageMime,
  fileSizeBytes: number,
  hasDesktopShrink: boolean,
  shrunkByteLength?: number
): string {
  const limit = formatPictureByteSize(MAX_DIRECT_IMAGE_BYTES)
  if (shrunkByteLength !== undefined) {
    return `Image not shown here because it is still ${formatPictureByteSize(shrunkByteLength)} after resizing (above the ${limit} limit).`
  }
  const size = formatPictureByteSize(fileSizeBytes)
  if (mime === 'image/gif' || mime === 'image/webp') {
    return `Image not shown here because it is ${size} (above the ${limit} limit) and automatic resizing is only available for PNG and JPG files.`
  }
  if (!hasDesktopShrink) {
    return `Image not shown here because it is ${size} (above the ${limit} limit) and automatic resizing is unavailable in this headless environment.`
  }
  if (fileSizeBytes > MAX_DIRECT_READ_IMAGE_RAW_BYTES) {
    return `Image not shown here because it is ${size} (above the ${formatPictureByteSize(MAX_DIRECT_READ_IMAGE_RAW_BYTES)} maximum size for automatic resizing).`
  }
  return `Image not shown here because it is ${size} (above the ${limit} limit) and could not be resized.`
}

export async function resolveDirectImageVisionFlag(ctx: DirectToolRunContext): Promise<{
  supportsVision: boolean
  gateFlag: boolean | undefined
}> {
  const supportsVision = await resolveDirectModelSupportsVision(
    ctx.activeSelection,
    ctx.modelFabricService?.store,
    ctx.supportsVision
  )
  const gateFlag = supportsVision
    ? true
    : ctx.supportsVision === false
      ? false
      : ctx.activeSelection
        ? false
        : undefined
  return { supportsVision, gateFlag }
}

/** Formats metadata, applies vision-gate & desktop resizing, and builds a `read_file` result. */
export async function buildDirectReadImageOutput(args: {
  rawBytes: Buffer | null
  fileSizeBytes: number
  meta: DirectImageMetadata | null
  displayPath: string
  untrustedSourceLabel?: string
  outlineOnly?: boolean
  ctx: DirectToolRunContext
}): Promise<DirectToolExecutionOutput> {
  const { rawBytes, fileSizeBytes, meta, displayPath, untrustedSourceLabel, outlineOnly, ctx } = args
  if (!meta) {
    return formatDamagedPictureError(displayPath)
  }
  const summaryLine = formatDirectPictureSummaryLine(displayPath, meta, fileSizeBytes)
  const withFence = (res: DirectToolExecutionOutput): DirectToolExecutionOutput =>
    untrustedSourceLabel && !res.isError ? { ...res, untrustedSourceLabel } : res

  if (ctx.imageOutputMode === 'text-only-cli') {
    return withFence({ text: `${summaryLine}\n${CLI_IMAGE_VIEWER_HINT}`, isError: false })
  }
  if (outlineOnly) {
    return withFence({ text: summaryLine, isError: false })
  }

  const { supportsVision, gateFlag } = await resolveDirectImageVisionFlag(ctx)
  if (!supportsVision) {
    return withFence(
      gateToolResultImagesForVision(
        {
          text: summaryLine,
          isError: false,
          images: [{ kind: 'image', mediaType: meta.mime, data: '' }]
        },
        gateFlag,
        'read_file'
      )
    )
  }

  if (meta.rawWidth * meta.rawHeight > MAX_DOCX_DECODE_PIXELS) {
    return withFence({
      text: `${summaryLine}\nImage not shown here because its pixel dimensions exceed the safe viewing limit.`,
      isError: false
    })
  }

  const prepareImage = getRuntimeDesktopSurface().prepareDocxImage
  const hasDesktopShrink = Boolean(prepareImage)
  if (!rawBytes) {
    return withFence({
      text: `${summaryLine}\n${formatOversizedImageReason(meta.mime, fileSizeBytes, hasDesktopShrink)}`,
      isError: false
    })
  }

  let outBytes = rawBytes
  let outMime: DirectImageMime = meta.mime
  let wasShrunk = false
  const canPrepare = hasDesktopShrink && (meta.mime === 'image/png' || meta.mime === 'image/jpeg')
  const longEdge = Math.max(meta.width, meta.height)
  const needsPrepare =
    canPrepare &&
    (longEdge > MAX_DIRECT_READ_IMAGE_LONG_EDGE_PX ||
      rawBytes.byteLength > MAX_DIRECT_IMAGE_BYTES ||
      meta.exifOrientation !== 1)

  if (needsPrepare && prepareImage && (meta.mime === 'image/png' || meta.mime === 'image/jpeg')) {
    try {
      const prepared = prepareImage({
        bytes: rawBytes,
        mime: meta.mime,
        maxWidthPx: computeReadImageTargetMaxWidthPx(meta),
        jpegQuality: DOCX_IMAGE_JPEG_QUALITY,
        exifOrientation: meta.exifOrientation
      })
      if (prepared && prepared.bytes.byteLength > 0) {
        outBytes = Buffer.from(prepared.bytes)
        outMime = detectDirectImageMime(outBytes) ?? prepared.mime
        wasShrunk = true
      }
    } catch {
      // Fall through to size check below so raw bytes or a clear size reason is returned.
    }
  }

  if (outBytes.byteLength > MAX_DIRECT_IMAGE_BYTES) {
    return withFence({
      text: `${summaryLine}\n${formatOversizedImageReason(
        meta.mime,
        fileSizeBytes,
        hasDesktopShrink,
        wasShrunk ? outBytes.byteLength : undefined
      )}`,
      isError: false
    })
  }

  const text = meta.animated ? `${summaryLine}\n${ANIMATED_IMAGE_NOTE}` : summaryLine
  return withFence({
    text,
    isError: false,
    images: [{ kind: 'image', mediaType: outMime, data: outBytes.toString('base64') }]
  })
}
