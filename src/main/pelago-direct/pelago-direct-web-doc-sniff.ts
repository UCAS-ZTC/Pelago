// Hosted document MIME/extension detection, magic-byte sniffing, and generic-MIME web response reader.
import {
  readFetchResponseBytesUpToLimit,
  readFetchResponseBytesWithinLimit
} from '../../shared/network/fetch-response-body'
import {
  detectLegacyOfficeFormat,
  formatLegacyOfficeConversionHint
} from '../../shared/ztc-bots/pelago-legacy-office'
import {
  DOCX_MEDIA_TYPE,
  PPTX_MEDIA_TYPE,
  XLSX_MEDIA_TYPE
} from '../pelago-grounding/pelago-document-source-parser'
import { detectCharsetAndDecode } from './pelago-direct-web-url-guard'

export type SupportedWebDocumentKind = 'pdf' | 'docx' | 'xlsx' | 'pptx'
export const WEB_FETCH_MAX_DOC_BYTES = 10 * 1024 * 1024

const MIME_TO_DOC_KIND: Readonly<Record<string, SupportedWebDocumentKind>> = {
  'application/pdf': 'pdf',
  'application/x-pdf': 'pdf',
  [DOCX_MEDIA_TYPE]: 'docx',
  [XLSX_MEDIA_TYPE]: 'xlsx',
  [PPTX_MEDIA_TYPE]: 'pptx'
}
const EXT_TO_DOC_KIND: Readonly<Record<string, SupportedWebDocumentKind>> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.xlsx': 'xlsx',
  '.pptx': 'pptx'
}

function extensionFromPathname(pathname: string): string {
  const clean = pathname.split('?', 1)[0]?.split('#', 1)[0]?.toLowerCase() ?? ''
  const dot = clean.lastIndexOf('.')
  return dot === -1 || dot < clean.lastIndexOf('/') ? '' : clean.slice(dot)
}

export function extensionFromDisposition(contentDisposition: string): string {
  const m =
    /filename\*\s*=\s*(?:utf-8''|UTF-8'')([^;\r\n]+)/i.exec(contentDisposition) ??
    /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(contentDisposition)
  if (!m?.[1]) { return '' }
  try { return extensionFromPathname(decodeURIComponent(m[1].trim())) } catch { return extensionFromPathname(m[1].trim()) }
}

/** Detects whether an HTTP response is a supported hosted document (PDF / DOCX / XLSX / PPTX). */
export function detectSupportedWebDocumentKind(
  contentType: string,
  urlPathname: string,
  contentDisposition = ''
): SupportedWebDocumentKind | null {
  const mime = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (mime && MIME_TO_DOC_KIND[mime]) { return MIME_TO_DOC_KIND[mime]! }
  if (mime && !['application/octet-stream', 'binary/octet-stream', 'application/zip', 'application/download'].includes(mime)) {
    return null
  }
  return EXT_TO_DOC_KIND[extensionFromPathname(urlPathname)] ?? EXT_TO_DOC_KIND[extensionFromDisposition(contentDisposition)] ?? null
}

/** Checks exact PDF (`%PDF-`) or OOXML ZIP (`PK\x03\x04` / `PK\x05\x06`) magic bytes before parsing. */
export function hasValidDocumentMagicBytes(bytes: Uint8Array, kind: SupportedWebDocumentKind): boolean {
  if (kind === 'pdf') {
    const headLen = Math.min(bytes.byteLength, 1024)
    return Buffer.from(bytes.buffer, bytes.byteOffset, headLen).toString('latin1').includes('%PDF-')
  }
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  )
}

/** Sniffs PDF or OOXML document kind from head + ZIP central-directory tail for extensionless downloads. */
export function sniffSupportedWebDocumentKindFromBytes(bytes: Uint8Array): SupportedWebDocumentKind | null {
  if (hasValidDocumentMagicBytes(bytes, 'pdf')) { return 'pdf' }
  if (!hasValidDocumentMagicBytes(bytes, 'docx')) { return null }
  const headLen = Math.min(bytes.byteLength, 256 * 1024)
  const headProbe = Buffer.from(bytes.buffer, bytes.byteOffset, headLen).toString('latin1')
  const tailLen = bytes.byteLength > headLen ? Math.min(bytes.byteLength - headLen, 256 * 1024) : 0
  const tailProbe = tailLen > 0
    ? Buffer.from(bytes.buffer, bytes.byteOffset + bytes.byteLength - tailLen, tailLen).toString('latin1')
    : ''
  const hasEntry = (name: string) => headProbe.includes(name) || tailProbe.includes(name)
  if (hasEntry('word/document.xml')) { return 'docx' }
  if (hasEntry('xl/workbook.xml')) { return 'xlsx' }
  if (hasEntry('ppt/presentation.xml')) { return 'pptx' }
  return null
}

/** Reads a generic-MIME (octet-stream / text/plain / empty) response and routes PDF/OOXML/OLE2 vs text cleanly. */
export async function readAndSniffGenericWebResponse(args: {
  response: Response
  rawUrl: string
  currentUrl: URL
  contentType: string
  redirectCount: number
  supportedText: boolean
  truncateOversizedText?: boolean
  maxBytes: number
}): Promise<{
  url: string
  finalUrl: string
  status: number
  contentType: string
  charset: string
  bodyText: string
  byteLength: number
  redirectCount: number
  truncatedByByteCap?: boolean
  detectedDocumentKind?: SupportedWebDocumentKind
  rawBytes?: Uint8Array
} | null> {
  const sniffRead =
    args.supportedText && args.truncateOversizedText
      ? await readFetchResponseBytesUpToLimit(args.response, WEB_FETCH_MAX_DOC_BYTES)
      : { bytes: await readFetchResponseBytesWithinLimit(args.response, WEB_FETCH_MAX_DOC_BYTES), truncated: false }
  const ole2Sniff = detectLegacyOfficeFormat({ bytes: sniffRead.bytes })
  if (ole2Sniff) {
    throw new Error(formatLegacyOfficeConversionHint(args.currentUrl.pathname || args.currentUrl.hostname, ole2Sniff, 'bilingual'))
  }
  const sniffedKind = sniffSupportedWebDocumentKindFromBytes(sniffRead.bytes)
  if (sniffedKind) {
    if (sniffRead.truncated) {
      throw new Error(`Hosted ${sniffedKind.toUpperCase()} document exceeds ${Math.round(WEB_FETCH_MAX_DOC_BYTES / (1024 * 1024))} MiB limit.`)
    }
    return {
      url: args.rawUrl.trim(), finalUrl: args.currentUrl.toString(), status: args.response.status,
      contentType: args.contentType, charset: 'binary', bodyText: '', byteLength: sniffRead.bytes.byteLength,
      redirectCount: args.redirectCount, detectedDocumentKind: sniffedKind, rawBytes: sniffRead.bytes
    }
  }
  if (!args.supportedText) { return null }
  if (!args.truncateOversizedText && sniffRead.bytes.byteLength > args.maxBytes) {
    throw new Error(`Response exceeded ${args.maxBytes} byte limit.`)
  }
  const clamped = sniffRead.bytes.byteLength > args.maxBytes ? sniffRead.bytes.subarray(0, args.maxBytes) : sniffRead.bytes
  const truncatedText = sniffRead.truncated || sniffRead.bytes.byteLength > args.maxBytes
  const decoded = detectCharsetAndDecode(clamped, args.contentType, { trimmedAtByteCap: truncatedText })
  return {
    url: args.rawUrl.trim(), finalUrl: args.currentUrl.toString(), status: args.response.status,
    contentType: args.contentType, charset: decoded.charset, bodyText: decoded.text,
    byteLength: clamped.byteLength, redirectCount: args.redirectCount, ...(truncatedText ? { truncatedByByteCap: true } : {})
  }
}
