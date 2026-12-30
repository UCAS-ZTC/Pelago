// Fd-safe local and remote-bridge image-or-text file reader for Pelago Direct `read_file`.
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import {
  FileTooLargeError,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'
import { getRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  decodeDirectTextBuffer,
  MAX_DIRECT_READ_FILE_BYTES,
  readDirectRegularTextFile
} from './pelago-direct-file-io'
import { MAX_DIRECT_IMAGE_BYTES } from './pelago-direct-image-decode'
import {
  detectDirectImageMime,
  hasImageFileExtension,
  parseDirectImageMetadata,
  parseJpegMetadataFromHandle
} from './pelago-direct-image-metadata'
import {
  buildDirectReadImageOutput,
  formatDamagedPictureError,
  isBinaryDecodeFailure,
  MAX_DIRECT_READ_IMAGE_RAW_BYTES,
  resolveDirectImageVisionFlag
} from './pelago-direct-image-output'
import { PathSandboxError, resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'
import type { DirectWorkspaceBridge } from './workspace-bridge/direct-workspace-bridge'

const IMAGE_SNIFF_PREFIX_BYTES = 64 * 1024

function buildSafeReadFlags(): number {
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

async function tryReadLocalImageFile(args: {
  targetPath: string
  displayPath: string
  untrustedSourceLabel?: string
  outlineOnly?: boolean
  ctx: DirectToolRunContext
}): Promise<DirectToolExecutionOutput | null> {
  const { targetPath, displayPath, untrustedSourceLabel, outlineOnly, ctx } = args
  const fsTarget = windowsFsPath(targetPath)
  const isWin = process.platform === 'win32'
  let preLstat: Awaited<ReturnType<typeof lstat>> | null = null
  let preReal: string | null = null
  if (isWin) {
    preLstat = await lstat(fsTarget, { bigint: true })
    if (preLstat.isSymbolicLink()) {
      throw new PathSandboxError(`Refusing to read through symbolic link "${displayPath}".`)
    }
    if (!preLstat.isFile()) {
      throw new PathSandboxError(`Path "${displayPath}" is not a regular file.`)
    }
    preReal = await realpath(fsTarget)
  }
  const handle = await open(fsTarget, buildSafeReadFlags())
  try {
    const stats = await handle.stat({ bigint: true })
    if (!stats.isFile()) {
      throw new PathSandboxError(`Path "${displayPath}" is not a regular file.`)
    }
    if (isWin && preLstat && preReal !== null) {
      if (stats.dev !== preLstat.dev || stats.ino !== preLstat.ino) {
        throw new PathSandboxError(`Refusing read: "${displayPath}" changed during open.`)
      }
      const postReal = await realpath(fsTarget).catch(() => null)
      if (!postReal || normalizeWinRealpath(postReal) !== normalizeWinRealpath(preReal)) {
        throw new PathSandboxError(`Refusing read: "${displayPath}" changed during open.`)
      }
    }
    const fileSizeBytes = Number(stats.size)
    if (fileSizeBytes === 0) {
      return null
    }
    const headLen = Math.min(fileSizeBytes, IMAGE_SNIFF_PREFIX_BYTES)
    const headBuf = Buffer.allocUnsafe(headLen)
    const { bytesRead } = await handle.read(headBuf, 0, headLen, 0)
    const prefix = headBuf.subarray(0, bytesRead)
    const mime = detectDirectImageMime(prefix)
    if (!mime) {
      return null
    }

    const needsPayload =
      ctx.imageOutputMode !== 'text-only-cli' &&
      outlineOnly !== true &&
      (await resolveDirectImageVisionFlag(ctx)).supportsVision
    const canShrink =
      Boolean(getRuntimeDesktopSurface().prepareDocxImage) &&
      (mime === 'image/png' || mime === 'image/jpeg')
    const readLimit = canShrink ? MAX_DIRECT_READ_IMAGE_RAW_BYTES : MAX_DIRECT_IMAGE_BYTES

    if (needsPayload && fileSizeBytes <= readLimit) {
      let fullBytes: Buffer | null = null
      try {
        fullBytes =
          fileSizeBytes <= bytesRead
            ? prefix
            : await readLocalFileBounded(handle, readLimit, fileSizeBytes)
      } catch (error) {
        if (!(error instanceof FileTooLargeError)) {
          throw error
        }
      }
      if (fullBytes) {
        const meta = parseDirectImageMetadata(fullBytes, { complete: true })
        return buildDirectReadImageOutput({
          rawBytes: fullBytes,
          fileSizeBytes: fullBytes.byteLength,
          meta,
          displayPath,
          untrustedSourceLabel,
          outlineOnly,
          ctx
        })
      }
    }

    // Read full GIF up to 5 MiB when inspecting metadata-only so multi-frame animation matches across modes.
    let gifBytes: Buffer | null = null
    if (mime === 'image/gif' && fileSizeBytes > bytesRead && fileSizeBytes <= MAX_DIRECT_IMAGE_BYTES) {
      gifBytes = await readLocalFileBounded(handle, MAX_DIRECT_IMAGE_BYTES, fileSizeBytes).catch(() => null)
    }
    const meta = gifBytes
      ? parseDirectImageMetadata(gifBytes, { complete: true })
      : fileSizeBytes <= bytesRead
        ? parseDirectImageMetadata(prefix, { complete: true })
        : mime === 'image/jpeg'
          ? await parseJpegMetadataFromHandle(handle, fileSizeBytes)
          : parseDirectImageMetadata(prefix, { complete: false })
    return buildDirectReadImageOutput({
      rawBytes: null,
      fileSizeBytes,
      meta,
      displayPath,
      untrustedSourceLabel,
      outlineOnly,
      ctx
    })
  } finally {
    await handle.close()
  }
}

export type DirectPlainOrImageReadResult =
  | { kind: 'image'; output: DirectToolExecutionOutput }
  | { kind: 'text'; content: string; displayPath: string; isExternalReadonly: boolean }

type UntrustedLabelResolver = (
  displayPath: string,
  targetPath: string,
  isExternalReadonly: boolean
) => string | undefined

async function readLocalPlainOrImage(args: {
  targetPath: string
  displayPath: string
  isExternalReadonly: boolean
  overflowUntrustedLabel?: string
  outlineOnly?: boolean
  ctx: DirectToolRunContext
  resolveUntrustedLabel: UntrustedLabelResolver
}): Promise<DirectPlainOrImageReadResult> {
  const {
    targetPath,
    displayPath,
    isExternalReadonly,
    overflowUntrustedLabel,
    outlineOnly,
    ctx,
    resolveUntrustedLabel
  } = args
  const untrustedSourceLabel =
    overflowUntrustedLabel ?? resolveUntrustedLabel(displayPath, targetPath, isExternalReadonly)
  const imageOut = await tryReadLocalImageFile({
    targetPath,
    displayPath,
    untrustedSourceLabel,
    outlineOnly,
    ctx
  })
  if (imageOut) {
    return { kind: 'image', output: imageOut }
  }
  try {
    const content = await readDirectRegularTextFile(targetPath, displayPath)
    return { kind: 'text', content, displayPath, isExternalReadonly }
  } catch (error) {
    if (hasImageFileExtension(targetPath || displayPath) && isBinaryDecodeFailure(error)) {
      return { kind: 'image', output: formatDamagedPictureError(displayPath) }
    }
    throw error
  }
}

/** Reads either a picture (by magic header) or a regular text file across local and remote workspaces. */
export async function readDirectPlainOrImageFile(args: {
  rawPath: string
  targetPath: string
  displayPath: string
  isRemoteBridge: boolean
  bridge?: DirectWorkspaceBridge
  isExternalReadonly: boolean
  overflowUntrustedLabel?: string
  outlineOnly?: boolean
  ctx: DirectToolRunContext
  resolveUntrustedLabel: UntrustedLabelResolver
}): Promise<DirectPlainOrImageReadResult> {
  const {
    rawPath,
    targetPath,
    displayPath,
    isRemoteBridge,
    bridge,
    isExternalReadonly,
    overflowUntrustedLabel,
    outlineOnly,
    ctx,
    resolveUntrustedLabel
  } = args
  if (!isRemoteBridge || !bridge) {
    return readLocalPlainOrImage({
      targetPath,
      displayPath,
      isExternalReadonly,
      overflowUntrustedLabel,
      outlineOnly,
      ctx,
      resolveUntrustedLabel
    })
  }
  try {
    const remoteMaxBytes = hasImageFileExtension(rawPath)
      ? MAX_DIRECT_READ_IMAGE_RAW_BYTES
      : MAX_DIRECT_READ_FILE_BYTES
    const res = await bridge.readBinaryFile(rawPath, { maxBytes: remoteMaxBytes, signal: ctx.signal })
    if (detectDirectImageMime(res.buffer)) {
      const untrustedSourceLabel =
        overflowUntrustedLabel ?? resolveUntrustedLabel(res.displayPath, res.resolvedPath, false)
      const meta = parseDirectImageMetadata(res.buffer, { complete: true })
      const output = await buildDirectReadImageOutput({
        rawBytes: res.buffer,
        fileSizeBytes: res.buffer.byteLength,
        meta,
        displayPath: res.displayPath,
        untrustedSourceLabel,
        outlineOnly,
        ctx
      })
      return { kind: 'image', output }
    }
    if (res.buffer.byteLength > MAX_DIRECT_READ_FILE_BYTES) {
      throw new Error(`File "${res.displayPath}" exceeds ${MAX_DIRECT_READ_FILE_BYTES} bytes limit.`)
    }
    try {
      const content = decodeDirectTextBuffer(res.buffer, res.resolvedPath, res.displayPath)
      return { kind: 'text', content, displayPath: res.displayPath, isExternalReadonly: false }
    } catch (decodeErr) {
      if (hasImageFileExtension(res.resolvedPath || res.displayPath) && isBinaryDecodeFailure(decodeErr)) {
        return { kind: 'image', output: formatDamagedPictureError(res.displayPath) }
      }
      throw decodeErr
    }
  } catch (err) {
    if (ctx.readonlyAllowedDirs?.length || ctx.readonlyAllowedFiles?.length) {
      const allowed = await resolveSandboxedReadPath(ctx.launchDirectory, rawPath, {
        readonlyAllowedDirs: ctx.readonlyAllowedDirs,
        readonlyAllowedFiles: ctx.readonlyAllowedFiles,
        externalWriteScope: ctx.externalWriteScope,
        actsForOwner: ctx.actsForOwner
      })
      return readLocalPlainOrImage({
        targetPath: allowed.targetPath,
        displayPath: allowed.displayPath,
        isExternalReadonly: true,
        overflowUntrustedLabel,
        outlineOnly,
        ctx,
        resolveUntrustedLabel
      })
    }
    throw err
  }
}
