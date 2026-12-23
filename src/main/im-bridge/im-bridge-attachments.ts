// Security-hardened inbound attachment ingestion (IM -> Bot) & shared media validation constants.
import { basename, extname } from 'node:path'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import {
  detectLegacyOfficeFormat,
  formatLegacyOfficeConversionHint
} from '../../shared/ztc-bots/pelago-legacy-office'
import { detectImageMagicMime } from '../pelago-direct/pelago-direct-image-decode'
import { isSensitiveExternalPathSegment } from '../pelago-direct/pelago-direct-readonly-allowlist'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import type { ImInboundAttachment } from './im-bridge-inbound-media'

function formatTextAttachmentRef(storedPath: string): string {
  return /[\s"']/.test(storedPath) ? `@"${storedPath.replace(/"/g, '\\"')}"` : `@${storedPath}`
}

export const IM_MAX_IMAGE_BYTES = 5 * 1024 * 1024
export const IM_MAX_DOCUMENT_BYTES = 10 * 1024 * 1024

export const IM_BLOCKED_EXTENSIONS = new Set([
  '.exe', '.dll', '.bat', '.cmd', '.com', '.msi', '.ps1', '.psm1', '.sh', '.bash', '.zsh',
  '.vbs', '.vbe', '.wsf', '.scr', '.cpl', '.jar', '.app', '.dmg', '.pkg', '.svg', '.html', '.htm',
  '.env', '.pem', '.key', '.p12', '.pfx', '.p8', '.ppk', '.jks', '.keystore', '.kdbx',
  '.sqlite', '.sqlite3', '.db', '.enc'
])

export const IM_BLOCKED_BASENAME_RE =
  /^(?:\.env(?:\..+)?|id_rsa|id_ed25519|id_ecdsa|id_dsa|pelago-.*keys\.enc.*|pelago-web-search-config\.json|pelago-credential-vault.*|bot-tool-credentials.*|pelago-model-providers\.json|orca-runtime\.json)$/i
export const IM_OOXML_EXTS = new Set(['.docx', '.xlsx', '.pptx'])
export const IM_TEXT_DOCUMENT_EXTS = new Set([
  '.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.yaml', '.yml', '.log'
])
const IMAGE_EXT_BY_MIME: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp'
}
export const IM_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp'
}

export type StagedImAttachment = {
  kind: 'image' | 'file'
  fileName: string
  storedPath: string
  mediaType: string
  byteLength: number
}

export type InboundAttachmentDownloader = (input: {
  channel: ImBridgeChannelId
  messageId: string
  attachment: ImInboundAttachment
  maxBytes: number
}) => Promise<{ bytes: Uint8Array; contentType: string | null; resolvedFileName?: string }>

export const isPdfHeader = (b: Uint8Array): boolean =>
  b.byteLength >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d

/** Verifies ZIP Central Directory integrity (Zip-Bomb, traversal, encryption & XXE guarded) and `[Content_Types].xml`. */
export function isValidOoxmlZip(b: Uint8Array): boolean {
  if (b.byteLength < 30 || b[0] !== 0x50 || b[1] !== 0x4b || (b[2] !== 0x03 && b[2] !== 0x05)) {
    return false
  }
  try {
    const reader = openOoxmlZipArchive(b, 'ooxml')
    if (!reader.hasEntry('[Content_Types].xml') || !reader.validateAllEntriesSafe()) {
      return false
    }
    return reader.readXmlEntry('[Content_Types].xml') !== null
  } catch {
    return false
  }
}

/** Scans the full buffer for NUL bytes (rejecting binary payloads and UTF-16 BOM binaries that evade UTF-8 scrubbers). */
export function hasExcessiveNullBytes(bytes: Uint8Array): boolean {
  if (
    bytes.byteLength >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
  ) {
    return true
  }
  for (let i = 0; i < bytes.byteLength; i += 1) {
    if (bytes[i] === 0) {
      return true
    }
  }
  return false
}

export function sanitizeSafeFileName(raw: string, fallbackExt: string): string {
  const base = basename(raw.replace(/\\/g, '/'))
    .replace(/[\p{Cc}\p{Cf}]+/gu, '')
    .replace(/[<>:"/\\|?*[\]()``]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  const cleaned = base.slice(0, 140) || `attachment${fallbackExt}`
  return extname(cleaned) ? cleaned : `${cleaned}${fallbackExt}`
}

/** Validates downloaded attachment bytes by magic header + strict extension allowlist (checking both raw and sanitized names). */
export function classifyAndValidateAttachmentBytes(input: {
  bytes: Uint8Array
  fileName: string
  declaredKind: 'image' | 'file'
  contentType?: string | null
}): { ok: true; kind: 'image' | 'file'; fileName: string; mediaType: string } | { ok: false; reason: string } {
  if (input.bytes.byteLength === 0) {
    return { ok: false, reason: 'Empty attachment.' }
  }
  const rawBase = basename(input.fileName.replace(/\\/g, '/'))
  const sanitizedBase = sanitizeSafeFileName(rawBase, '')
  const rawExt = extname(rawBase).toLowerCase()
  const ext = extname(sanitizedBase).toLowerCase()
  const base = sanitizedBase
  if (
    IM_BLOCKED_EXTENSIONS.has(rawExt) ||
    IM_BLOCKED_EXTENSIONS.has(ext) ||
    IM_BLOCKED_BASENAME_RE.test(rawBase) ||
    IM_BLOCKED_BASENAME_RE.test(base) ||
    isSensitiveExternalPathSegment(rawBase) ||
    isSensitiveExternalPathSegment(base)
  ) {
    return { ok: false, reason: `File type "${ext || rawExt || base}" is blocked for security.` }
  }
  const magicImg = detectImageMagicMime(input.bytes)
  if (magicImg) {
    if (input.bytes.byteLength > IM_MAX_IMAGE_BYTES) {
      return { ok: false, reason: 'Image exceeds 5 MB limit.' }
    }
    const targetExt = IMAGE_EXT_BY_MIME[magicImg] ?? '.png'
    const fixedName =
      ext && IMAGE_EXT_BY_MIME[IM_MIME_BY_EXT[ext] ?? '']
        ? sanitizeSafeFileName(base, targetExt)
        : sanitizeSafeFileName(base.replace(/\.[^.]+$/, '') + targetExt, targetExt)
    return { ok: true, kind: 'image', fileName: fixedName, mediaType: magicImg }
  }
  if (input.declaredKind === 'image') {
    return { ok: false, reason: 'Unsupported image format (only PNG/JPEG/GIF/WebP are supported).' }
  }
  const legacyOffice =
    detectLegacyOfficeFormat({ ext, mime: input.contentType ?? undefined, bytes: input.bytes }) ??
    detectLegacyOfficeFormat({ ext: rawExt })
  if (legacyOffice) {
    return {
      ok: false,
      reason: formatLegacyOfficeConversionHint(base, legacyOffice, 'bilingual')
    }
  }
  if (input.bytes.byteLength > IM_MAX_DOCUMENT_BYTES) {
    return { ok: false, reason: 'Document exceeds 10 MB limit.' }
  }
  if (isPdfHeader(input.bytes) || ext === '.pdf') {
    if (!isPdfHeader(input.bytes)) {
      return { ok: false, reason: 'File has .pdf extension but invalid PDF header.' }
    }
    const safePdfName =
      ext === '.pdf'
        ? sanitizeSafeFileName(base, '.pdf')
        : sanitizeSafeFileName(`${base.replace(/\.[^.]+$/, '')}.pdf`, '.pdf')
    return { ok: true, kind: 'file', fileName: safePdfName, mediaType: 'application/pdf' }
  }
  if (IM_OOXML_EXTS.has(ext)) {
    if (!isValidOoxmlZip(input.bytes)) {
      return { ok: false, reason: `File "${base}" is not a valid Office Open XML document.` }
    }
    return { ok: true, kind: 'file', fileName: sanitizeSafeFileName(base, ext), mediaType: IM_MIME_BY_EXT[ext] ?? 'application/octet-stream' }
  }
  if (IM_TEXT_DOCUMENT_EXTS.has(ext)) {
    if (hasExcessiveNullBytes(input.bytes)) {
      return { ok: false, reason: `Binary file "${base}" is not supported as a text document.` }
    }
    return { ok: true, kind: 'file', fileName: sanitizeSafeFileName(base, ext), mediaType: IM_MIME_BY_EXT[ext] ?? 'text/plain; charset=utf-8' }
  }
  return {
    ok: false,
    reason: `Unsupported file type "${ext || 'unknown'}". Supported: PNG/JPG/GIF/WebP, PDF, DOCX, XLSX, PPTX, CSV, TSV, MD, TXT, JSON, YAML.`
  }
}

/** Downloads, validates, and stages inbound IM attachments into the host `AgentSessionAttachmentStore`. */
export async function ingestImInboundAttachments(input: {
  channel: ImBridgeChannelId
  messageId: string
  attachments: readonly ImInboundAttachment[]
  download: InboundAttachmentDownloader
  storeFile: (name: string, bytes: Uint8Array) => Promise<string>
}): Promise<{ staged: StagedImAttachment[]; warnings: string[] }> {
  const staged: StagedImAttachment[] = []
  const warnings: string[] = []
  for (const att of input.attachments) {
    if (att.kind === 'audio') {
      continue
    }
    const legacyPreCheck = detectLegacyOfficeFormat({
      ext: extname(att.fileName || ''),
      mime: att.mimeType ?? undefined
    })
    if (legacyPreCheck) {
      warnings.push(
        `${att.fileName || 'document'}: ${formatLegacyOfficeConversionHint(att.fileName || 'document', legacyPreCheck, 'bilingual')}`
      )
      continue
    }
    const maxBytes = att.kind === 'image' ? IM_MAX_IMAGE_BYTES : IM_MAX_DOCUMENT_BYTES
    if (typeof att.fileSize === 'number' && att.fileSize > maxBytes) {
      warnings.push(`${att.fileName}: exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`)
      continue
    }
    try {
      const downloaded = await input.download({
        channel: input.channel,
        messageId: input.messageId,
        attachment: att,
        maxBytes
      })
      const candidateName = downloaded.resolvedFileName || att.fileName
      const validated = classifyAndValidateAttachmentBytes({
        bytes: downloaded.bytes,
        fileName: candidateName,
        declaredKind: att.kind,
        contentType: downloaded.contentType
      })
      if (!validated.ok) {
        warnings.push(`${candidateName}: ${validated.reason}`)
        continue
      }
      const storedPath = await input.storeFile(validated.fileName, downloaded.bytes)
      staged.push({
        kind: validated.kind,
        fileName: validated.fileName,
        storedPath,
        mediaType: validated.mediaType,
        byteLength: downloaded.bytes.byteLength
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      warnings.push(`${att.fileName}: ${msg}`)
    }
  }
  return { staged, warnings }
}

/** Builds clean native journal blocks (`image-ref` + `@path` doc refs; zero raw tool instructions in user bubble). */
export function buildImTurnMessageBlocks(
  promptText: string,
  staged: readonly StagedImAttachment[],
  locale: ImBridgeLocale = 'en'
): NativeChatBlock[] {
  const blocks: NativeChatBlock[] = []
  const docRefs: string[] = []
  for (const item of staged) {
    if (item.kind === 'image') {
      blocks.push({ type: 'image-ref', path: item.storedPath, alt: item.fileName })
    } else {
      docRefs.push(formatTextAttachmentRef(item.storedPath))
    }
  }
  const hasDoc = staged.some((s) => s.kind === 'file')
  const basePrompt = promptText.trim() || imCopy(locale).attachmentDefaultPrompt(hasDoc)
  const text = docRefs.length > 0 ? `${basePrompt}\n\n${docRefs.join('\n')}` : basePrompt
  blocks.unshift({ type: 'text', text })
  return blocks
}
