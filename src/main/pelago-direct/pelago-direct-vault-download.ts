// Controlled binary response validation, anti-exfil scanning & deliverable persistence for Vault Proxy (R2-1).
import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { basename, extname, join, relative } from 'node:path'
import {
  detectLegacyOfficeFormat,
  formatLegacyOfficeConversionHint
} from '../../shared/ztc-bots/pelago-legacy-office'
import { checkNewOnlySharedDeliverableCollision, writeFileDurableOrExclusive } from './pelago-direct-shared-file-guard'
import { assertLocalWriteTargetIsRegularFile } from '../filesystem/local-file-io/local-regular-file-read'
import {
  IM_MIME_BY_EXT,
  IM_OOXML_EXTS,
  IM_TEXT_DOCUMENT_EXTS,
  hasExcessiveNullBytes,
  isPdfHeader,
  isValidOoxmlZip,
  sanitizeSafeFileName
} from '../im-bridge/im-bridge-attachments'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { buildDirectTmpWritePath, verifyDirectTargetBeforeMutate } from './pelago-direct-file-io'
import { detectImageMagicMime } from './pelago-direct-image-decode'
import { ensureSandboxedParentDir, resolveSandboxedWritePath } from './pelago-direct-path-sandbox'
import type { DirectToolRunContext } from './pelago-direct-tool-runner'
import { scrubVaultProxyText } from './pelago-direct-vault-scrubber'
import {
  detectSafeAudioVideoMagicExt,
  hasExecutableMagicHeader,
  isBlockedVaultFileExtOrName,
  scanDownloadedVaultBinary,
  VAULT_SAFE_AUDIO_VIDEO_MIME_BY_EXT
} from './pelago-direct-vault-file-guards'

const MIME_TO_EXT: Readonly<Record<string, string>> = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'text/csv': '.csv',
  'text/tab-separated-values': '.tsv',
  'text/markdown': '.md',
  'text/plain': '.txt',
  'application/json': '.json',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/ogg': '.ogg',
  'video/mp4': '.mp4',
  'video/webm': '.webm'
}

function parseFilenameFromContentDisposition(header: string): string | null {
  if (!header) {
    return null
  }
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;\r\n]+)/i.exec(header)
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''))
    } catch {
      return star[1].trim()
    }
  }
  const quoted = /filename\s*=\s*"([^"\r\n]+)"/i.exec(header)
  if (quoted?.[1]) {
    return quoted[1].trim()
  }
  const bare = /filename\s*=\s*([^;\r\n]+)/i.exec(header)
  return bare?.[1]?.trim() || null
}

function resolveValidatedDownloadFile(input: {
  bytes: Uint8Array
  contentType: string
  contentDisposition: string
  finalUrl: string
  requestedPath?: string
  injectedSecrets: readonly string[]
  basicLogin: string | null
  baseSecrets: readonly string[]
}): { fileName: string; mediaType: string; finalBytes: Uint8Array } {
  if (input.bytes.byteLength === 0) {
    throw new Error('Upstream returned an empty binary file.')
  }
  if (hasExecutableMagicHeader(input.bytes)) {
    throw new Error('Refusing to save downloaded executable or script binary for security.')
  }
  const allDownloadSecrets = [...input.injectedSecrets, ...input.baseSecrets]
  const scanName = input.requestedPath ? basename(input.requestedPath.replace(/\\/g, '/')) : 'vault-download'
  const binaryScan = scanDownloadedVaultBinary({
    bytes: input.bytes,
    fileName: scanName,
    secrets: allDownloadSecrets,
    basicLogin: input.basicLogin
  })
  if (!binaryScan.safe) {
    throw new Error(
      binaryScan.category === 'vault_secret'
        ? 'Refusing to save downloaded binary because it echoes protected credential material.'
        : binaryScan.reason
    )
  }
  const mime = input.contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  const rawDispName = parseFilenameFromContentDisposition(input.contentDisposition)
  const dispName = rawDispName
    ? scrubVaultProxyText(rawDispName, input.injectedSecrets, input.basicLogin, input.baseSecrets)
    : null
  let urlBase = ''
  try {
    urlBase = scrubVaultProxyText(
      basename(decodeURIComponent(new URL(input.finalUrl).pathname)),
      input.injectedSecrets,
      input.basicLogin,
      input.baseSecrets
    )
  } catch {
    urlBase = ''
  }
  const rawCandidate =
    (input.requestedPath ? basename(input.requestedPath.replace(/\\/g, '/')) : '') ||
    dispName ||
    urlBase ||
    'vault-download'
  const rawExt = extname(rawCandidate).toLowerCase()
  if (isBlockedVaultFileExtOrName(rawCandidate)) {
    throw new Error(
      `Refusing to save downloaded file "${rawCandidate}": extension or filename is blocked for security.`
    )
  }
  const legacy = detectLegacyOfficeFormat({ ext: rawExt, mime, bytes: input.bytes })
  if (legacy) {
    throw new Error(formatLegacyOfficeConversionHint(rawCandidate, legacy, 'bilingual'))
  }
  const magicImg = detectImageMagicMime(input.bytes)
  if (magicImg) {
    const ext = MIME_TO_EXT[magicImg] ?? '.png'
    const extMatchesMagic =
      rawExt === ext ||
      (magicImg === 'image/jpeg' && (rawExt === '.jpg' || rawExt === '.jpeg'))
    const base = extMatchesMagic
      ? rawCandidate
      : `${rawCandidate.replace(/\.[^.]+$/, '')}${ext}`
    return { fileName: sanitizeSafeFileName(base, ext), mediaType: magicImg, finalBytes: input.bytes }
  }
  if (isPdfHeader(input.bytes)) {
    const base = rawExt === '.pdf' ? rawCandidate : `${rawCandidate.replace(/\.[^.]+$/, '')}.pdf`
    return { fileName: sanitizeSafeFileName(base, '.pdf'), mediaType: 'application/pdf', finalBytes: input.bytes }
  }
  const inferredOoxmlExt = MIME_TO_EXT[mime]
  if (
    (IM_OOXML_EXTS.has(rawExt) || (inferredOoxmlExt && IM_OOXML_EXTS.has(inferredOoxmlExt))) &&
    isValidOoxmlZip(input.bytes)
  ) {
    const ext = IM_OOXML_EXTS.has(rawExt) ? rawExt : inferredOoxmlExt!
    const base = rawExt === ext ? rawCandidate : `${rawCandidate.replace(/\.[^.]+$/, '')}${ext}`
    return { fileName: sanitizeSafeFileName(base, ext), mediaType: IM_MIME_BY_EXT[ext] ?? mime, finalBytes: input.bytes }
  }
  const isZipMagic =
    input.bytes.byteLength >= 4 &&
    input.bytes[0] === 0x50 &&
    input.bytes[1] === 0x4b &&
    (input.bytes[2] === 0x03 || input.bytes[2] === 0x05)
  if (isZipMagic && (rawExt === '.zip' || mime === 'application/zip' || mime === 'application/x-zip-compressed')) {
    const base = rawExt === '.zip' ? rawCandidate : `${rawCandidate.replace(/\.[^.]+$/, '')}.zip`
    return { fileName: sanitizeSafeFileName(base, '.zip'), mediaType: 'application/zip', finalBytes: input.bytes }
  }
  const audioVideoMagicExt = detectSafeAudioVideoMagicExt(input.bytes)
  if (audioVideoMagicExt && (mime.startsWith('audio/') || mime.startsWith('video/') || VAULT_SAFE_AUDIO_VIDEO_MIME_BY_EXT[rawExt])) {
    const ext = audioVideoMagicExt
    const base = rawExt === ext ? rawCandidate : `${rawCandidate.replace(/\.[^.]+$/, '')}${ext}`
    return {
      fileName: sanitizeSafeFileName(base, ext),
      mediaType: VAULT_SAFE_AUDIO_VIDEO_MIME_BY_EXT[ext] ?? mime,
      finalBytes: input.bytes
    }
  }
  const textExt = IM_TEXT_DOCUMENT_EXTS.has(rawExt) ? rawExt : MIME_TO_EXT[mime]
  if (textExt && IM_TEXT_DOCUMENT_EXTS.has(textExt) && !hasExcessiveNullBytes(input.bytes)) {
    const scrubbed = scrubVaultProxyText(
      Buffer.from(input.bytes).toString('utf8'),
      input.injectedSecrets,
      input.basicLogin,
      input.baseSecrets
    )
    const buf = Buffer.from(scrubbed, 'utf8')
    const base = rawExt === textExt ? rawCandidate : `${rawCandidate.replace(/\.[^.]+$/, '')}${textExt}`
    return {
      fileName: sanitizeSafeFileName(base, textExt),
      mediaType: IM_MIME_BY_EXT[textExt] ?? 'text/plain; charset=utf-8',
      finalBytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    }
  }
  throw new Error(
    `Unsupported or unverified binary download type "${mime || rawExt || 'unknown'}". Allowed: PDF, PNG/JPG/GIF/WebP, DOCX/XLSX/PPTX, ZIP, CSV/TSV/JSON/MD/TXT, MP3/WAV/MP4.`
  )
}

type VaultDownloadTarget = Awaited<ReturnType<typeof resolveSandboxedWritePath>>

/** Where a file from outside may be put, and which names it may not have. */
export async function resolveVaultDownloadTarget(
  path: string,
  ctx: DirectToolRunContext,
  options: { mustBeNew: boolean }
): Promise<VaultDownloadTarget> {
  const { writableAllowedDirs } = ctx
  const resolved = await resolveSandboxedWritePath(ctx.launchDirectory, path, writableAllowedDirs?.length ? { writableAllowedDirs } : undefined)
  if (isBlockedVaultFileExtOrName(basename(resolved.targetPath), relative(resolved.realRoot, resolved.targetPath))) {
    throw new Error(`Refusing to save download to protected path "${resolved.displayPath}".`)
  }
  const exists = options.mustBeNew && (await lstat(windowsFsPath(resolved.targetPath)).then(() => true, () => false))
  if (exists) {
    throw new Error((await checkNewOnlySharedDeliverableCollision(resolved.targetPath, 'vault_http_request', ctx)) ?? `Refusing to overwrite existing file "${resolved.displayPath}"; choose a new file name.`)
  }
  return resolved
}

export async function writeVaultDownload(resolved: VaultDownloadTarget, bytes: Uint8Array, exclusive = false): Promise<void> {
  const fsTarget = windowsFsPath(resolved.targetPath)
  await ensureSandboxedParentDir(resolved.realRoot, fsTarget)
  await assertLocalWriteTargetIsRegularFile(fsTarget)
  await verifyDirectTargetBeforeMutate(resolved.realRoot, fsTarget)
  await writeFileDurableOrExclusive(buildDirectTmpWritePath(fsTarget), fsTarget, bytes, exclusive)
}

/** Validates, secret-checks, and durably saves a binary Vault Proxy response into deliverables/workspace. */
export async function saveVaultBinaryResponseToDeliverable(input: {
  bytes: Uint8Array
  contentType: string
  contentDisposition: string
  finalUrl: string
  saveResponseTo?: string
  ctx: DirectToolRunContext
  injectedSecrets: readonly string[]
  basicLogin: string | null
  baseSecrets: readonly string[]
}): Promise<{
  savedPath: string
  displayPath: string
  fileName: string
  contentType: string
  byteLength: number
  sha256: string
}> {
  const validated = resolveValidatedDownloadFile({
    bytes: input.bytes,
    contentType: input.contentType,
    contentDisposition: input.contentDisposition,
    finalUrl: input.finalUrl,
    requestedPath: input.saveResponseTo,
    injectedSecrets: input.injectedSecrets,
    basicLogin: input.basicLogin,
    baseSecrets: input.baseSecrets
  })
  const sha256 = createHash('sha256').update(validated.finalBytes).digest('hex')
  let rawTargetPath: string
  const explicitTarget = input.saveResponseTo?.trim() ?? ''
  if (explicitTarget) {
    rawTargetPath = explicitTarget
    if (isBlockedVaultFileExtOrName(rawTargetPath)) {
      throw new Error(`Refusing to save download to blocked filename "${rawTargetPath}".`)
    }
    const reqExt = extname(sanitizeSafeFileName(basename(rawTargetPath.replace(/\\/g, '/')), '.bin')).toLowerCase()
    const valExt = extname(validated.fileName).toLowerCase()
    const extMatches =
      reqExt === valExt ||
      (reqExt === '.jpeg' && valExt === '.jpg') ||
      (reqExt === '.jpg' && valExt === '.jpeg')
    if (!reqExt || !extMatches) {
      throw new Error(
        `save_response_to extension "${reqExt || '(none)'}" does not match verified response format "${valExt}".`
      )
    }
  } else {
    const baseDir = input.ctx.writableAllowedDirs?.[0] ?? input.ctx.launchDirectory
    if (!baseDir) {
      throw new Error(
        'Binary download cannot auto-save without a configured deliverables or workspace folder; pass an explicit "save_response_to" path.'
      )
    }
    const downloadsDir = join(baseDir, 'vault-downloads')
    const candidatePath = join(downloadsDir, validated.fileName)
    const exists = await lstat(windowsFsPath(candidatePath))
      .then(() => true)
      .catch(() => false)
    if (exists) {
      const ext = extname(validated.fileName)
      const stem = validated.fileName.slice(0, validated.fileName.length - ext.length)
      rawTargetPath = join(downloadsDir, `${stem}-${sha256.slice(0, 8)}${ext}`)
    } else {
      rawTargetPath = candidatePath
    }
  }

  const resolved = await resolveVaultDownloadTarget(rawTargetPath, input.ctx, { mustBeNew: Boolean(explicitTarget) })
  await writeVaultDownload(resolved, validated.finalBytes, Boolean(explicitTarget))
  return {
    savedPath: resolved.targetPath,
    displayPath: resolved.displayPath,
    fileName: basename(resolved.targetPath),
    contentType: validated.mediaType,
    byteLength: validated.finalBytes.byteLength,
    sha256
  }
}
