// Sandboxed local PNG/JPEG image loader for Word documents using `resolveSandboxedReadPath` + `O_NOFOLLOW`.
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename } from 'node:path'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import {
  FileTooLargeError,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'
import { PathSandboxError, resolveSandboxedReadPath } from '../pelago-direct/pelago-direct-path-sandbox'
import type { DirectToolRunContext } from '../pelago-direct/pelago-direct-tool-runner'
import { getSessionWorkspaceBridge } from '../pelago-direct/workspace-bridge/direct-workspace-bridge'
import { getRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  assertSupportedDocxImageUrl,
  MAX_DOCX_IMAGE_BYTES,
  MAX_DOCX_IMAGE_COUNT,
  MAX_DOCX_TOTAL_IMAGE_BYTES,
  parseDocxImageAsset,
  type DocxImageAsset
} from './pelago-docx-image-codec'
import {
  prepareLoadedDocxImageAsset,
  throwOversizedDocxImagesError,
  throwTotalDocxImagesError,
  type LoadedDocxImageRecord,
  type OversizedDocxImageEntry
} from './pelago-docx-image-shrink'
import { MAX_DOCX_RAW_IMAGE_BYTES } from './pelago-docx-image-transform'
import { OfficeInputError } from './pelago-office-xml'

const PERCENT_ESCAPE_RE = /%[0-9a-f]{2}/i

export type LoadedDocxMarkdownImages = {
  assets: Map<string, DocxImageAsset>
  shrunkCount: number
}

class RawImageSizeLimitError extends Error {
  constructor(
    readonly rawUrl: string,
    readonly byteLength: number | null,
    readonly limitBytes: number
  ) {
    super(rawUrl)
  }
}

function buildImageReadFlags(): number {
  let flags = fsConstants.O_RDONLY
  if (typeof fsConstants.O_NONBLOCK === 'number') {
    flags |= fsConstants.O_NONBLOCK
  }
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  return flags
}

async function readRegularImageBytes(
  targetPath: string,
  rawUrl: string,
  maxBytes: number
): Promise<Buffer> {
  const fsTarget = windowsFsPath(targetPath)
  const isWin = process.platform === 'win32'
  let preStat: Awaited<ReturnType<typeof lstat>> | null = null
  let preReal: string | null = null
  if (isWin) {
    preStat = await lstat(fsTarget, { bigint: true })
    if (preStat.isSymbolicLink()) {
      throw new PathSandboxError(`Refusing to read through symbolic link "${rawUrl}".`)
    }
    if (!preStat.isFile()) {
      throw new PathSandboxError(`Path "${rawUrl}" is not a regular file.`)
    }
    preReal = await realpath(fsTarget)
  }
  const handle = await open(fsTarget, buildImageReadFlags())
  try {
    const stats = await handle.stat({ bigint: true })
    if (!stats.isFile()) {
      throw new PathSandboxError(`Path "${rawUrl}" is not a regular file.`)
    }
    if (isWin && preStat && preReal !== null) {
      if (stats.dev !== preStat.dev || stats.ino !== preStat.ino) {
        throw new PathSandboxError(`Refusing read: "${rawUrl}" changed during open.`)
      }
      const postReal = await realpath(fsTarget).catch(() => null)
      if (
        !postReal ||
        postReal.replace(/^\\\\\?\\/, '').toLowerCase() !==
          preReal.replace(/^\\\\\?\\/, '').toLowerCase()
      ) {
        throw new PathSandboxError(`Refusing read: "${rawUrl}" changed during open.`)
      }
    }
    if (stats.size > BigInt(maxBytes)) {
      throw new RawImageSizeLimitError(rawUrl, Number(stats.size), maxBytes)
    }
    return await readLocalFileBounded(handle, maxBytes, Number(stats.size))
  } catch (error) {
    if (error instanceof FileTooLargeError) {
      throw new RawImageSizeLimitError(rawUrl, null, maxBytes)
    }
    throw error
  } finally {
    await handle.close()
  }
}

function formatImageResolveError(rawUrl: string, error: unknown): OfficeInputError {
  if (error instanceof OfficeInputError) {
    return error
  }
  if (error instanceof PathSandboxError) {
    return new OfficeInputError(`Image "${rawUrl}": ${error.message}`)
  }
  if (isENOENT(error)) {
    return new OfficeInputError(`Image "${rawUrl}" was not found.`)
  }
  const detail = error instanceof Error ? error.message : String(error)
  return new OfficeInputError(`Image "${rawUrl}" could not be read: ${detail}`)
}

async function resolveImagePath(
  root: string,
  rawUrl: string,
  readOptions: Parameters<typeof resolveSandboxedReadPath>[2]
): Promise<Awaited<ReturnType<typeof resolveSandboxedReadPath>>> {
  const candidate = rawUrl.trim()
  try {
    return await resolveSandboxedReadPath(root, candidate, readOptions)
  } catch (error) {
    if (isENOENT(error) && PERCENT_ESCAPE_RE.test(candidate)) {
      let decoded: string | null = null
      try {
        decoded = decodeURIComponent(candidate)
      } catch {
        decoded = null
      }
      if (decoded && decoded !== candidate) {
        try {
          return await resolveSandboxedReadPath(root, decoded, readOptions)
        } catch (retryError) {
          throw formatImageResolveError(rawUrl, retryError)
        }
      }
    }
    throw formatImageResolveError(rawUrl, error)
  }
}

/** Resolves, validates, and (on desktop) shrinks Markdown images through `resolveSandboxedReadPath`. */
export async function loadDocxMarkdownImages(
  rawUrls: readonly string[],
  ctx: DirectToolRunContext
): Promise<LoadedDocxMarkdownImages> {
  const byUrl = new Map<string, DocxImageAsset>()
  if (rawUrls.length === 0) {
    return { assets: byUrl, shrunkCount: 0 }
  }
  if (rawUrls.length > MAX_DOCX_IMAGE_COUNT) {
    throw new OfficeInputError(
      `The document references ${rawUrls.length} images; at most ${MAX_DOCX_IMAGE_COUNT} images per Word document are supported.`
    )
  }
  const bridge = getSessionWorkspaceBridge(ctx.sessionId)
  if (bridge && bridge.kind !== 'local') {
    throw new OfficeInputError(
      'Embedding local images in a Word document is only supported in a local workspace on this computer.'
    )
  }
  const root = bridge?.rootPath ?? ctx.launchDirectory
  const readOptions = {
    readonlyAllowedDirs: ctx.readonlyAllowedDirs,
    subordinateHomes: ctx.subordinateHomes,
    readonlyAllowedFiles: ctx.readonlyAllowedFiles,
    writableAllowedDirs: ctx.writableAllowedDirs,
    actsForOwner: ctx.actsForOwner
  }
  const prepareImage = getRuntimeDesktopSurface().prepareDocxImage
  const rawReadLimit = prepareImage ? MAX_DOCX_RAW_IMAGE_BYTES : MAX_DOCX_IMAGE_BYTES
  const seenRawUrls = new Set<string>()
  const byCanonical = new Map<string, DocxImageAsset | null>()
  const records: LoadedDocxImageRecord[] = []
  const oversized: OversizedDocxImageEntry[] = []
  let totalBytes = 0
  let shrunkCount = 0
  let failedBySize = false

  const dropStoredBuffers = (): void => {
    if (failedBySize) {
      return
    }
    failedBySize = true
    byUrl.clear()
    for (const key of byCanonical.keys()) {
      byCanonical.set(key, null)
    }
  }

  for (const rawUrl of rawUrls) {
    if (seenRawUrls.has(rawUrl)) {
      continue
    }
    seenRawUrls.add(rawUrl)
    assertSupportedDocxImageUrl(rawUrl)
    const resolved = await resolveImagePath(root, rawUrl, readOptions)
    if (byCanonical.has(resolved.targetPath)) {
      const existing = byCanonical.get(resolved.targetPath)
      if (existing && !failedBySize) {
        byUrl.set(rawUrl, existing)
      }
      continue
    }
    let rawBytes: Buffer
    try {
      rawBytes = await readRegularImageBytes(resolved.targetPath, rawUrl, rawReadLimit)
    } catch (error) {
      if (error instanceof RawImageSizeLimitError) {
        dropStoredBuffers()
        byCanonical.set(resolved.targetPath, null)
        oversized.push({
          rawUrl: error.rawUrl,
          byteLength: error.byteLength,
          limitBytes: error.limitBytes,
          shrunk: false
        })
        continue
      }
      throw formatImageResolveError(rawUrl, error)
    }
    const parsed = parseDocxImageAsset(rawBytes, basename(resolved.displayPath) || rawUrl)
    const { asset, shrunk } = prepareLoadedDocxImageAsset(rawBytes, parsed, prepareImage)
    if (shrunk) {
      shrunkCount += 1
    }
    const finalBytes = asset.bytes.byteLength
    records.push({ rawUrl, byteLength: finalBytes })
    totalBytes += finalBytes
    if (finalBytes > MAX_DOCX_IMAGE_BYTES) {
      dropStoredBuffers()
      byCanonical.set(resolved.targetPath, null)
      oversized.push({
        rawUrl,
        byteLength: finalBytes,
        limitBytes: MAX_DOCX_IMAGE_BYTES,
        shrunk
      })
      continue
    }
    if (totalBytes > MAX_DOCX_TOTAL_IMAGE_BYTES) {
      dropStoredBuffers()
      byCanonical.set(resolved.targetPath, null)
      continue
    }
    byCanonical.set(resolved.targetPath, failedBySize ? null : asset)
    if (!failedBySize) {
      byUrl.set(rawUrl, asset)
    }
  }

  if (oversized.length > 0) {
    throwOversizedDocxImagesError(oversized)
  }
  if (totalBytes > MAX_DOCX_TOTAL_IMAGE_BYTES) {
    throwTotalDocxImagesError(totalBytes, shrunkCount, records)
  }
  return { assets: byUrl, shrunkCount }
}
