// A PDF's text, extracted off-main-thread with streaming decompression-bomb caps & per-page cleanup.
import { access } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { clampUtf8TextPrefix } from '../../shared/text/utf8-byte-limits'
import type { PdfPageLineRange, PdfTextExtractOptions } from './google-pdf-text-worker-protocol'

export type PdfJsAssetPaths = {
  cMapUrl?: string
  standardFontDataUrl?: string
}

export type PdfTextResult = {
  text: string
  pages: number
  pageLineRanges: PdfPageLineRange[]
  truncated: boolean
}

let cachedAssetPathsPromise: Promise<PdfJsAssetPaths> | null = null

const toSlashDir = (dir: string): string => `${dir.replace(/\\/g, '/').replace(/\/?$/, '/')}`

function expandUnpackedVariants(dir: string): string[] {
  const out = [dir]
  const replaced = dir.replace(/app\.asar(?=[\\/]|$)/i, 'app.asar.unpacked')
  if (replaced !== dir) {
    out.unshift(replaced)
  }
  return out
}

export function buildPdfJsAssetCandidateRoots(options?: {
  pkgDir?: string | null
  moduleUrl?: string
  resourcesPath?: string | null
  cwd?: string
}): string[] {
  const roots: string[] = []
  const add = (dir: string | null | undefined) => {
    if (!dir) { return }
    for (const candidate of expandUnpackedVariants(dir)) {
      if (!roots.includes(candidate)) { roots.push(candidate) }
    }
  }
  add(options?.pkgDir)
  const moduleUrl = options?.moduleUrl ?? import.meta.url
  try {
    const hereDir = dirname(fileURLToPath(moduleUrl))
    add(resolve(hereDir, '../renderer'))
    add(resolve(hereDir, '../../renderer'))
    add(resolve(hereDir, '../../../renderer'))
  } catch { /* ignore non-file URLs */ }
  const resourcesPath =
    options?.resourcesPath !== undefined
      ? options.resourcesPath
      : (Reflect.get(process, 'resourcesPath') as string | undefined)
  if (typeof resourcesPath === 'string' && resourcesPath.trim()) {
    add(join(resourcesPath, 'app.asar.unpacked', 'out', 'renderer'))
    add(join(resourcesPath, 'app', 'out', 'renderer'))
    add(join(resourcesPath, 'out', 'renderer'))
  }
  const cwd = options?.cwd ?? process.cwd()
  if (cwd) { add(join(cwd, 'out', 'renderer')) }
  return roots
}

export async function resolvePdfJsAssetPathsFromRoots(
  candidateRoots: readonly string[],
  existsDir: (dir: string) => Promise<boolean> = (dir) => access(dir).then(() => true, () => false)
): Promise<PdfJsAssetPaths> {
  let cMapUrl: string | undefined
  let standardFontDataUrl: string | undefined
  for (const root of candidateRoots) {
    if (!cMapUrl) {
      const cmapsDir = join(root, 'cmaps')
      if (await existsDir(cmapsDir)) { cMapUrl = toSlashDir(cmapsDir) }
    }
    if (!standardFontDataUrl) {
      const fontsDir = join(root, 'standard_fonts')
      if (await existsDir(fontsDir)) { standardFontDataUrl = toSlashDir(fontsDir) }
    }
    if (cMapUrl && standardFontDataUrl) { break }
  }
  return {
    ...(cMapUrl ? { cMapUrl } : {}),
    ...(standardFontDataUrl ? { standardFontDataUrl } : {})
  }
}

export async function resolvePdfJsAssetPaths(): Promise<PdfJsAssetPaths> {
  if (cachedAssetPathsPromise) {
    return cachedAssetPathsPromise
  }
  cachedAssetPathsPromise = (async () => {
    let pkgDir: string | null = null
    try {
      const req = createRequire(import.meta.url)
      pkgDir = dirname(req.resolve('pdfjs-dist/package.json'))
    } catch {
      pkgDir = null
    }
    const candidates = buildPdfJsAssetCandidateRoots({ pkgDir })
    return resolvePdfJsAssetPathsFromRoots(candidates)
  })()
  return cachedAssetPathsPromise
}

const DEFAULT_MAX_PAGES = 500
const DEFAULT_MAX_TEXT_BYTES = 2 * 1024 * 1024
const MAX_TEXT_ITEMS_PER_PAGE = 50_000
const PAGE_MARKER_LINE_RE = /^---\s*page\s+\d+\s*---$/i

function escapeSpoofedPageHeaders(raw: string): string {
  return raw
    .split('\n')
    .map((line) => (PAGE_MARKER_LINE_RE.test(line.trim()) ? `> ${line}` : line))
    .join('\n')
}

function countNewlines(text: string): number {
  let count = 0
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      count += 1
    }
  }
  return count
}

async function readPageTextBounded(
  page: {
    streamTextContent: () => ReadableStream<{ items: unknown[] }>
    cleanup: () => void
  },
  remainingBytes: number
): Promise<{ text: string; truncated: boolean }> {
  const parts: string[] = []
  let collectedBytes = 0
  let itemCount = 0
  let truncated = false
  // Overshoot allowance lets trailing whitespace cleanup finish cleanly without decompressing gigabytes.
  const hardByteCap = Math.max(remainingBytes + 8_192, 16_384)
  const stream = page.streamTextContent()
  const reader = stream.getReader()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) {
        break
      }
      const items = value?.items ?? []
      for (const item of items) {
        itemCount += 1
        if (itemCount > MAX_TEXT_ITEMS_PER_PAGE) {
          truncated = true
          await reader.cancel().catch(() => undefined)
          return { text: parts.join(''), truncated }
        }
        if (item && typeof item === 'object' && 'str' in item) {
          const rec = item as { str: unknown; hasEOL?: boolean }
          const piece = `${typeof rec.str === 'string' ? rec.str : ''}${rec.hasEOL ? '\n' : ''}`
          if (piece) {
            collectedBytes += Buffer.byteLength(piece, 'utf8')
            parts.push(piece)
            if (collectedBytes >= hardByteCap) {
              truncated = true
              await reader.cancel().catch(() => undefined)
              return { text: parts.join(''), truncated }
            }
          }
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
  return { text: parts.join(''), truncated }
}

/** Each page's text, pages separated by a marked line, with hard byte/item caps and line ranges. */
export async function pdfText(
  data: Uint8Array,
  options: PdfTextExtractOptions = {}
): Promise<PdfTextResult> {
  // The reader runs its worker in this thread when the worker's module is already loaded.
  if (!Reflect.has(globalThis, 'pdfjsWorker')) {
    Reflect.set(globalThis, 'pdfjsWorker', await import('pdfjs-dist/legacy/build/pdf.worker.mjs'))
  }
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const assetPaths = await resolvePdfJsAssetPaths()
  const copy = new Uint8Array(data.byteLength)
  copy.set(data)
  const task = pdfjs.getDocument({
    data: copy,
    ...(assetPaths.cMapUrl ? { cMapUrl: assetPaths.cMapUrl, cMapPacked: true } : {}),
    ...(assetPaths.standardFontDataUrl
      ? { standardFontDataUrl: assetPaths.standardFontDataUrl }
      : {}),
    disableFontFace: true,
    useSystemFonts: false,
    useWasm: false,
    useWorkerFetch: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true,
    maxImageSize: 0,
    verbosity: 0
  })

  const maxPages = Math.max(1, options.maxPages ?? DEFAULT_MAX_PAGES)
  const maxTextBytes = Math.max(256, options.maxTextBytes ?? DEFAULT_MAX_TEXT_BYTES)
  const headerPrefix = options.headerPrefix ?? 'page'
  const escapeHeaders = options.escapeHeaderMarkers === true

  try {
    const doc = await task.promise
    const totalPages = doc.numPages
    const pageLimit = Math.min(totalPages, maxPages)
    const blocks: string[] = []
    const pageLineRanges: PdfPageLineRange[] = []
    let usedBytes = 0
    let currentLine = 1
    let extractedChars = 0
    let truncated = totalPages > maxPages

    for (let number = 1; number <= pageLimit; number += 1) {
      const sep = blocks.length > 0 ? '\n\n' : ''
      const sepBytes = Buffer.byteLength(sep, 'utf8')
      const remaining = maxTextBytes - usedBytes - sepBytes
      if (remaining <= 0) {
        truncated = true
        break
      }
      const page = await doc.getPage(number)
      let rawPage = ''
      try {
        const readRes = await readPageTextBounded(page, remaining)
        rawPage = readRes.text
        if (readRes.truncated) {
          truncated = true
        }
      } finally {
        page.cleanup()
      }
      let normalized = rawPage
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
      if (escapeHeaders && normalized) {
        normalized = escapeSpoofedPageHeaders(normalized)
      }
      extractedChars += normalized.length
      const header = `--- ${headerPrefix} ${number} ---\n`
      const headerBytes = Buffer.byteLength(header, 'utf8')
      if (headerBytes >= remaining) {
        truncated = true
        break
      }
      let block = `${header}${normalized}`
      const blockBytes = Buffer.byteLength(block, 'utf8')
      let blockTruncated = false
      if (blockBytes > remaining) {
        block = clampUtf8TextPrefix(block, remaining)
        blockTruncated = true
        truncated = true
      }
      if (sep) {
        currentLine += 2
      }
      const lineStart = currentLine
      const lineEnd = lineStart + countNewlines(block)
      blocks.push(block)
      pageLineRanges.push({ page: number, lineStart, lineEnd })
      currentLine = lineEnd
      usedBytes += sepBytes + Buffer.byteLength(block, 'utf8')
      if (blockTruncated) {
        break
      }
    }
    if (extractedChars === 0) {
      throw new Error(
        `PDF contains no extractable text layer across ${totalPages} page(s) (scanned or image-only PDF). Run OCR before extracting.`
      )
    }
    return { text: blocks.join('\n\n'), pages: totalPages, pageLineRanges, truncated }
  } finally {
    await task.destroy().catch(() => undefined)
  }
}
