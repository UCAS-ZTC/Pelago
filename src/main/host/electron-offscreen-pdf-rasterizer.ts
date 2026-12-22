// Sandboxed, zero-network offscreen Electron PDF page rasterizer for scanned PDF Vision OCR fallback.
import { randomBytes } from 'node:crypto'
import { app, BrowserWindow, session } from 'electron'
import {
  PELAGO_PDF_OCR_MAX_EDGE_PX,
  PELAGO_PDF_OCR_MAX_IMAGE_BYTES,
  PELAGO_PDF_OCR_MAX_PAGES,
  PELAGO_PDF_OCR_TIMEOUT_MS,
  type PdfRasterizeRequest,
  type PdfRasterizeResult,
  type PdfRasterizedPage
} from '../pelago-grounding/pelago-pdf-rasterizer'
import { PELAGO_PDF_RASTER_SCHEME } from '../startup/chromium-policy/privileged-custom-schemes'
import {
  createPdfRasterProtocolHandler,
  resolvePdfRasterAssetRoots
} from './electron-offscreen-pdf-rasterizer-helpers'
import {
  raceRenderWithDeadline,
  wipeRenderSessionState
} from './electron-offscreen-web-render-helpers'

const RASTER_PARTITION = 'pelago-pdf-raster-slot-0'
const MAX_QUEUED_RASTER_JOBS = 4
const RASTER_ABORT_MSG = 'PDF page rasterization aborted.'

type Waiter = { resolve: () => void; reject: (err: Error) => void }
let rasterBusy = false
const rasterWaiters: Waiter[] = []

async function acquireRasterSlot(deadline: number, signal?: AbortSignal): Promise<() => void> {
  if (signal?.aborted) { throw new Error(RASTER_ABORT_MSG) }
  if (Date.now() >= deadline) { throw new Error('Offscreen PDF rasterizer timed out waiting for slot.') }
  if (!rasterBusy) {
    rasterBusy = true
  } else {
    if (rasterWaiters.length >= MAX_QUEUED_RASTER_JOBS) {
      throw new Error('Offscreen PDF rasterizer queue is full; please retry shortly.')
    }
    await new Promise<void>((resolve, reject) => {
      const remaining = Math.max(1, deadline - Date.now())
      let settled = false
      const waiter: Waiter = {
        resolve: () => {
          if (settled) { return }
          settled = true
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          resolve()
        },
        reject: (err) => {
          if (settled) { return }
          settled = true
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          reject(err)
        }
      }
      const removeWaiter = () => {
        const idx = rasterWaiters.indexOf(waiter)
        if (idx !== -1) { rasterWaiters.splice(idx, 1) }
      }
      const onAbort = () => { removeWaiter(); waiter.reject(new Error(RASTER_ABORT_MSG)) }
      const timer = setTimeout(() => {
        removeWaiter()
        waiter.reject(new Error('Offscreen PDF rasterizer timed out waiting for slot.'))
      }, remaining)
      timer.unref?.()
      signal?.addEventListener('abort', onAbort, { once: true })
      rasterWaiters.push(waiter)
    })
  }
  let released = false
  return () => {
    if (released) { return }
    released = true
    const next = rasterWaiters.shift()
    if (next) {
      next.resolve()
    } else {
      rasterBusy = false
    }
  }
}

function validateRasterPayload(raw: unknown): PdfRasterizeResult {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'PDF rasterizer returned an empty result.' }
  }
  const rec = raw as { ok?: unknown; totalPages?: unknown; pages?: unknown }
  if (rec.ok !== true || typeof rec.totalPages !== 'number' || !Array.isArray(rec.pages)) {
    return { ok: false, error: 'PDF rasterizer returned a malformed payload.' }
  }
  const validPages: PdfRasterizedPage[] = []
  for (const item of rec.pages) {
    if (!item || typeof item !== 'object') { continue }
    const p = item as Record<string, unknown>
    if (
      typeof p.pageNumber === 'number' &&
      Number.isInteger(p.pageNumber) &&
      p.pageNumber >= 1 &&
      (p.mediaType === 'image/jpeg' || p.mediaType === 'image/png') &&
      typeof p.dataBase64 === 'string' &&
      p.dataBase64.length > 0 &&
      Math.ceil((p.dataBase64.length * 3) / 4) <= PELAGO_PDF_OCR_MAX_IMAGE_BYTES &&
      typeof p.width === 'number' &&
      Number.isInteger(p.width) &&
      p.width >= 1 &&
      p.width <= PELAGO_PDF_OCR_MAX_EDGE_PX &&
      typeof p.height === 'number' &&
      Number.isInteger(p.height) &&
      p.height >= 1 &&
      p.height <= PELAGO_PDF_OCR_MAX_EDGE_PX
    ) {
      validPages.push({
        pageNumber: p.pageNumber,
        mediaType: p.mediaType,
        dataBase64: p.dataBase64,
        width: p.width,
        height: p.height
      })
    }
  }
  return { ok: true, totalPages: rec.totalPages, pages: validPages }
}

async function runSinglePdfRasterJob(
  req: PdfRasterizeRequest,
  deadline: number,
  timeoutMs: number
): Promise<PdfRasterizeResult> {
  if (!app.isReady()) {
    return { ok: false, unavailable: true, error: 'Offscreen PDF rasterizer is not ready yet.' }
  }
  const roots = await resolvePdfRasterAssetRoots()
  if (!roots) {
    return { ok: false, unavailable: true, error: 'Bundled PDF.js runtime assets were not found.' }
  }
  const cleanPages = [...new Set(req.pageNumbers)]
    .filter((n) => Number.isInteger(n) && n >= 1)
    .toSorted((a, b) => a - b)
    .slice(0, PELAGO_PDF_OCR_MAX_PAGES)
  if (cleanPages.length === 0) {
    return { ok: false, error: 'No valid PDF page numbers requested for rasterization.' }
  }
  const nonce = randomBytes(16).toString('hex')
  let ses: Electron.Session | null = null
  let win: BrowserWindow | null = null
  const onWillDownload = (_e: Electron.Event, item: Electron.DownloadItem) => item.cancel()

  try {
    ses = session.fromPartition(RASTER_PARTITION, { cache: false })
    await wipeRenderSessionState(ses)
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
    ses.setPermissionCheckHandler(() => false)
    ses.setDevicePermissionHandler(() => false)
    ses.on('will-download', onWillDownload)
    if (ses.protocol.isProtocolHandled(PELAGO_PDF_RASTER_SCHEME)) {
      try { ses.protocol.unhandle(PELAGO_PDF_RASTER_SCHEME) } catch { /* ignore */ }
    }
    ses.protocol.handle(
      PELAGO_PDF_RASTER_SCHEME,
      createPdfRasterProtocolHandler({ roots, pdfBytes: req.data, nonce })
    )
    ses.webRequest.onBeforeRequest((details, callback) => {
      const allowed =
        details.url === 'about:blank' ||
        details.url.startsWith(`${PELAGO_PDF_RASTER_SCHEME}://app/`) ||
        details.url.startsWith(`blob:${PELAGO_PDF_RASTER_SCHEME}://app/`)
      callback({ cancel: !allowed })
    })

    win = new BrowserWindow({
      show: false,
      width: 1200,
      height: 1600,
      paintWhenInitiallyHidden: false,
      webPreferences: {
        offscreen: true,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        plugins: false,
        webgl: false,
        partition: RASTER_PARTITION
      }
    })
    const wc = win.webContents
    wc.stopPainting()
    wc.setAudioMuted(true)
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-prevent-unload', (e) => e.preventDefault())
    wc.on('login', (e) => e.preventDefault())
    wc.on('select-client-certificate', (e) => e.preventDefault())
    wc.on('will-attach-webview', (e) => e.preventDefault())
    const guardUrl = (e: Electron.Event, url: string) => {
      if (!url.startsWith(`${PELAGO_PDF_RASTER_SCHEME}://app/`)) { e.preventDefault() }
    }
    wc.on('will-navigate', guardUrl)
    wc.on('will-redirect', guardUrl)
    wc.on('will-frame-navigate', (details) => {
      if (details.url !== 'about:blank' && !details.url.startsWith(`${PELAGO_PDF_RASTER_SCHEME}://app/`)) {
        details.preventDefault()
      }
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Electron WebContents internal dialog event matches browser-javascript-dialogs.ts.
    const wcEvents = wc as unknown as NodeJS.EventEmitter
    wcEvents.removeAllListeners('-run-dialog')
    wcEvents.on('-run-dialog', (_info: unknown, cb: (ok: boolean, text: string) => void) => cb(false, ''))

    const crashedPromise = new Promise<never>((_resolve, reject) => {
      wc.once('render-process-gone', (_e, details) => {
        reject(new Error(`Offscreen PDF rasterizer crashed (${details.reason}).`))
      })
    })
    crashedPromise.catch(() => undefined)

    await raceRenderWithDeadline(
      win.loadURL(`${PELAGO_PDF_RASTER_SCHEME}://app/harness.html`),
      deadline,
      req.signal,
      crashedPromise,
      `Offscreen PDF rasterizer timed out after ${timeoutMs}ms.`,
      RASTER_ABORT_MSG
    )
    const argsJson = JSON.stringify({
      nonce,
      pageNumbers: cleanPages,
      maxEdgePx: req.maxEdgePx ?? PELAGO_PDF_OCR_MAX_EDGE_PX,
      jpegQuality: req.jpegQuality ?? 0.85
    })
    const rawResult = await raceRenderWithDeadline(
      wc.executeJavaScript(
        `(() => {
          const waitReady = async () => {
            const start = Date.now();
            while (!window.__pelagoRasterReady && Date.now() - start < 8000) {
              await new Promise((r) => setTimeout(r, 25));
            }
            if (typeof window.__pelagoRasterizePdf !== 'function') {
              throw new Error('PDF rasterizer module failed to initialize.');
            }
            return window.__pelagoRasterizePdf(${argsJson});
          };
          return waitReady();
        })()`,
        false
      ),
      deadline,
      req.signal,
      crashedPromise,
      `Offscreen PDF rasterizer timed out after ${timeoutMs}ms.`,
      RASTER_ABORT_MSG
    )
    return validateRasterPayload(rawResult)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    if (win && !win.isDestroyed()) {
      try { win.destroy() } catch { /* ignore */ }
    }
    if (ses) {
      try { ses.webRequest.onBeforeRequest(null) } catch { /* ignore */ }
      try { ses.removeListener('will-download', onWillDownload) } catch { /* ignore */ }
      try { ses.protocol.unhandle(PELAGO_PDF_RASTER_SCHEME) } catch { /* ignore */ }
      await wipeRenderSessionState(ses).catch(() => undefined)
    }
  }
}

/** Rasterizes scanned PDF pages in an isolated, zero-network offscreen Electron window. */
export async function rasterizePdfPagesWithElectron(
  req: PdfRasterizeRequest
): Promise<PdfRasterizeResult> {
  const timeoutMs = Math.max(5_000, Math.min(90_000, req.timeoutMs ?? PELAGO_PDF_OCR_TIMEOUT_MS))
  const deadline = Date.now() + timeoutMs
  let release: (() => void) | null = null
  try {
    release = await acquireRasterSlot(deadline, req.signal)
    return await runSinglePdfRasterJob(req, deadline, timeoutMs)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : RASTER_ABORT_MSG }
  } finally {
    release?.()
  }
}
