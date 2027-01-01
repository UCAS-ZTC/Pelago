// Sandboxed `O_NOFOLLOW` binary file reader & atomic `.pptx` writer integrated with Pelago path sandbox.
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { extname } from 'node:path'
import type { PelagoPresentationSpec } from '../../shared/pelago-presentations/pelago-presentation-types'
import { readLocalFileBounded } from '../filesystem/local-file-io/local-regular-file-read'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import {
  assertWriteTargetNotLockedOrReadOnly,
  formatWriteLockOsError,
  FriendlyFileLockError
} from '../pelago-direct/pelago-direct-file-lock-check'
import { writeFileDurableOrExclusive } from '../pelago-direct/pelago-direct-exclusive-file-write'
import {
  buildDirectTmpWritePath,
  verifyDirectTargetBeforeMutate
} from '../pelago-direct/pelago-direct-file-io'
import {
  ensureSandboxedParentDir,
  PathSandboxError,
  resolveSandboxedReadPath,
  resolveSandboxedWritePath,
  type DirectReadSandboxOptions,
  type DirectWriteSandboxOptions
} from '../pelago-direct/pelago-direct-path-sandbox'
import { PELAGO_OOXML_MAX_COMPRESSED_BYTES } from '../pelago-grounding/pelago-ooxml-zip'
import { MAX_DOCX_RAW_IMAGE_BYTES } from '../pelago-office-files/pelago-docx-image-transform'
import { getRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { validateSafeSvgContent } from './pelago-presentation-lint-helpers'
import { loadSlidePicture, readSvgSize, type ResolvedSlideMediaAsset } from './pelago-pptx-slide-picture'

export const MAX_PPTX_FILE_BYTES = PELAGO_OOXML_MAX_COMPRESSED_BYTES
export const MAX_SLIDE_MEDIA_BYTES = 4 * 1024 * 1024

function buildReadFlags(): number {
  let flags = fsConstants.O_RDONLY
  if (typeof fsConstants.O_NONBLOCK === 'number') {
    flags |= fsConstants.O_NONBLOCK
  }
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  return flags
}

function normalizeWinRealpath(target: string): string {
  return target.replace(/^\\\\\?\\/, '').toLowerCase()
}

/** Reads a binary regular file inside the Pelago path sandbox with `O_NOFOLLOW` & Windows TOCTOU checks. */
export async function readSandboxedBinaryFile(
  launchDirectory: string,
  rawPath: string,
  options?: DirectReadSandboxOptions &
    DirectWriteSandboxOptions & { actsForOwner?: boolean; maxBytes?: number }
): Promise<{ bytes: Buffer; targetPath: string; displayPath: string }> {
  const resolved = await resolveSandboxedReadPath(launchDirectory, rawPath, options)
  const fsTarget = windowsFsPath(resolved.targetPath)
  const maxBytes = options?.maxBytes ?? MAX_PPTX_FILE_BYTES
  const isWin = process.platform === 'win32'
  let preLstat: Awaited<ReturnType<typeof lstat>> | null = null
  let preReal: string | null = null
  if (isWin) {
    preLstat = await lstat(fsTarget, { bigint: true })
    if (preLstat.isSymbolicLink() || !preLstat.isFile()) {
      throw new PathSandboxError(`Refusing binary read: "${resolved.displayPath}" is not a regular file.`)
    }
    preReal = await realpath(fsTarget)
  }
  const handle = await open(fsTarget, buildReadFlags())
  try {
    const stats = await handle.stat({ bigint: true })
    if (!stats.isFile()) {
      throw new PathSandboxError(`Path "${resolved.displayPath}" is not a regular file.`)
    }
    if (isWin && preLstat && preReal !== null) {
      if (stats.dev !== preLstat.dev || stats.ino !== preLstat.ino) {
        throw new PathSandboxError(`Refusing read: "${resolved.displayPath}" changed during open.`)
      }
      const postReal = await realpath(fsTarget).catch(() => null)
      if (!postReal || normalizeWinRealpath(postReal) !== normalizeWinRealpath(preReal)) {
        throw new PathSandboxError(`Refusing read: "${resolved.displayPath}" changed during open.`)
      }
    }
    const bytes = await readLocalFileBounded(handle, maxBytes, Number(stats.size))
    return { bytes, targetPath: resolved.targetPath, displayPath: resolved.displayPath }
  } finally {
    await handle.close()
  }
}

/** Atomically writes a binary `.pptx` buffer inside the Pelago path sandbox with `O_NOFOLLOW` symlink guards. */
export async function writeSandboxedPptxFile(args: {
  launchDirectory: string
  outputPath: string
  buffer: Uint8Array
  writableAllowedDirs?: readonly string[]
  externalWriteScope?: ExternalWriteScope
  exclusiveCreate?: boolean
}): Promise<{ targetPath: string; displayPath: string; byteLength: number }> {
  if (args.buffer.byteLength > MAX_PPTX_FILE_BYTES) {
    throw new Error(`Presentation exceeds maximum size (${MAX_PPTX_FILE_BYTES} bytes).`)
  }
  if (extname(args.outputPath.trim()).toLowerCase() !== '.pptx') {
    throw new PathSandboxError(`Presentation output path must end with ".pptx": "${args.outputPath}".`)
  }
  const resolved = await resolveSandboxedWritePath(args.launchDirectory, args.outputPath, {
    writableAllowedDirs: args.writableAllowedDirs,
    externalWriteScope: args.externalWriteScope
  })
  await ensureSandboxedParentDir(resolved.realRoot, resolved.targetPath)
  const fsTarget = windowsFsPath(resolved.targetPath)
  await assertWriteTargetNotLockedOrReadOnly(fsTarget, resolved.displayPath)
  await verifyDirectTargetBeforeMutate(resolved.realRoot, fsTarget)

  const tmpPath = buildDirectTmpWritePath(fsTarget)
  try {
    if (args.exclusiveCreate) {
      await writeFileDurableOrExclusive(tmpPath, fsTarget, args.buffer, true, 0o600)
    } else {
      await writeFile(tmpPath, args.buffer, { mode: 0o600 })
      await verifyDirectTargetBeforeMutate(resolved.realRoot, fsTarget)
      try {
        await rename(tmpPath, fsTarget)
      } catch {
        // Windows fallback when destination is transiently locked; re-verify non-symlink before direct write.
        await verifyDirectTargetBeforeMutate(resolved.realRoot, fsTarget)
        await writeFile(fsTarget, args.buffer, { mode: 0o600 })
        await unlink(tmpPath).catch(() => undefined)
      }
    }
  } catch (err) {
    await unlink(tmpPath).catch(() => undefined)
    if (err instanceof FriendlyFileLockError) { throw err }
    const lockErr = await formatWriteLockOsError(err, fsTarget, resolved.displayPath)
    if (lockErr) { throw lockErr }
    throw err
  }
  return {
    targetPath: resolved.targetPath,
    displayPath: resolved.displayPath,
    byteLength: args.buffer.byteLength
  }
}

/** Loads slide media assets (inline validated SVG or sandboxed workspace PNG/SVG files). */
export async function resolveSlideMediaAssets(args: {
  spec: PelagoPresentationSpec
  launchDirectory: string
  readOptions?: DirectReadSandboxOptions & DirectWriteSandboxOptions & { actsForOwner?: boolean }
}): Promise<Map<string, ResolvedSlideMediaAsset>> {
  const map = new Map<string, ResolvedSlideMediaAsset>()
  for (const slide of args.spec.slides) {
    const media = slide.media
    if (!media) {
      continue
    }
    if (media.kind === 'svg' && media.svg) {
      const svgError = validateSafeSvgContent(media.svg)
      if (svgError) {
        throw new PathSandboxError(`Slide "${slide.id}" inline SVG rejected: ${svgError}`)
      }
      map.set(slide.id, {
        extension: 'svg',
        bytes: Buffer.from(media.svg, 'utf8'),
        altText: media.altText,
        size: readSvgSize(media.svg)
      })
      continue
    }
    if (media.path) {
      const read = await readSandboxedBinaryFile(args.launchDirectory, media.path, {
        ...args.readOptions,
        // A photo as it comes from the phone is made smaller below.
        maxBytes: getRuntimeDesktopSurface().prepareDocxImage
          ? MAX_DOCX_RAW_IMAGE_BYTES
          : MAX_SLIDE_MEDIA_BYTES
      })
      const isSvg = extname(media.path).toLowerCase() === '.svg' || media.kind === 'svg'
      const svgText = isSvg ? read.bytes.toString('utf8') : ''
      if (isSvg) {
        const svgError = validateSafeSvgContent(svgText)
        if (svgError) {
          throw new PathSandboxError(
            `Slide "${slide.id}" workspace SVG "${read.displayPath}" rejected: ${svgError}`
          )
        }
      }
      const asset: ResolvedSlideMediaAsset = isSvg
        ? { extension: 'svg', bytes: read.bytes, altText: media.altText, size: readSvgSize(svgText) }
        : loadSlidePicture(read.bytes, read.displayPath, media.altText)
      if (asset.bytes.byteLength > MAX_SLIDE_MEDIA_BYTES) {
        throw new PathSandboxError(
          `Slide "${slide.id}" picture "${read.displayPath}" is too large: ${(asset.bytes.byteLength / 1048576).toFixed(1)} MB, at most ${MAX_SLIDE_MEDIA_BYTES / 1048576} MB. Save a smaller copy and use that.`
        )
      }
      map.set(slide.id, asset)
    }
  }
  return map
}
