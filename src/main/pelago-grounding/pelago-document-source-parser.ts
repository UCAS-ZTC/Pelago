// Fd-safe local PDF (off-main-thread worker) & CSV/TSV/text document source reader for Pelago 0-Token Grounding.
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { extname } from 'node:path'
import {
  PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
  type PelagoExtractionMethod
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { readLocalFileBounded } from '../filesystem/local-file-io/local-regular-file-read'
import { pdfTextViaWorker } from '../google/google-pdf-text-client'
import type {
  PdfOutlineItem,
  PdfPageCharCount,
  PdfPageLineRange,
  PdfTextExtractOptions
} from '../google/google-pdf-text-worker-protocol'
import { readDirectRegularTextFileWithBytes } from '../pelago-direct/pelago-direct-file-io'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  PELAGO_ARTIFACT_MAX_PDF_BYTES,
  PELAGO_ARTIFACT_MAX_PDF_PAGES,
  sha256Buffer
} from './pelago-document-source-constants'
import { formatPdfDocumentMap, splitPdfTextByPage } from './pelago-document-index'
import {
  applyPdfVisionOcrFallback,
  detectScannedPdfPageNumbers,
  type PdfVisionOcrContext
} from './pelago-pdf-vision-ocr'
import {
  DOCX_MEDIA_TYPE,
  extractDocxGroundingSource,
  extractPptxGroundingSource,
  extractXlsxGroundingSource,
  isDocxFilePath,
  isPptxFilePath,
  isXlsxFilePath,
  PPTX_MEDIA_TYPE,
  XLSX_MEDIA_TYPE
} from './pelago-ooxml-source-parser'
import { PELAGO_OOXML_MAX_COMPRESSED_BYTES } from './pelago-ooxml-zip'
import type {
  DocumentPageLineRange,
  DocumentPageRange,
  TabularCellRange
} from './pelago-tabular-source-parser'

export {
  DOCX_MEDIA_TYPE,
  extractDocxGroundingSource,
  extractPptxGroundingSource,
  extractXlsxGroundingSource,
  isDocxFilePath,
  isPptxFilePath,
  isXlsxFilePath,
  PELAGO_ARTIFACT_MAX_PDF_BYTES,
  PPTX_MEDIA_TYPE,
  sha256Buffer,
  XLSX_MEDIA_TYPE
}
export type { DocumentPageLineRange, DocumentPageRange, TabularCellRange }

const PDF_GROUNDING_TIMEOUT_MS = 20_000

export type PdfTextExtractorFn = (
  data: Uint8Array,
  options?: PdfTextExtractOptions,
  timeoutMs?: number
) => Promise<{
  text: string
  pages: number
  pageLineRanges: PdfPageLineRange[]
  truncated?: boolean
  pageCharCounts?: PdfPageCharCount[]
  outline?: PdfOutlineItem[]
}>

export type DocumentReadOptions = {
  startPage?: number
  endPage?: number
  sheetName?: string
  includeDocumentMap?: boolean
  outlineOnly?: boolean
  includeRawDocxBytes?: boolean
  visionOcr?: PdfVisionOcrContext
}

export type ParsedDocumentSource = {
  text: string
  mediaType?: string
  pageCount?: number
  rawFileSha256?: string
  rawDocxBytes?: Buffer
  pageLineRanges?: readonly DocumentPageLineRange[]
  extractionMethod?: PelagoExtractionMethod
  ocrModel?: string
  ocrPages?: number[]
  documentMap?: string
  truncated?: boolean
  truncationWarning?: string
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

/** Extracts normalized text + exact line-based page ranges from PDF bytes, with automatic Vision OCR fallback for scanned pages. */
export async function extractPdfGroundingSource(
  data: Uint8Array,
  label = 'document.pdf',
  maxTextBytes = PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
  extractPdf: PdfTextExtractorFn = pdfTextViaWorker,
  options?: DocumentReadOptions
): Promise<ParsedDocumentSource> {
  if (data.byteLength === 0) { throw new Error(`PDF "${label}" is empty.`) }
  if (data.byteLength > PELAGO_ARTIFACT_MAX_PDF_BYTES) {
    throw new Error(`PDF "${label}" exceeds ${PELAGO_ARTIFACT_MAX_PDF_BYTES} bytes (${data.byteLength} bytes).`)
  }
  assertPdfHeader(data, label)
  const rawFileSha256 = sha256Buffer(data)
  const outlineOnly = options?.outlineOnly === true
  const hasVisionCtx = !outlineOnly && Boolean(options?.visionOcr?.modelFabricService)
  const extracted = await extractPdf(
    data,
    {
      ...(options?.startPage ? { startPage: options.startPage } : {}),
      ...(options?.endPage ? { endPage: options.endPage } : {}),
      maxPages: PELAGO_ARTIFACT_MAX_PDF_PAGES,
      maxTextBytes,
      headerPrefix: 'Page',
      escapeHeaderMarkers: true,
      allowEmptyText: outlineOnly || hasVisionCtx,
      includeOutline: Boolean(options?.includeDocumentMap || outlineOnly)
    },
    PDF_GROUNDING_TIMEOUT_MS
  )
  const ocrMerged = outlineOnly
    ? (() => {
        const scanned = detectScannedPdfPageNumbers(extracted.pageCharCounts, extracted.pages, options?.startPage, options?.endPage)
        return {
          text: extracted.text,
          pageLineRanges: extracted.pageLineRanges,
          extractionMethod: 'text_layer' as PelagoExtractionMethod,
          ocrModel: undefined,
          ocrPages: undefined,
          ocrCapNotice: scanned.length > 0
            ? `${scanned.length} scanned/image-only page(s) detected (skipped Vision OCR in outline_only mode; call read_file with start_page/end_page to transcribe via Vision OCR).`
            : undefined,
          mergedTruncated: false
        }
      })()
    : await applyPdfVisionOcrFallback({
        data, label, maxTextBytes, extracted,
        startPage: options?.startPage, endPage: options?.endPage, visionOcr: options?.visionOcr
      })
  const { text, pageLineRanges, extractionMethod, ocrModel, ocrPages, ocrCapNotice, mergedTruncated } = ocrMerged
  const isTruncated =
    extracted.truncated === true || mergedTruncated ||
    (extracted.pages > 0 && !options?.startPage && !options?.endPage && pageLineRanges.length < extracted.pages) ||
    Buffer.byteLength(text, 'utf8') >= Math.max(1, maxTextBytes - 4)
  const documentMap =
    options?.includeDocumentMap || outlineOnly || extracted.pages > 1 || extractionMethod !== 'text_layer' || Boolean(ocrCapNotice)
      ? formatPdfDocumentMap({
          label, totalPages: extracted.pages, includedPages: pageLineRanges.map((r) => r.page),
          extractionMethod, ocrModel, ocrPages, ocrCapNotice, outline: extracted.outline,
          textByPage: splitPdfTextByPage(text)
        })
      : undefined
  return {
    text,
    mediaType: 'application/pdf',
    pageCount: extracted.pages,
    rawFileSha256,
    pageLineRanges,
    extractionMethod,
    ...(ocrModel ? { ocrModel } : {}),
    ...(ocrPages?.length ? { ocrPages } : {}),
    ...(documentMap ? { documentMap } : {}),
    ...(isTruncated
      ? {
          truncated: true,
          truncationWarning:
            ocrCapNotice ??
            `PDF "${label}" exceeded ${maxTextBytes} text bytes or page cap and was truncated (${pageLineRanges.length}/${extracted.pages} pages included).`
        }
      : {})
  }
}

async function readBinaryDocBytesSafe(
  absolutePath: string,
  displayLabel: string,
  maxBytes: number,
  kindLabel: string
): Promise<Buffer> {
  const fsPath = windowsFsPath(absolutePath)
  // On Windows `O_NOFOLLOW` is undefined; verify neither leaf nor intermediate directories are symlinks/junctions,
  // and pin opened inode against pre-stat.
  const preStat = process.platform === 'win32' ? await lstat(fsPath, { bigint: true }) : null
  if (preStat && (preStat.isSymbolicLink() || !preStat.isFile())) {
    throw new Error(`"${displayLabel}" is a symlink or not a regular file.`)
  }
  if (process.platform === 'win32') {
    const resolvedReal = await realpath(fsPath)
    if (
      resolvedReal.replace(/^\\\\\?\\/, '').toLowerCase() !==
      fsPath.replace(/^\\\\\?\\/, '').toLowerCase()
    ) {
      throw new Error(`"${displayLabel}" traverses a symbolic link or directory junction.`)
    }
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
    if (sizeNum > maxBytes) {
      throw new Error(
        `${kindLabel} "${displayLabel}" exceeds ${maxBytes} bytes (${sizeNum} bytes).`
      )
    }
    return await readLocalFileBounded(handle, maxBytes, sizeNum)
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

/** Fd-safe reader supporting plain text, CSV/TSV, local PDFs (with Vision OCR fallback), and pure-TS DOCX/XLSX/PPTX. */
export async function readGroundedDocumentFile(
  absolutePath: string,
  displayLabel: string,
  maxTextBytes = PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
  extractPdf: PdfTextExtractorFn = pdfTextViaWorker,
  options?: DocumentReadOptions
): Promise<ParsedDocumentSource> {
  if (isPdfFilePath(absolutePath)) {
    const rawBytes = await readBinaryDocBytesSafe(absolutePath, displayLabel, PELAGO_ARTIFACT_MAX_PDF_BYTES, 'PDF')
    return extractPdfGroundingSource(rawBytes, displayLabel, maxTextBytes, extractPdf, options)
  }
  if (isDocxFilePath(absolutePath)) {
    const rawBytes = await readBinaryDocBytesSafe(absolutePath, displayLabel, PELAGO_OOXML_MAX_COMPRESSED_BYTES, 'DOCX')
    const extracted = extractDocxGroundingSource(rawBytes, displayLabel, maxTextBytes)
    return options?.includeRawDocxBytes ? { ...extracted, rawDocxBytes: rawBytes } : extracted
  }
  if (isXlsxFilePath(absolutePath)) {
    const rawBytes = await readBinaryDocBytesSafe(absolutePath, displayLabel, PELAGO_OOXML_MAX_COMPRESSED_BYTES, 'XLSX')
    return extractXlsxGroundingSource(rawBytes, displayLabel, maxTextBytes, { sheetName: options?.sheetName })
  }
  if (isPptxFilePath(absolutePath)) {
    const rawBytes = await readBinaryDocBytesSafe(absolutePath, displayLabel, PELAGO_OOXML_MAX_COMPRESSED_BYTES, 'PPTX')
    return extractPptxGroundingSource(rawBytes, displayLabel, maxTextBytes, {
      startSlide: options?.startPage,
      endSlide: options?.endPage
    })
  }

  const { text, rawBytes } = await readDirectRegularTextFileWithBytes(
    absolutePath,
    displayLabel,
    maxTextBytes
  )
  const rawFileSha256 = sha256Buffer(rawBytes)
  const delimiter = detectTabularDelimiter(absolutePath)
  if (delimiter) {
    return {
      text,
      rawFileSha256,
      mediaType: delimiter === ',' ? 'text/csv' : 'text/tab-separated-values'
    }
  }
  return { text, rawFileSha256 }
}
