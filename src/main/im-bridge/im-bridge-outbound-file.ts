// Fortress-hardened sandboxed & secret-scrubbed outbound file preparation for Bot -> IM delivery.
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { basename, extname, relative } from 'node:path'
import { detectImageMagicMime } from '../pelago-direct/pelago-direct-image-decode'
import { resolveSandboxedReadPath } from '../pelago-direct/pelago-direct-path-sandbox'
import {
  hasSensitiveExternalRelativePath,
  isSensitiveExternalPathSegment
} from '../pelago-direct/pelago-direct-readonly-allowlist'
import { scrubVaultProxyText } from '../pelago-direct/pelago-direct-vault-scrubber'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  IM_BLOCKED_BASENAME_RE,
  IM_BLOCKED_EXTENSIONS,
  IM_MAX_DOCUMENT_BYTES,
  IM_MAX_IMAGE_BYTES,
  IM_MIME_BY_EXT,
  IM_OOXML_EXTS,
  IM_TEXT_DOCUMENT_EXTS,
  hasExcessiveNullBytes,
  isPdfHeader
} from './im-bridge-attachments'
import {
  buildVaultScanMatcher,
  scanImageOrBinaryForSecrets,
  scanOoxmlArchiveForSecrets,
  scanPdfDocumentForSecrets,
  secretHitResult,
  type OutboundSecretBlockCategory
} from './im-bridge-outbound-secret-scan'

export const IM_MAX_OUTBOUND_FILES_PER_TURN = 5

function buildNoFollowReadFlags(): number {
  let flags = fsConstants.O_RDONLY
  if (typeof fsConstants.O_NONBLOCK === 'number') {
    flags |= fsConstants.O_NONBLOCK
  }
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  return flags
}

function normalizeWinPath(p: string): string {
  return p.replace(/^\\\\\?\\/, '').toLowerCase()
}

async function readRegularFileNoFollowPinned(targetPath: string, maxBytes: number): Promise<Uint8Array> {
  const fsTarget = windowsFsPath(targetPath)
  const isWin = process.platform === 'win32'
  let preLstat: Awaited<ReturnType<typeof lstat>> | null = null
  let preReal: string | null = null
  if (isWin) {
    preLstat = await lstat(fsTarget, { bigint: true })
    if (preLstat.isSymbolicLink()) {
      throw new Error('Refusing to send symbolic link.')
    }
    if (!preLstat.isFile()) {
      throw new Error('Target path is not a regular file.')
    }
    preReal = await realpath(fsTarget)
  }
  const fh = await open(fsTarget, buildNoFollowReadFlags())
  try {
    const st = await fh.stat({ bigint: true })
    if (!st.isFile()) {
      throw new Error('Target path is not a regular file.')
    }
    if (isWin && preLstat && preReal !== null) {
      if (st.dev !== preLstat.dev || st.ino !== preLstat.ino) {
        throw new Error('File changed during open; refusing send.')
      }
      const postReal = await realpath(fsTarget)
      if (normalizeWinPath(postReal) !== normalizeWinPath(preReal)) {
        throw new Error('File path changed during open; refusing send.')
      }
    }
    const size = Number(st.size)
    if (size === 0) {
      throw new Error('File is empty.')
    }
    if (size > maxBytes) {
      const mb = Math.round(maxBytes / (1024 * 1024))
      throw new Error(
        `File is ${(size / (1024 * 1024)).toFixed(1)} MB, which exceeds the ${mb} MB IM chat upload limit. Open the saved file directly in Pelago instead of sending it over IM.`
      )
    }
    const buf = Buffer.allocUnsafe(size)
    let offset = 0
    while (offset < size) {
      const { bytesRead } = await fh.read(buf, offset, size - offset, offset)
      if (bytesRead <= 0) {
        break
      }
      offset += bytesRead
    }
    return new Uint8Array(buf.buffer, buf.byteOffset, offset)
  } finally {
    await fh.close()
  }
}

/** Validates, sandbox-checks (UNC/ADS/symlink/TOCTOU/FIFO-safe), decompresses & scrubs a local file for IM delivery. */
export async function prepareImOutboundFile(input: {
  rawPath: string
  cwd: string
  allowedRoots: readonly string[]
  readonlyAllowedFiles?: readonly string[]
  secrets: readonly string[]
}): Promise<
  | {
      ok: true
      kind: 'image' | 'file'
      fileName: string
      mediaType: string
      bytes: Uint8Array
      realPath: string
    }
  | { ok: false; error: string; blockedCategory?: OutboundSecretBlockCategory }
> {
  const trimmed = input.rawPath.trim()
  if (!trimmed) {
    return { ok: false, error: 'File path is required.' }
  }
  let resolved: { realRoot: string; targetPath: string; displayPath: string }
  try {
    resolved = await resolveSandboxedReadPath(input.cwd, trimmed, {
      readonlyAllowedDirs: input.allowedRoots,
      readonlyAllowedFiles: input.readonlyAllowedFiles,
      // Only the owner-acting `im_send_file` tool gets here; contents still pass the outbound secret scan.
      actsForOwner: true
    })
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      blockedCategory: 'policy_blocked'
    }
  }
  const targetReal = resolved.targetPath
  const name = basename(targetReal)
  const ext = extname(name).toLowerCase()
  const relToRoot = relative(resolved.realRoot, targetReal)
  if (
    IM_BLOCKED_EXTENSIONS.has(ext) ||
    IM_BLOCKED_BASENAME_RE.test(name) ||
    isSensitiveExternalPathSegment(name) ||
    hasSensitiveExternalRelativePath(relToRoot)
  ) {
    return {
      ok: false,
      error: `Sending file "${name}" is blocked by security policy.`,
      blockedCategory: 'policy_blocked'
    }
  }
  let rawBytes: Uint8Array
  try {
    rawBytes = await readRegularFileNoFollowPinned(targetReal, IM_MAX_DOCUMENT_BYTES)
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      blockedCategory: 'policy_blocked'
    }
  }
  const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
  if (ext === '.pdf') {
    if (!isPdfHeader(rawBytes)) {
      return {
        ok: false,
        error: `File "${name}" has .pdf extension but invalid PDF header.`,
        blockedCategory: 'policy_blocked'
      }
    }
    const pdfScan = scanPdfDocumentForSecrets(rawBytes, name, input.secrets)
    if (!pdfScan.safe) {
      return { ok: false, error: pdfScan.reason, blockedCategory: pdfScan.category }
    }
    return { ok: true, kind: 'file', fileName: name, mediaType: 'application/pdf', bytes: rawBytes, realPath: targetReal }
  }
  if (IM_OOXML_EXTS.has(ext)) {
    const ooxmlScan = scanOoxmlArchiveForSecrets(rawBytes, name, input.secrets)
    if (!ooxmlScan.safe) {
      return { ok: false, error: ooxmlScan.reason, blockedCategory: ooxmlScan.category }
    }
    return {
      ok: true,
      kind: 'file',
      fileName: name,
      mediaType: IM_MIME_BY_EXT[ext] ?? 'application/octet-stream',
      bytes: rawBytes,
      realPath: targetReal
    }
  }
  const magicImg = detectImageMagicMime(rawBytes)
  if (magicImg && IMAGE_EXTS.has(ext)) {
    if (rawBytes.byteLength > IM_MAX_IMAGE_BYTES) {
      return { ok: false, error: `Image "${name}" exceeds 5 MB IM image limit.` }
    }
    const imgScan = scanImageOrBinaryForSecrets(rawBytes, name, input.secrets)
    if (!imgScan.safe) {
      return { ok: false, error: imgScan.reason, blockedCategory: imgScan.category }
    }
    return { ok: true, kind: 'image', fileName: name, mediaType: magicImg, bytes: rawBytes, realPath: targetReal }
  }
  if (IM_TEXT_DOCUMENT_EXTS.has(ext)) {
    if (hasExcessiveNullBytes(rawBytes)) {
      return {
        ok: false,
        error: `Refusing to send "${name}": binary or UTF-16 payload is not allowed as UTF-8 text.`,
        blockedCategory: 'policy_blocked'
      }
    }
    const rawBuf = Buffer.from(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength)
    const text = rawBuf.toString('utf8')
    const matcher = buildVaultScanMatcher(input.secrets)
    if (matcher.matchBuffer(rawBuf)) {
      const hit = secretHitResult(name, 'vault_secret')
      return { ok: false, error: hit.safe ? 'Blocked.' : hit.reason, blockedCategory: 'vault_secret' }
    }
    const textHit = matcher.matchText(text)
    if (textHit) {
      const hit = secretHitResult(name, textHit)
      return { ok: false, error: hit.safe ? 'Blocked.' : hit.reason, blockedCategory: textHit }
    }
    // Never silently rewrite/corrupt valid JSON/YAML; safe files pass through untouched after full scan.
    const safeCheck = scrubVaultProxyText(text, input.secrets)
    if (safeCheck !== text) {
      const hit = secretHitResult(name, 'vault_secret')
      return { ok: false, error: hit.safe ? 'Blocked.' : hit.reason, blockedCategory: 'vault_secret' }
    }
    return {
      ok: true,
      kind: 'file',
      fileName: name,
      mediaType: IM_MIME_BY_EXT[ext] ?? 'text/plain; charset=utf-8',
      bytes: rawBytes,
      realPath: targetReal
    }
  }
  return {
    ok: false,
    error: `File type "${ext || name}" is not allowed for IM file delivery. Supported: PNG/JPG/GIF/WebP, PDF, DOCX, XLSX, PPTX, MD, TXT, CSV, TSV, JSON, YAML, LOG.`
  }
}
