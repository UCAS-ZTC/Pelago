// Sandboxed multipart file upload builder & secret/magic guard for Controlled Vault Proxy (R2-1).
import { createHash, randomBytes } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename, extname, relative } from 'node:path'
import { readLocalFileBounded } from '../filesystem/local-file-io/local-regular-file-read'
import {
  IM_MIME_BY_EXT,
  IM_OOXML_EXTS,
  IM_TEXT_DOCUMENT_EXTS,
  isPdfHeader,
  sanitizeSafeFileName
} from '../im-bridge/im-bridge-attachments'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { detectImageMagicMime } from './pelago-direct-image-decode'
import { resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import type { DirectToolRunContext } from './pelago-direct-tool-runner'
import {
  binaryContainsProtectedSecret,
  decodeTextBufferForSecretScan,
  hasExecutableMagicHeader,
  isBlockedVaultFileExtOrName,
  piecesToScan,
  VAULT_SAFE_MEDIA_MIME_BY_EXT,
  VAULT_SAFE_UPLOAD_MIME_ALLOWLIST
} from './pelago-direct-vault-file-guards'
import { containsOutboundSecret } from './pelago-direct-web-url-guard'

export {
  binaryContainsProtectedSecret,
  hasExecutableMagicHeader,
  isBlockedVaultFileExtOrName,
  VAULT_SAFE_MEDIA_MIME_BY_EXT
} from './pelago-direct-vault-file-guards'

export const VAULT_PROXY_MAX_UPLOAD_FILES = 4
export const VAULT_PROXY_MAX_UPLOAD_FILE_BYTES = 10 * 1024 * 1024
export const VAULT_PROXY_MAX_UPLOAD_TOTAL_BYTES = 20 * 1024 * 1024
export const VAULT_PROXY_MAX_MULTIPART_FIELDS = 24
export const VAULT_PROXY_MAX_MULTIPART_FIELD_BYTES = 64 * 1024

const SAFE_UPLOAD_EXTRA_EXTS = new Set(Object.keys(VAULT_SAFE_MEDIA_MIME_BY_EXT))
const SAFE_FIELD_NAME_RE = /^[A-Za-z0-9._[\]-]{1,64}$/

function isAllowedUploadExt(ext: string): boolean {
  return (
    IM_OOXML_EXTS.has(ext) || IM_TEXT_DOCUMENT_EXTS.has(ext) || SAFE_UPLOAD_EXTRA_EXTS.has(ext) ||
    ext === '.pdf' || ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.gif' || ext === '.webp'
  )
}

export type VaultUploadFileArg = { field_name: string; path: string; filename?: string; content_type?: string }
export type PreparedVaultUploadFileMeta = {
  fieldName: string; displayPath: string; fileName: string; mediaType: string; byteLength: number; sha256: string
}
export type PreparedVaultMultipartPayload = {
  contentType: string
  bodyBytes: Uint8Array
  uploadedFiles: PreparedVaultUploadFileMeta[]
  textFieldNames: string[]
  filesDigest: string
}

function buildNoFollowFlags(): number {
  let flags = fsConstants.O_RDONLY
  if (typeof fsConstants.O_NONBLOCK === 'number') { flags |= fsConstants.O_NONBLOCK }
  if (typeof fsConstants.O_NOFOLLOW === 'number') { flags |= fsConstants.O_NOFOLLOW }
  return flags
}

async function readRegularFileBytesPinned(targetPath: string, maxBytes: number): Promise<Uint8Array> {
  const fsTarget = windowsFsPath(targetPath)
  const isWin = process.platform === 'win32'
  let preLstat: Awaited<ReturnType<typeof lstat>> | null = null
  let preReal: string | null = null
  if (isWin) {
    preLstat = await lstat(fsTarget, { bigint: true })
    if (preLstat.isSymbolicLink() || !preLstat.isFile()) {
      throw new Error('Refusing to upload symlink or non-regular file.')
    }
    preReal = await realpath(fsTarget)
  }
  const fh = await open(fsTarget, buildNoFollowFlags())
  try {
    const st = await fh.stat({ bigint: true })
    if (!st.isFile()) {
      throw new Error('Upload target is not a regular file.')
    }
    if (isWin && preLstat && preReal !== null) {
      if (st.dev !== preLstat.dev || st.ino !== preLstat.ino) {
        throw new Error('Upload file changed during open.')
      }
      const postReal = await realpath(fsTarget)
      if (postReal.replace(/^\\\\\?\\/, '').toLowerCase() !== preReal.replace(/^\\\\\?\\/, '').toLowerCase()) {
        throw new Error('Upload file path changed during open.')
      }
    }
    const size = Number(st.size)
    if (size > maxBytes) {
      throw new Error(`Upload file exceeds ${Math.round(maxBytes / (1024 * 1024))} MB per-file limit.`)
    }
    const raw = await readLocalFileBounded(fh, maxBytes, size)
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
  } finally {
    await fh.close()
  }
}

export function parseVaultMultipartArgs(args: Record<string, unknown>): {
  hasMultipart: boolean
  fields: Record<string, string>
  files: VaultUploadFileArg[]
} {
  const fields: Record<string, string> = {}
  const rawFields = args.multipart_fields
  if (rawFields !== undefined) {
    if (!rawFields || typeof rawFields !== 'object' || Array.isArray(rawFields)) {
      throw new Error('"multipart_fields" must be an object mapping field names to string values.')
    }
    const entries = Object.entries(rawFields as Record<string, unknown>)
    if (entries.length > VAULT_PROXY_MAX_MULTIPART_FIELDS) {
      throw new Error(`At most ${VAULT_PROXY_MAX_MULTIPART_FIELDS} multipart_fields are allowed.`)
    }
    for (const [k, v] of entries) {
      if (!SAFE_FIELD_NAME_RE.test(k)) {
        throw new Error(`Invalid multipart field name "${k.slice(0, 40)}".`)
      }
      if (typeof v !== 'string') {
        throw new Error(`Multipart field "${k}" value must be a string.`)
      }
      if (Buffer.byteLength(v, 'utf8') > VAULT_PROXY_MAX_MULTIPART_FIELD_BYTES) {
        throw new Error(`Multipart field "${k}" exceeds ${VAULT_PROXY_MAX_MULTIPART_FIELD_BYTES} bytes.`)
      }
      fields[k] = v
    }
  }
  const files: VaultUploadFileArg[] = []
  const rawFiles = args.upload_files
  if (rawFiles !== undefined) {
    if (!Array.isArray(rawFiles)) {
      throw new Error('"upload_files" must be an array of { field_name, path, filename?, content_type? }.')
    }
    if (rawFiles.length > VAULT_PROXY_MAX_UPLOAD_FILES) {
      throw new Error(`At most ${VAULT_PROXY_MAX_UPLOAD_FILES} files can be uploaded per request.`)
    }
    for (const item of rawFiles) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error('Each item in "upload_files" must be an object.')
      }
      const rec = item as Record<string, unknown>
      const fieldName = typeof rec.field_name === 'string' ? rec.field_name.trim() : ''
      const filePath = typeof rec.path === 'string' ? rec.path.trim() : ''
      if (!fieldName || !SAFE_FIELD_NAME_RE.test(fieldName) || !filePath) {
        throw new Error('Each upload_files entry requires valid "field_name" and "path".')
      }
      const filename = typeof rec.filename === 'string' && rec.filename.trim() ? rec.filename.trim() : undefined
      if (filename) {
        if (isBlockedVaultFileExtOrName(filename)) {
          throw new Error(`Upload filename "${filename.slice(0, 60)}" is blocked by security policy.`)
        }
        const nameExt = extname(sanitizeSafeFileName(filename, '.bin')).toLowerCase()
        if (nameExt && !isAllowedUploadExt(nameExt)) {
          throw new Error(`Upload filename extension "${nameExt}" is not allowed for vault proxy upload.`)
        }
      }
      const contentType =
        typeof rec.content_type === 'string' && rec.content_type.trim()
          ? rec.content_type.trim().split(';', 1)[0]!.trim().toLowerCase()
          : undefined
      if (contentType && !VAULT_SAFE_UPLOAD_MIME_ALLOWLIST.has(contentType)) {
        throw new Error(`Upload content_type "${contentType.slice(0, 60)}" is not in the safe upload allowlist.`)
      }
      files.push({ field_name: fieldName, path: filePath, filename, content_type: contentType })
    }
  }
  return { hasMultipart: Object.keys(fields).length > 0 || files.length > 0, fields, files }
}

function encodeDispositionFilename(safeName: string): string {
  const asciiFallback = safeName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'file'
  const rfc5987 = encodeURIComponent(safeName).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `filename="${asciiFallback}"; filename*=UTF-8''${rfc5987}`
}

type VaultUploadFile = Awaited<ReturnType<typeof resolveSandboxedReadPath>>

/** Where a file that leaves this computer may lie, and which names never leave it. */
export async function resolveVaultUploadFile(
  path: string,
  ctx: DirectToolRunContext,
  allow: { code?: boolean } = {}
): Promise<VaultUploadFile> {
  const resolved = await resolveSandboxedReadPath(ctx.launchDirectory, path, {
    readonlyAllowedDirs: ctx.readonlyAllowedDirs,
    readonlyAllowedFiles: ctx.readonlyAllowedFiles,
    writableAllowedDirs: ctx.writableAllowedDirs,
    actsForOwner: ctx.actsForOwner
  })
  if (isBlockedVaultFileExtOrName(basename(resolved.targetPath), relative(resolved.realRoot, resolved.targetPath), allow)) {
    throw new Error(`Uploading file "${resolved.displayPath}" is blocked by security policy.`)
  }
  return resolved
}

/** Its bytes, once they hold no program and no saved secret. */
export async function readVaultUploadFile(
  resolved: VaultUploadFile,
  limits: { maxBytes: number; secrets: readonly string[]; basicLogin?: string | null; code?: boolean }
): Promise<Uint8Array> {
  const bytes = await readRegularFileBytesPinned(resolved.targetPath, limits.maxBytes)
  if (hasExecutableMagicHeader(bytes, limits)) {
    throw new Error(`Refusing to upload executable binary "${resolved.displayPath}".`)
  }
  for await (const piece of piecesToScan(bytes, limits.secrets)) {
    if (binaryContainsProtectedSecret(piece, limits.secrets, limits.basicLogin)) {
      throw new Error(`Refusing to upload "${resolved.displayPath}": file contains protected secret material.`)
    }
    const decodedText = decodeTextBufferForSecretScan(piece)
    if (decodedText !== null && containsOutboundSecret(decodedText, limits.secrets)) {
      throw new Error(`Refusing to upload "${resolved.displayPath}": file text contains secret material.`)
    }
  }
  return bytes
}

/** Validates sandboxed files, scans for secret leaks, and builds a bounded RFC 7578 multipart payload. */
export async function prepareVaultMultipartBody(input: {
  args: Record<string, unknown>
  ctx: DirectToolRunContext
  allSecrets: readonly string[]
  basicLogin?: string | null
}): Promise<PreparedVaultMultipartPayload> {
  const { fields, files } = parseVaultMultipartArgs(input.args)
  for (const [k, v] of Object.entries(fields)) {
    if (containsOutboundSecret(k, input.allSecrets) || containsOutboundSecret(v, input.allSecrets)) {
      throw new Error(`Refusing multipart upload: field "${k}" appears to contain secret material.`)
    }
  }
  for (const item of files) {
    const metaValues = [item.field_name, item.path, item.filename ?? '', item.content_type ?? '']
    if (metaValues.some((val) => val && containsOutboundSecret(val, input.allSecrets))) {
      throw new Error('Refusing multipart upload: upload metadata appears to contain secret material.')
    }
  }
  const boundary = `----PelagoVaultBoundary${randomBytes(12).toString('hex')}`
  const chunks: Buffer[] = []
  let totalBytes = 0
  const uploadedFiles: PreparedVaultUploadFileMeta[] = []

  for (const [name, value] of Object.entries(fields)) {
    const part = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      'utf8'
    )
    totalBytes += part.byteLength
    chunks.push(part)
  }

  for (const item of files) {
    const resolved = await resolveVaultUploadFile(item.path, input.ctx)
    const diskBase = basename(resolved.targetPath)
    const ext = extname(diskBase).toLowerCase()
    if (!isAllowedUploadExt(ext)) {
      throw new Error(`File type "${ext || diskBase}" is not allowed for vault proxy upload.`)
    }
    const bytes = await readVaultUploadFile(resolved, {
      maxBytes: VAULT_PROXY_MAX_UPLOAD_FILE_BYTES, secrets: input.allSecrets, basicLogin: input.basicLogin
    })
    const inferredMime =
      item.content_type ??
      detectImageMagicMime(bytes) ??
      (isPdfHeader(bytes) ? 'application/pdf' : null) ??
      IM_MIME_BY_EXT[ext] ??
      VAULT_SAFE_MEDIA_MIME_BY_EXT[ext] ??
      'application/octet-stream'
    const safeUploadName = sanitizeSafeFileName(item.filename ?? diskBase, ext || '.bin')
    const headerBuf = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${item.field_name}"; ${encodeDispositionFilename(safeUploadName)}\r\nContent-Type: ${inferredMime}\r\n\r\n`,
      'utf8'
    )
    const fileBuf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const crlf = Buffer.from('\r\n', 'utf8')
    totalBytes += headerBuf.byteLength + fileBuf.byteLength + crlf.byteLength
    if (totalBytes > VAULT_PROXY_MAX_UPLOAD_TOTAL_BYTES) {
      throw new Error(
        `Total multipart upload payload exceeds ${Math.round(VAULT_PROXY_MAX_UPLOAD_TOTAL_BYTES / (1024 * 1024))} MB limit.`
      )
    }
    chunks.push(headerBuf, fileBuf, crlf)
    uploadedFiles.push({
      fieldName: item.field_name,
      displayPath: resolved.displayPath,
      fileName: safeUploadName,
      mediaType: inferredMime,
      byteLength: bytes.byteLength,
      sha256: createHash('sha256').update(fileBuf).digest('hex')
    })
  }

  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'))
  const combined = Buffer.concat(chunks)
  const filesDigest = uploadedFiles.length > 0
    ? createHash('sha256').update(JSON.stringify(uploadedFiles.map((f) => [f.fieldName, f.displayPath, f.fileName, f.mediaType, f.sha256]))).digest('hex')
    : ''
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    bodyBytes: new Uint8Array(combined.buffer, combined.byteOffset, combined.byteLength),
    uploadedFiles, textFieldNames: Object.keys(fields), filesDigest
  }
}
