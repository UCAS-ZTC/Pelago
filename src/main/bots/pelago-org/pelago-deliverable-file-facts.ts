// Objective server-side file fact inspector for delegation deliverables (never model-reported).
// Computes size, sha256, mtime, and .docx/.xlsx/.pptx structure facts while keeping read failures explicit.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile } from 'node:fs/promises'
import { basename, extname, resolve } from 'node:path'
import {
  isEncryptedOle2OfficeBuffer,
  sha256Buffer
} from '../../pelago-grounding/pelago-document-source-constants'
import {
  analyzeDocxBytes,
  formatDocxLayoutSummary,
  formatDocxPageSummary,
  formatDocxWordCount
} from '../../pelago-grounding/pelago-docx-metrics'
import { pdfTextViaWorker } from '../../google/google-pdf-text-client'
import { extractPptxGroundingSource } from '../../pelago-grounding/pelago-pptx-source-parser'
import { formatWordExactPagesLine } from '../../pelago-office-files/pelago-docx-exact-pages-read'
import { getActiveWordPageCounter } from '../../pelago-office-files/pelago-docx-word-pages'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { extractDocxBodyText } from '../../pelago-grounding/pelago-ooxml-source-parser'
import { textFactOf, textFactOfFile, type PelagoDeliverableTextFact } from './pelago-deliverable-text-facts'
import {
  analyzeXlsxObjectiveFacts,
  type PelagoDeliverableXlsxFact,
  type PelagoDeliverableXlsxSheetFact
} from './pelago-deliverable-xlsx-facts'

export type { PelagoDeliverableXlsxFact, PelagoDeliverableXlsxSheetFact }

const MAX_OFFICE_INSPECT_BYTES = 50 * 1024 * 1024
const MAX_HASH_STREAM_BYTES = 256 * 1024 * 1024
const MAX_INSPECT_FILES = 20
const PDF_TIMEOUT_MS = 15_000

export type PelagoDeliverableFileKind = 'docx' | 'xlsx' | 'pptx' | 'other'

export type PelagoDeliverableDocxFact = {
  pagesSummary: string
  pagesSource: 'word_exact' | 'word_app_xml' | 'estimated'
  pagesCount?: number
  lastPageFillPct?: number
  layoutSummary: string
  images: number
  bodyWords: number
  wordCountSummary: string
}

export type PelagoDeliverableFileFact = {
  path: string
  name: string
  kind: PelagoDeliverableFileKind
  readable: boolean
  readError?: string
  parseError?: string
  sizeBytes?: number
  sha256?: string
  mtimeMs?: number
  docx?: PelagoDeliverableDocxFact
  xlsx?: PelagoDeliverableXlsxFact
  pptx?: { slideCount: number }
  /** The words of a Word document or a plain text file. */
  text?: PelagoDeliverableTextFact
  /** Of a PDF. */
  pdfPages?: number
}

export type CurrentFileHashResult =
  | { ok: true; sha256: string; sizeBytes: number; mtimeMs: number }
  | { ok: false; error: string }

function fileKindForPath(filePath: string): PelagoDeliverableFileKind {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.docx') {
    return 'docx'
  }
  if (ext === '.xlsx') {
    return 'xlsx'
  }
  if (ext === '.pptx') {
    return 'pptx'
  }
  return 'other'
}

/** Canonical comparison key for deliverable paths across delegation tiers and Windows/POSIX casing. */
export function normalizeDeliverablePathKey(filePath: string): string {
  const normalized = resolve(windowsFsPath(filePath.trim())).replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' || /^[A-Za-z]:\//.test(normalized)
    ? normalized.toLowerCase()
    : normalized
}

function cleanErrorReason(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
      ? err.code
      : null
  if (code === 'ENOENT') {
    return 'file not found'
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return 'permission denied'
  }
  if (code === 'EISDIR') {
    return 'path is a directory'
  }
  const msg = err instanceof Error ? err.message : String(err)
  return msg.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 140) || 'read failed'
}

function streamSha256(fsPath: string): Promise<string> {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash('sha256')
    const stream = createReadStream(fsPath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', rejectHash)
    stream.on('end', () => resolveHash(hash.digest('hex')))
  })
}

/** Re-hashes an existing regular file on disk without following symlinks or buffering huge files. */
export async function readCurrentFileSha256(filePath: string): Promise<CurrentFileHashResult> {
  const fsPath = windowsFsPath(filePath)
  try {
    const info = await lstat(fsPath)
    if (info.isSymbolicLink()) {
      return { ok: false, error: 'symbolic link refused' }
    }
    if (!info.isFile()) {
      return { ok: false, error: 'not a regular file' }
    }
    if (info.size > MAX_HASH_STREAM_BYTES) {
      return { ok: false, error: 'file exceeds 256 MB inspection limit' }
    }
    const sha256 =
      info.size <= MAX_OFFICE_INSPECT_BYTES
        ? sha256Buffer(await readFile(fsPath))
        : await streamSha256(fsPath)
    return { ok: true, sha256, sizeBytes: info.size, mtimeMs: Math.round(info.mtimeMs) }
  } catch (err) {
    return { ok: false, error: cleanErrorReason(err) }
  }
}

function inspectDocxObjectiveFacts(
  bytes: Uint8Array,
  name: string,
  sha256: string
): PelagoDeliverableDocxFact {
  const metrics = analyzeDocxBytes(bytes, name)
  const cachedExact = getActiveWordPageCounter().peekCached?.(sha256) ?? null
  if (cachedExact) {
    return {
      pagesSummary: formatWordExactPagesLine(cachedExact.pages, cachedExact.lastPageFillPct).replace(
        /^Pages:\s*/,
        ''
      ),
      pagesSource: 'word_exact',
      pagesCount: cachedExact.pages,
      ...(cachedExact.lastPageFillPct !== undefined
        ? { lastPageFillPct: cachedExact.lastPageFillPct }
        : {}),
      layoutSummary: formatDocxLayoutSummary(metrics.layout, metrics.images),
      images: metrics.images,
      bodyWords: metrics.bodyWords,
      wordCountSummary: formatDocxWordCount(metrics)
    }
  }
  return {
    pagesSummary: formatDocxPageSummary(metrics),
    pagesSource: metrics.pages.kind === 'exact' ? 'word_app_xml' : 'estimated',
    ...(metrics.pages.kind === 'exact'
      ? { pagesCount: metrics.pages.pages }
      : { lastPageFillPct: metrics.pages.lastPageFillPct }),
    layoutSummary: formatDocxLayoutSummary(metrics.layout, metrics.images),
    images: metrics.images,
    bodyWords: metrics.bodyWords,
    wordCountSummary: formatDocxWordCount(metrics)
  }
}

/** Null when it cannot be read: then nothing is said of its pages. */
const countPdfPages = (bytes: Uint8Array): Promise<number | null> =>
  pdfTextViaWorker(bytes, { startPage: 1, endPage: 1, maxPages: 1 }, PDF_TIMEOUT_MS).then(({ pages }) => pages, () => null)

/** Measures objective facts for one deliverable file; never throws and separates read vs parse failures. */
export async function inspectDeliverableFileFacts(
  filePath: string
): Promise<PelagoDeliverableFileFact> {
  const name = basename(filePath) || filePath
  const kind = fileKindForPath(filePath)
  const fsPath = windowsFsPath(filePath)
  let sizeBytes: number
  let mtimeMs: number
  try {
    const info = await lstat(fsPath)
    if (info.isSymbolicLink()) {
      return { path: filePath, name, kind, readable: false, readError: 'symbolic link refused' }
    }
    if (!info.isFile()) {
      return { path: filePath, name, kind, readable: false, readError: 'not a regular file' }
    }
    sizeBytes = info.size
    mtimeMs = Math.round(info.mtimeMs)
  } catch (err) {
    return { path: filePath, name, kind, readable: false, readError: cleanErrorReason(err) }
  }

  if (sizeBytes > MAX_HASH_STREAM_BYTES) {
    return {
      path: filePath,
      name,
      kind,
      readable: false,
      sizeBytes,
      mtimeMs,
      readError: 'file exceeds 256 MB inspection limit'
    }
  }

  let bytes: Buffer | null = null
  let sha256: string
  try {
    if (sizeBytes <= MAX_OFFICE_INSPECT_BYTES) {
      bytes = await readFile(fsPath)
      sha256 = sha256Buffer(bytes)
    } else {
      sha256 = await streamSha256(fsPath)
    }
  } catch (err) {
    return {
      path: filePath,
      name,
      kind,
      readable: false,
      sizeBytes,
      mtimeMs,
      readError: cleanErrorReason(err)
    }
  }

  const base: PelagoDeliverableFileFact = {
    path: filePath,
    name,
    kind,
    readable: true,
    sizeBytes,
    sha256,
    mtimeMs
  }
  if (kind === 'other') {
    const text = textFactOfFile(name, bytes)
    const pdfPages = bytes && /\.pdf$/i.test(name) ? await countPdfPages(bytes) : null
    return { ...base, ...(text ? { text } : {}), ...(pdfPages ? { pdfPages } : {}) }
  }
  if (!bytes) {
    return { ...base, parseError: 'file exceeds 50 MB Office detail inspection limit' }
  }
  if (isEncryptedOle2OfficeBuffer(bytes)) {
    return { ...base, parseError: 'password-protected or encrypted Office file' }
  }
  try {
    if (kind === 'docx') {
      return { ...base, docx: inspectDocxObjectiveFacts(bytes, name, sha256), text: textFactOf(extractDocxBodyText(bytes, name)) }
    }
    if (kind === 'xlsx') {
      return { ...base, xlsx: analyzeXlsxObjectiveFacts(bytes, name) }
    }
    const pptx = extractPptxGroundingSource(bytes, name, 1024)
    return { ...base, pptx: { slideCount: pptx.pageCount } }
  } catch (err) {
    return { ...base, parseError: cleanErrorReason(err) }
  }
}

/** Inspects up to 20 deduplicated deliverable paths in parallel. */
export async function inspectDeliverableFiles(
  paths: readonly string[]
): Promise<PelagoDeliverableFileFact[]> {
  const unique: string[] = []
  const seen = new Set<string>()
  for (const raw of paths) {
    const trimmed = raw.trim()
    if (!trimmed) {
      continue
    }
    const key = normalizeDeliverablePathKey(trimmed)
    if (seen.has(key) || unique.length >= MAX_INSPECT_FILES) {
      continue
    }
    seen.add(key)
    unique.push(trimmed)
  }
  return Promise.all(unique.map((filePath) => inspectDeliverableFileFacts(filePath)))
}
