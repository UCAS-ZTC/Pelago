// Asset resolution, hardened protocol handler, and external-module harness for offscreen PDF rasterization.
import { access, readFile, realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { buildPdfJsAssetCandidateRoots } from '../google/google-pdf-asset-paths'
import {
  PELAGO_PDF_OCR_MAX_EDGE_PX,
  PELAGO_PDF_OCR_MAX_IMAGE_BYTES,
  PELAGO_PDF_OCR_MAX_PAGES
} from '../pelago-grounding/pelago-pdf-rasterizer'
import { PELAGO_PDF_RASTER_SCHEME } from '../startup/chromium-policy/privileged-custom-schemes'

export type PdfRasterAssetRoots = {
  pdfJsDir: string
  cmapsDir?: string
  standardFontsDir?: string
  wasmDir?: string
}

const MAX_CANVAS_PIXELS = 4_000_000
const MAX_PDF_IMAGE_PIXELS = 16_777_216

const ALLOWED_EXT_BY_PREFIX: Readonly<Record<string, ReadonlySet<string>>> = {
  cmaps: new Set(['.bcmap']),
  standard_fonts: new Set(['.pfb', '.ttf', '.otf']),
  wasm: new Set(['.wasm'])
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf'
}

const STRICT_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' data: blob:; style-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none';"

export const PDF_RASTER_HARNESS_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Pelago PDF Rasterizer</title></head>
<body><script type="module" src="/harness.mjs"></script></body>
</html>`

export const PDF_RASTER_HARNESS_SCRIPT = `import * as pdfjsLib from '/pdfjs/pdf.min.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
window.__pelagoRasterizePdf = async (opts) => {
  const docTask = pdfjsLib.getDocument({
    url: '/active.pdf?t=' + encodeURIComponent(opts.nonce),
    cMapUrl: '/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/standard_fonts/',
    wasmUrl: '/wasm/',
    useSystemFonts: false,
    isEvalSupported: false,
    enableXfa: false,
    disableRange: true,
    disableStream: true,
    disableAutoFetch: true,
    maxImageSize: ${MAX_PDF_IMAGE_PIXELS},
    verbosity: 0
  });
  try {
    const doc = await docTask.promise;
    const totalPages = doc.numPages;
    const requested = Array.isArray(opts.pageNumbers) ? opts.pageNumbers : [];
    const uniquePages = [...new Set(requested)]
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= totalPages)
      .slice(0, ${PELAGO_PDF_OCR_MAX_PAGES});
    const maxEdge = Math.max(400, Math.min(${PELAGO_PDF_OCR_MAX_EDGE_PX}, Number(opts.maxEdgePx) || ${PELAGO_PDF_OCR_MAX_EDGE_PX}));
    const quality = Math.max(0.5, Math.min(0.95, Number(opts.jpegQuality) || 0.85));
    const pages = [];
    for (const pageNumber of uniquePages) {
      const page = await doc.getPage(pageNumber);
      const canvas = document.createElement('canvas');
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        if (!Number.isFinite(baseViewport.width) || !Number.isFinite(baseViewport.height) || baseViewport.width <= 0 || baseViewport.height <= 0) {
          continue;
        }
        const longEdge = Math.max(baseViewport.width, baseViewport.height);
        let scale = Math.min(2.5, maxEdge / longEdge);
        if (!Number.isFinite(scale) || scale <= 0) { continue; }
        let viewport = page.getViewport({ scale });
        const pixelCount = viewport.width * viewport.height;
        if (pixelCount > ${MAX_CANVAS_PIXELS}) {
          scale *= Math.sqrt(${MAX_CANVAS_PIXELS} / pixelCount);
          viewport = page.getViewport({ scale });
        }
        canvas.width = Math.min(maxEdge, Math.max(1, Math.round(viewport.width)));
        canvas.height = Math.min(maxEdge, Math.max(1, Math.round(viewport.height)));
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) { throw new Error('2D canvas unavailable'); }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        let b64 = '';
        for (const q of [quality, 0.65, 0.45]) {
          const dataUrl = canvas.toDataURL('image/jpeg', q);
          b64 = dataUrl.split(',', 2)[1] || '';
          if (Math.ceil((b64.length * 3) / 4) <= ${PELAGO_PDF_OCR_MAX_IMAGE_BYTES}) { break; }
        }
        if (b64 && Math.ceil((b64.length * 3) / 4) <= ${PELAGO_PDF_OCR_MAX_IMAGE_BYTES}) {
          pages.push({
            pageNumber,
            mediaType: 'image/jpeg',
            dataBase64: b64,
            width: canvas.width,
            height: canvas.height
          });
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    }
    return { ok: true, totalPages, pages };
  } finally {
    await docTask.destroy().catch(() => {});
  }
};
window.__pelagoRasterReady = true;`

const existsPath = (p: string): Promise<boolean> => access(p).then(() => true, () => false)

let cachedRoots: PdfRasterAssetRoots | null = null
let inflightRootsPromise: Promise<PdfRasterAssetRoots | null> | null = null

export async function resolvePdfRasterAssetRoots(): Promise<PdfRasterAssetRoots | null> {
  if (cachedRoots) {
    return cachedRoots
  }
  if (!inflightRootsPromise) {
    inflightRootsPromise = (async () => {
      let pkgDir: string | null = null
      try {
        const req = createRequire(import.meta.url)
        pkgDir = dirname(req.resolve('pdfjs-dist/package.json'))
      } catch {
        pkgDir = null
      }
      const candidates = buildPdfJsAssetCandidateRoots({ pkgDir })
      let pdfJsDir: string | undefined
      let cmapsDir: string | undefined
      let standardFontsDir: string | undefined
      let wasmDir: string | undefined
      for (const root of candidates) {
        if (!pdfJsDir) {
          const bundled = join(root, 'pdfjs')
          const pkgBuild = join(root, 'build')
          if (await existsPath(join(bundled, 'pdf.min.mjs'))) {
            pdfJsDir = await realpath(bundled).catch(() => bundled)
          } else if (await existsPath(join(pkgBuild, 'pdf.min.mjs'))) {
            pdfJsDir = await realpath(pkgBuild).catch(() => pkgBuild)
          }
        }
        if (!cmapsDir && (await existsPath(join(root, 'cmaps')))) {
          const d = join(root, 'cmaps')
          cmapsDir = await realpath(d).catch(() => d)
        }
        if (!standardFontsDir && (await existsPath(join(root, 'standard_fonts')))) {
          const d = join(root, 'standard_fonts')
          standardFontsDir = await realpath(d).catch(() => d)
        }
        if (!wasmDir && (await existsPath(join(root, 'wasm')))) {
          const d = join(root, 'wasm')
          wasmDir = await realpath(d).catch(() => d)
        }
        if (pdfJsDir && cmapsDir && standardFontsDir && wasmDir) { break }
      }
      const result = pdfJsDir ? { pdfJsDir, cmapsDir, standardFontsDir, wasmDir } : null
      if (result) { cachedRoots = result }
      return result
    })().finally(() => {
      inflightRootsPromise = null
    })
  }
  return inflightRootsPromise
}

async function safeResolveRealWithin(
  baseDir: string | undefined,
  segments: readonly string[],
  allowedExts?: ReadonlySet<string>
): Promise<string | null> {
  if (!baseDir || segments.length === 0) { return null }
  if (
    segments.some(
      (s) => !s || s === '.' || s === '..' || s.includes('\\') || s.includes('\0') || s.includes(':')
    )
  ) {
    return null
  }
  const baseReal = resolve(baseDir)
  const candidate = resolve(baseReal, ...segments)
  const rel = relative(baseReal, candidate)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) { return null }
  const ext = extname(candidate).toLowerCase()
  if (allowedExts && !allowedExts.has(ext)) { return null }
  try {
    const fileReal = await realpath(candidate)
    const realRel = relative(baseReal, fileReal)
    if (!realRel || realRel.startsWith('..') || isAbsolute(realRel)) { return null }
    return fileReal
  } catch {
    return null
  }
}

export function createPdfRasterProtocolHandler(args: {
  roots: PdfRasterAssetRoots
  pdfBytes: Uint8Array
  nonce: string
}): (request: Request) => Promise<Response> {
  const { roots, pdfBytes, nonce } = args
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405 })
    }
    let parsed: URL
    try {
      parsed = new URL(request.url)
    } catch {
      return new Response('Bad Request', { status: 400 })
    }
    if (parsed.protocol !== `${PELAGO_PDF_RASTER_SCHEME}:` || parsed.hostname !== 'app') {
      return new Response('Forbidden', { status: 403 })
    }
    if (parsed.pathname === '/harness.html') {
      return new Response(PDF_RASTER_HARNESS_HTML, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': STRICT_CSP }
      })
    }
    if (parsed.pathname === '/harness.mjs') {
      return new Response(PDF_RASTER_HARNESS_SCRIPT, {
        status: 200,
        headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }
      })
    }
    if (parsed.pathname === '/active.pdf') {
      if (parsed.searchParams.get('t') !== nonce) {
        return new Response('Forbidden', { status: 403 })
      }
      return new Response(new Uint8Array(pdfBytes), {
        status: 200,
        headers: { 'content-type': 'application/pdf', 'cache-control': 'no-store' }
      })
    }
    let decodedPath: string
    try {
      decodedPath = decodeURIComponent(parsed.pathname)
    } catch {
      return new Response('Bad Request', { status: 400 })
    }
    const parts = decodedPath.split('/').filter(Boolean)
    const prefix = parts[0]
    const rest = parts.slice(1)
    let filePath: string | null = null
    if (prefix === 'pdfjs' && rest.length === 1 && (rest[0] === 'pdf.min.mjs' || rest[0] === 'pdf.worker.min.mjs')) {
      filePath = await safeResolveRealWithin(roots.pdfJsDir, rest)
    } else if (prefix === 'cmaps') {
      filePath = await safeResolveRealWithin(roots.cmapsDir, rest, ALLOWED_EXT_BY_PREFIX.cmaps)
    } else if (prefix === 'standard_fonts') {
      filePath = await safeResolveRealWithin(roots.standardFontsDir, rest, ALLOWED_EXT_BY_PREFIX.standard_fonts)
    } else if (prefix === 'wasm') {
      filePath = await safeResolveRealWithin(roots.wasmDir, rest, ALLOWED_EXT_BY_PREFIX.wasm)
    }
    if (!filePath) {
      return new Response('Not Found', { status: 404 })
    }
    try {
      const content = await readFile(filePath)
      const mime = MIME_BY_EXT[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
      return new Response(new Uint8Array(content), {
        status: 200,
        headers: { 'content-type': mime, 'cache-control': 'no-store' }
      })
    } catch {
      return new Response('Not Found', { status: 404 })
    }
  }
}
