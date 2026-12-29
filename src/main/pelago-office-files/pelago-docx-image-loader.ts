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
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  assertSupportedDocxImageUrl,
  MAX_DOCX_IMAGE_BYTES,
  MAX_DOCX_IMAGE_COUNT,
  MAX_DOCX_TOTAL_IMAGE_BYTES,
  parseDocxImageAsset,
  type DocxImageAsset
} from './pelago-docx-image-codec'
import { OfficeInputError } from './pelago-office-xml'

const PERCENT_ESCAPE_RE = /%[0-9a-f]{2}/i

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

async function readRegularImageBytes(targetPath: string, rawUrl: string): Promise<Buffer> {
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
        postReal.replace(/^\\\\\?\\/, '').toLowerCase() !== preReal.replace(/^\\\\\?\\/, '').toLowerCase()
      ) {
        throw new PathSandboxError(`Refusing read: "${rawUrl}" changed during open.`)
      }
    }
    if (stats.size > BigInt(MAX_DOCX_IMAGE_BYTES)) {
      throw new OfficeInputError(
        `Image "${rawUrl}" is ${(Number(stats.size) / (1024 * 1024)).toFixed(2)} MB, which exceeds the ${MAX_DOCX_IMAGE_BYTES / (1024 * 1024)} MB per-image limit.`
      )
    }
    return await readLocalFileBounded(handle, MAX_DOCX_IMAGE_BYTES, Number(stats.size))
  } catch (error) {
    if (error instanceof FileTooLargeError) {
      throw new OfficeInputError(
        `Image "${rawUrl}" exceeds the ${MAX_DOCX_IMAGE_BYTES / (1024 * 1024)} MB per-image limit.`
      )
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

/** Resolves and validates every Markdown image path through `resolveSandboxedReadPath` before creating the .docx. */
export async function loadDocxMarkdownImages(
  rawUrls: readonly string[],
  ctx: DirectToolRunContext
): Promise<Map<string, DocxImageAsset>> {
  const byUrl = new Map<string, DocxImageAsset>()
  if (rawUrls.length === 0) {
    return byUrl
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
  const byCanonical = new Map<string, DocxImageAsset>()
  let totalBytes = 0

  for (const rawUrl of rawUrls) {
    if (byUrl.has(rawUrl)) {
      continue
    }
    assertSupportedDocxImageUrl(rawUrl)
    const candidate = rawUrl.trim()
    let resolved: Awaited<ReturnType<typeof resolveSandboxedReadPath>>
    try {
      resolved = await resolveSandboxedReadPath(root, candidate, readOptions)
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
            resolved = await resolveSandboxedReadPath(root, decoded, readOptions)
          } catch (retryError) {
            throw formatImageResolveError(rawUrl, retryError)
          }
        } else {
          throw formatImageResolveError(rawUrl, error)
        }
      } else {
        throw formatImageResolveError(rawUrl, error)
      }
    }
    const existing = byCanonical.get(resolved.targetPath)
    if (existing) {
      byUrl.set(rawUrl, existing)
      continue
    }
    let bytes: Buffer
    try {
      bytes = await readRegularImageBytes(resolved.targetPath, rawUrl)
    } catch (error) {
      throw formatImageResolveError(rawUrl, error)
    }
    totalBytes += bytes.byteLength
    if (totalBytes > MAX_DOCX_TOTAL_IMAGE_BYTES) {
      throw new OfficeInputError(
        `Images in this document total ${(totalBytes / (1024 * 1024)).toFixed(2)} MB, which exceeds the ${MAX_DOCX_TOTAL_IMAGE_BYTES / (1024 * 1024)} MB total image limit. Use fewer or smaller images.`
      )
    }
    const asset = parseDocxImageAsset(bytes, basename(resolved.displayPath) || rawUrl)
    byCanonical.set(resolved.targetPath, asset)
    byUrl.set(rawUrl, asset)
  }
  return byUrl
}
