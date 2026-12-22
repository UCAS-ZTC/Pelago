// Channel 2 web_fetch document parser & web snapshot artifact persistence/formatting helpers.
import { basename } from 'node:path'
import {
  PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
  type PelagoExtractionMethod,
  type PelagoVerifiedArtifact
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { resolveActivePelagoGroupContext } from '../bots/pelago-org/pelago-group-context-registry'
import {
  DOCX_MEDIA_TYPE,
  extractDocxGroundingSource,
  extractPdfGroundingSource,
  extractPptxGroundingSource,
  extractXlsxGroundingSource,
  PPTX_MEDIA_TYPE,
  XLSX_MEDIA_TYPE,
  type ParsedDocumentSource,
  type PdfTextExtractorFn
} from '../pelago-grounding/pelago-document-source-parser'
import type { PdfVisionOcrContext } from '../pelago-grounding/pelago-pdf-vision-ocr'
import { verifyClaimsDeterministically } from '../pelago-grounding/pelago-grounded-artifact-builder'
import type { DocumentPageLineRange } from '../pelago-grounding/pelago-tabular-source-parser'
import { BIDI_INVISIBLE_RE } from './pelago-direct-web-html-scan'

export type SupportedWebDocumentKind = 'pdf' | 'docx' | 'xlsx' | 'pptx'
export type WebFetchChannelKind = 'static_http' | 'document_parser' | 'headless_browser'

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
  if (dot === -1 || dot < clean.lastIndexOf('/')) {
    return ''
  }
  return clean.slice(dot)
}

export function extensionFromDisposition(contentDisposition: string): string {
  const m =
    /filename\*\s*=\s*(?:utf-8''|UTF-8'')([^;\r\n]+)/i.exec(contentDisposition) ??
    /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(contentDisposition)
  if (!m?.[1]) {
    return ''
  }
  try {
    return extensionFromPathname(decodeURIComponent(m[1].trim()))
  } catch {
    return extensionFromPathname(m[1].trim())
  }
}

export function sanitizeWebHeaderField(raw: string, maxLen = 200): string {
  return raw
    .replace(BIDI_INVISIBLE_RE, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

/** Detects whether an HTTP response is a supported hosted document (PDF / DOCX / XLSX / PPTX). */
export function detectSupportedWebDocumentKind(
  contentType: string,
  urlPathname: string,
  contentDisposition = ''
): SupportedWebDocumentKind | null {
  const mime = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (mime && MIME_TO_DOC_KIND[mime]) {
    return MIME_TO_DOC_KIND[mime]!
  }
  if (
    mime &&
    mime !== 'application/octet-stream' &&
    mime !== 'binary/octet-stream' &&
    mime !== 'application/zip' &&
    mime !== 'application/download'
  ) {
    return null
  }
  return (
    EXT_TO_DOC_KIND[extensionFromPathname(urlPathname)] ??
    EXT_TO_DOC_KIND[extensionFromDisposition(contentDisposition)] ??
    null
  )
}

/** Checks exact PDF (`%PDF-`) or OOXML ZIP (`PK\x03\x04` / `PK\x05\x06`) magic bytes before parsing. */
export function hasValidDocumentMagicBytes(
  bytes: Uint8Array,
  kind: SupportedWebDocumentKind
): boolean {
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

/** Extracts full grounded text, pageCount, and pageLineRanges from a fetched public PDF or Office file. */
export async function extractHostedWebDocument(args: {
  bytes: Uint8Array
  kind: SupportedWebDocumentKind
  finalUrl: string
  maxTextBytes?: number
  extractPdf?: PdfTextExtractorFn
  visionOcr?: PdfVisionOcrContext
}): Promise<ParsedDocumentSource & { label: string }> {
  const maxTextBytes = args.maxTextBytes ?? PELAGO_ARTIFACT_MAX_SOURCE_BYTES
  let label = `document.${args.kind}`
  try {
    const parsedUrl = new URL(args.finalUrl)
    const rawLeaf = decodeURIComponent(basename(parsedUrl.pathname || ''))
    const safeLeaf = sanitizeWebHeaderField(rawLeaf.replace(/[\\/]+/g, ' '), 180)
    label =
      safeLeaf && safeLeaf !== '.' && safeLeaf !== '..'
        ? safeLeaf
        : `${parsedUrl.hostname}.${args.kind}`
  } catch {
    // Keep default label.
  }

  let parsed: ParsedDocumentSource
  switch (args.kind) {
    case 'pdf':
      parsed = await extractPdfGroundingSource(args.bytes, label, maxTextBytes, args.extractPdf, {
        includeDocumentMap: true,
        visionOcr: args.visionOcr
      })
      break
    case 'docx':
      parsed = extractDocxGroundingSource(args.bytes, label, maxTextBytes)
      break
    case 'xlsx':
      parsed = extractXlsxGroundingSource(args.bytes, label, maxTextBytes)
      break
    case 'pptx':
      parsed = extractPptxGroundingSource(args.bytes, label, maxTextBytes)
      break
  }
  return { ...parsed, label }
}

/** Best-effort persistence of an unverified `web_page` snapshot artifact for later `extract_grounded(artifact_id=...)`. */
export async function persistWebSnapshotArtifact(input: {
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  sessionId: string
  botId?: string
  worktreeId?: string | null
  secrets: readonly string[]
  label: string
  description: string
  finalUrl: string
  domain: string
  fetchedAt: number
  status: number
  mediaType: string
  fetchChannel: WebFetchChannelKind
  truncated: boolean
  truncatedByByteCap: boolean
  pageCount?: number
  rawFileSha256?: string
  extractionMethod?: PelagoExtractionMethod
  ocrModel?: string
  ocrPages?: readonly number[]
  pageLineRanges?: readonly DocumentPageLineRange[]
  snapshotText: string
}): Promise<string | undefined> {
  if (!input.saveVerifiedArtifact || input.snapshotText.length === 0) {
    return undefined
  }
  try {
    const groupCtx = await resolveActivePelagoGroupContext(input.sessionId)
    const artifact = verifyClaimsDeterministically({
      title: input.label.slice(0, 160),
      description: input.description || `Archived public web snapshot from ${input.domain}`,
      producerKind: 'pelago_direct',
      producerBotId: input.botId ?? null,
      sessionId: input.sessionId,
      contextId: groupCtx ? `group:${groupCtx.groupId}` : null,
      worktreeId: input.worktreeId ?? null,
      vaultSecrets: input.secrets,
      source: {
        kind: 'web_page',
        label: input.label.slice(0, 200),
        url: input.finalUrl,
        fetchedAt: input.fetchedAt,
        mediaType: input.mediaType,
        ...(input.pageCount !== undefined ? { pageCount: input.pageCount } : {}),
        ...(input.rawFileSha256 ? { rawFileSha256: input.rawFileSha256 } : {}),
        ...(input.extractionMethod ? { extractionMethod: input.extractionMethod } : {}),
        ...(input.ocrModel ? { ocrModel: input.ocrModel } : {}),
        ...(input.ocrPages?.length ? { ocrPages: input.ocrPages } : {}),
        ...(input.pageLineRanges ? { pageLineRanges: input.pageLineRanges } : {}),
        text: input.snapshotText
      },
      claims: [],
      summaryText: input.description || input.snapshotText.slice(0, 400),
      metadata: {
        url: input.finalUrl,
        domain: input.domain,
        fetchedAt: input.fetchedAt,
        statusCode: input.status,
        fetchChannel: input.fetchChannel,
        truncated: input.truncated,
        ...(input.truncatedByByteCap ? { truncatedByByteCap: true } : {}),
        ...(input.pageCount !== undefined ? { pageCount: input.pageCount } : {}),
        ...(input.pageLineRanges?.length
          ? { pageLineRanges: input.pageLineRanges.slice(0, 200) }
          : {}),
        provider: 'pelago_web_fetch'
      }
    })
    const saved = await input.saveVerifiedArtifact(artifact)
    return saved.artifactId
  } catch {
    return undefined
  }
}

/** Formats the structured tool output returned to Pelago Direct after `web_fetch`. */
export function formatWebFetchToolOutput(input: {
  title: string
  description: string
  finalUrl: string
  domain: string
  status: number
  fetchChannel: WebFetchChannelKind
  fetchedAt: number
  pageCount?: number
  truncatedByByteCap?: boolean
  artifactId?: string
  text: string
}): string {
  const metaParts = [
    `Domain: ${input.domain}`,
    `HTTP ${input.status}`,
    `Channel: ${input.fetchChannel}`,
    ...(input.pageCount !== undefined ? [`Pages: ${input.pageCount}`] : []),
    ...(input.truncatedByByteCap ? ['Stream truncated at byte cap'] : []),
    `Fetched: ${new Date(input.fetchedAt).toISOString()}`
  ]
  const cleanTitle = sanitizeWebHeaderField(input.title, 200)
  const cleanDesc = sanitizeWebHeaderField(input.description, 400)
  const lines = [
    `Title: ${cleanTitle || '(untitled webpage)'}`,
    `URL: ${input.finalUrl}`,
    metaParts.join(' | ')
  ]
  if (cleanDesc) {
    lines.push(`Description: ${cleanDesc}`)
  }
  if (input.artifactId) {
    lines.push(
      `Web Snapshot Artifact ID: ${input.artifactId} (unverified snapshot — pass artifact_id to extract_grounded to produce claim-verified web evidence)`
    )
  }
  lines.push('', input.text || '(No readable text extracted from this webpage.)')
  return lines.join('\n')
}
