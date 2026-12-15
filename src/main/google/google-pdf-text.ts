// A PDF's text, extracted off-main-thread with streaming decompression-bomb caps & per-page cleanup.
import { access } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { clampUtf8TextPrefix } from '../../shared/text/utf8-byte-limits'
import type { PdfPageLineRange, PdfTextExtractOptions } from './google-pdf-text-worker-protocol'

type PdfJsAssetPaths = {
  cMapUrl?: string
  standardFontDataUrl?: string
}

let cachedAssetPathsPromise: Promise<PdfJsAssetPaths> | null = null

async function resolvePdfJsAssetPaths(): Promise<PdfJsAssetPaths> {
  if (cachedAssetPathsPromise) {
    return cachedAssetPathsPromise
  }
  cachedAssetPathsPromise = (async () => {
    try {
      const req = createRequire(import.meta.url)
      const pkgDir = dirname(req.resolve('pdfjs-dist/package.json'))
      const cmapsDir = join(pkgDir, 'cmaps')
      const fontsDir = join(pkgDir, 'standard_fonts')
      const [hasCmaps, hasFonts] = await Promise.all([
        access(cmapsDir).then(() => true, () => false),
        access(fontsDir).then(() => true, () => false)
      ])
      const toSlashDir = (dir: string) => `${dir.replace(/\\/g, '/').replace(/\/?$/, '/')}`
      return {
        ...(hasCmaps ? { cMapUrl: toSlashDir(cmapsDir) } : {}),
        ...(hasFonts ? { standardFontDataUrl: toSlashDir(fontsDir) } : {})
      }
    } catch {
      return {}
    }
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
): Promise<string> {
  const parts: string[] = []
  let collectedBytes = 0
  let itemCount = 0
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
          await reader.cancel().catch(() => undefined)
          return parts.join('')
        }
        if (item && typeof item === 'object' && 'str' in item) {
          const rec = item as { str: unknown; hasEOL?: boolean }
          const piece = `${typeof rec.str === 'string' ? rec.str : ''}${rec.hasEOL ? '\n' : ''}`
          if (piece) {
            collectedBytes += Buffer.byteLength(piece, 'utf8')
            parts.push(piece)
            if (collectedBytes >= hardByteCap) {
              await reader.cancel().catch(() => undefined)
              return parts.join('')
            }
          }
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
  return parts.join('')
}

/** Each page's text, pages separated by a marked line, with hard byte/item caps and line ranges. */
export async function pdfText(
  data: Uint8Array,
  options: PdfTextExtractOptions = {}
): Promise<{ text: string; pages: number; pageLineRanges: PdfPageLineRange[] }> {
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
    ...(assetPaths.standardFontDataUrl ? { standardFontDataUrl: assetPaths.standardFontDataUrl } : {}),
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

    for (let number = 1; number <= pageLimit; number += 1) {
      const sep = blocks.length > 0 ? '\n\n' : ''
      const sepBytes = Buffer.byteLength(sep, 'utf8')
      const remaining = maxTextBytes - usedBytes - sepBytes
      if (remaining <= 0) {
        break
      }
      const page = await doc.getPage(number)
      let rawPage = ''
      try {
        rawPage = await readPageTextBounded(page, remaining)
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
      const header = `--- ${headerPrefix} ${number} ---\n`
      const headerBytes = Buffer.byteLength(header, 'utf8')
      if (headerBytes >= remaining) {
        break
      }
      let block = `${header}${normalized}`
      const blockBytes = Buffer.byteLength(block, 'utf8')
      let truncated = false
      if (blockBytes > remaining) {
        block = clampUtf8TextPrefix(block, remaining)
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
      if (truncated) {
        break
      }
    }
    return { text: blocks.join('\n\n'), pages: totalPages, pageLineRanges }
  } finally {
    await task.destroy().catch(() => undefined)
  }
}
