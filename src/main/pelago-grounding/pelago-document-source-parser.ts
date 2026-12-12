// Fd-safe local PDF (off-main-thread worker) & CSV/TSV/text document source reader for Pelago 0-Token Grounding.
import { constants as fsConstants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { extname } from 'node:path'
import { PELAGO_ARTIFACT_MAX_SOURCE_BYTES } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { readLocalFileBounded } from '../filesystem/local-file-io/local-regular-file-read'
import { pdfTextViaWorker } from '../google/google-pdf-text-client'
import type {
  PdfPageLineRange,
  PdfTextExtractOptions
} from '../google/google-pdf-text-worker-protocol'
import { readDirectRegularTextFile } from '../pelago-direct/pelago-direct-file-io'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  PELAGO_ARTIFACT_MAX_PDF_BYTES,
  PELAGO_ARTIFACT_MAX_PDF_PAGES,
  sha256Buffer
} from './pelago-document-source-constants'
import type {
  DocumentPageLineRange,
  DocumentPageRange,
  TabularCellRange
} from './pelago-tabular-source-parser'

export { PELAGO_ARTIFACT_MAX_PDF_BYTES, sha256Buffer } from './pelago-document-source-constants'
export type { DocumentPageLineRange, DocumentPageRange, TabularCellRange }

const PDF_GROUNDING_TIMEOUT_MS = 20_000

export type PdfTextExtractorFn = (
  data: Uint8Array,
  options?: PdfTextExtractOptions,
  timeoutMs?: number
) => Promise<{ text: string; pages: number; pageLineRanges: PdfPageLineRange[] }>

export type ParsedDocumentSource = {
  text: string
  mediaType?: string
  pageCount?: number
  rawFileSha256?: string
  pageLineRanges?: readonly DocumentPageLineRange[]
}

function buildSafeReadOpenFlags(): number {
  let flags = fsConstants.O_RDONLY
  if (typeof fsConstants.O_NONBLOCK === 'number') {
    flags |= fsConstants.O_NONBLOCK
  }
  if (typeof fsConstants.O_NOFOLLOW === 'number') {
    flags |= fsConstants.O_NOFOLLOW
  }
  return flags
}

export function isPdfFilePath(filePath: string): boolean {
  return extname(filePath).toLowerCase() === '.pdf'
}

export function detectTabularDelimiter(filePath: string): ',' | '\t' | null {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.csv') {
    return ','
  }
  if (ext === '.tsv') {
    return '\t'
  }
  return null
}

/** Validates PDF magic header (`%PDF-`) within the first 1024 bytes per PDF 1.7 spec. */
function assertPdfHeader(data: Uint8Array, label: string): void {
  const headLen = Math.min(data.byteLength, 1024)
  const head = Buffer.from(data.buffer, data.byteOffset, headLen).toString('latin1')
  if (!head.includes('%PDF-')) {
    throw new Error(`"${label}" is not a valid PDF document (missing %PDF- header).`)
  }
}

/** Extracts normalized text + exact line-based page ranges from PDF bytes off-main-thread via worker. */
export async function extractPdfGroundingSource(
  data: Uint8Array,
  label = 'document.pdf',
  maxTextBytes = PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
  extractPdf: PdfTextExtractorFn = pdfTextViaWorker
): Promise<ParsedDocumentSource> {
  if (data.byteLength === 0) {
    throw new Error(`PDF "${label}" is empty.`)
  }
  if (data.byteLength > PELAGO_ARTIFACT_MAX_PDF_BYTES) {
    throw new Error(
      `PDF "${label}" exceeds ${PELAGO_ARTIFACT_MAX_PDF_BYTES} bytes (${data.byteLength} bytes).`
    )
  }
  assertPdfHeader(data, label)
  const rawFileSha256 = sha256Buffer(data)
  const extracted = await extractPdf(
    data,
    {
      maxPages: PELAGO_ARTIFACT_MAX_PDF_PAGES,
      maxTextBytes,
      headerPrefix: 'Page',
      escapeHeaderMarkers: true
    },
    PDF_GROUNDING_TIMEOUT_MS
  )
  return {
    text: extracted.text,
    mediaType: 'application/pdf',
    pageCount: extracted.pages,
    rawFileSha256,
    pageLineRanges: extracted.pageLineRanges
  }
}

async function readPdfBytesSafe(absolutePath: string, displayLabel: string): Promise<Buffer> {
  const fsPath = windowsFsPath(absolutePath)
  // On Windows `O_NOFOLLOW` is undefined; verify leaf is not a symlink/junction and matches opened inode.
  const preStat = process.platform === 'win32' ? await lstat(fsPath, { bigint: true }) : null
  if (preStat && (preStat.isSymbolicLink() || !preStat.isFile())) {
    throw new Error(`"${displayLabel}" is a symlink or not a regular file.`)
  }
  let handle: Awaited<ReturnType<typeof open>> | null = null
  try {
    handle = await open(fsPath, buildSafeReadOpenFlags())
    const stats = await handle.stat({ bigint: true })
    if (!stats.isFile()) {
      throw new Error(`"${displayLabel}" is not a regular file.`)
    }
    if (preStat && (stats.dev !== preStat.dev || stats.ino !== preStat.ino)) {
      throw new Error(`"${displayLabel}" changed while opening.`)
    }
    const sizeNum = Number(stats.size)
    if (sizeNum > PELAGO_ARTIFACT_MAX_PDF_BYTES) {
      throw new Error(
        `PDF "${displayLabel}" exceeds ${PELAGO_ARTIFACT_MAX_PDF_BYTES} bytes (${sizeNum} bytes).`
      )
    }
    return await readLocalFileBounded(handle, PELAGO_ARTIFACT_MAX_PDF_BYTES, sizeNum)
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

/** Fd-safe reader supporting plain text, CSV/TSV, and local PDFs (handle closed before async PDF parse). */
export async function readGroundedDocumentFile(
  absolutePath: string,
  displayLabel: string,
  maxTextBytes = PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
  extractPdf: PdfTextExtractorFn = pdfTextViaWorker
): Promise<ParsedDocumentSource> {
  if (isPdfFilePath(absolutePath)) {
    const rawBytes = await readPdfBytesSafe(absolutePath, displayLabel)
    return extractPdfGroundingSource(rawBytes, displayLabel, maxTextBytes, extractPdf)
  }

  const text = await readDirectRegularTextFile(absolutePath, displayLabel, maxTextBytes)
  const delimiter = detectTabularDelimiter(absolutePath)
  if (delimiter) {
    return {
      text,
      mediaType: delimiter === ',' ? 'text/csv' : 'text/tab-separated-values'
    }
  }
  return { text }
}
