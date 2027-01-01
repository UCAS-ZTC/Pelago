import { app, BrowserWindow, session } from 'electron'
import { writeFile, unlink } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { inlinePdfExportImages } from './html-to-pdf-images'

export class ExportTimeoutError extends Error {
  constructor(message = 'Export timed out') {
    super(message)
    this.name = 'ExportTimeoutError'
  }
}

const EXPORT_TIMEOUT_MS = 60_000
export const PDF_EXPORT_CSP =
  "default-src 'none'; script-src 'none'; object-src 'none'; frame-src 'none'; connect-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"

function normalizeFilePath(filePath: string): string {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function isAllowedPdfExportRequestUrl(
  rawUrl: string,
  tempHtmlPath: string,
  resourceType?: string
): boolean {
  if (!rawUrl) {
    return false
  }
  if (/^data:/i.test(rawUrl)) {
    return true
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (parsed.protocol !== 'file:') {
    return false
  }
  if (resourceType !== undefined && resourceType !== 'mainFrame') {
    return false
  }
  try {
    return normalizeFilePath(fileURLToPath(parsed)) === normalizeFilePath(tempHtmlPath)
  } catch {
    return false
  }
}

export async function htmlToPdf(html: string, signal?: AbortSignal): Promise<Buffer> {
  signal?.throwIfAborted()
  const preparedHtml = await inlinePdfExportImages(html, signal)
  signal?.throwIfAborted()
  const tempDir = app.getPath('temp')
  const tempPath = path.join(tempDir, `orca-export-${randomUUID()}.html`)

  // Exclusive creation prevents writing through pre-seated symlinks; EEXIST paths belong to someone else.
  try {
    await writeFile(tempPath, preparedHtml, {
      encoding: 'utf-8',
      flag: 'wx',
      ...(signal ? { signal } : {})
    })
  } catch (error) {
    if (isAlreadyExists(error)) {
      throw error
    }
    await removeOwnTempDocument(tempPath)
    throw error
  }

  // Ephemeral, non-persistent memory session completely isolated from defaultSession cookies/cache/network.
  const partition = `pdf-export-${randomUUID()}`
  const exportSession = session.fromPartition(partition, { cache: false })
  exportSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  exportSession.setPermissionCheckHandler(() => false)
  exportSession.setDevicePermissionHandler?.(() => false)
  const onWillDownload = (event: Electron.Event, item: Electron.DownloadItem): void => {
    event.preventDefault()
    item.cancel()
  }
  exportSession.on('will-download', onWillDownload)
  exportSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = isAllowedPdfExportRequestUrl(details.url, tempPath, details.resourceType)
    callback({ cancel: !allowed })
  })
  exportSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [PDF_EXPORT_CSP]
      }
    })
  })

  try {
    signal?.throwIfAborted()
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        nodeIntegrationInWorker: false,
        webviewTag: false,
        navigateOnDragDrop: false,
        disableDialogs: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        plugins: false,
        javascript: false
      }
    })

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-prevent-unload', (e) => e.preventDefault())
    win.webContents.on('will-navigate', (e, url) => {
      if (!isAllowedPdfExportRequestUrl(url, tempPath, 'mainFrame')) {
        e.preventDefault()
      }
    })
    win.webContents.on('will-redirect', (details) => {
      details.preventDefault()
    })
    win.webContents.on('will-frame-navigate', (details) => {
      if (!isAllowedPdfExportRequestUrl(details.url, tempPath, 'mainFrame')) {
        details.preventDefault()
      }
    })

    let timer: NodeJS.Timeout | undefined
    let removeAbortListener: (() => void) | undefined
    let removeLoadListeners: (() => void) | undefined

    try {
      const abortPromise = new Promise<never>((_resolve, reject) => {
        if (!signal) {
          return
        }
        const abort = (): void => reject(signal.reason)
        signal.addEventListener('abort', abort, { once: true })
        removeAbortListener = () => signal.removeEventListener('abort', abort)
        if (signal.aborted) {
          abort()
        }
      })
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new ExportTimeoutError()), EXPORT_TIMEOUT_MS)
        timer.unref?.()
      })

      const loadAndPrint = (async (): Promise<Buffer> => {
        signal?.throwIfAborted()
        const loadPromise = new Promise<void>((resolve, reject) => {
          const finish = (): void => resolve()
          const fail = (
            _event: Electron.Event,
            errorCode: number,
            errorDescription: string
          ): void => {
            reject(new Error(`Failed to load export document: ${errorDescription} (${errorCode})`))
          }
          win.webContents.once('did-finish-load', finish)
          win.webContents.once('did-fail-load', fail)
          removeLoadListeners = () => {
            win.webContents.removeListener('did-finish-load', finish)
            win.webContents.removeListener('did-fail-load', fail)
          }
        })

        await Promise.all([win.loadFile(tempPath), loadPromise])
        signal?.throwIfAborted()
        return win.webContents.printToPDF({
          printBackground: true,
          pageSize: 'A4',
          margins: {
            top: 0.75,
            bottom: 0.75,
            left: 0.75,
            right: 0.75
          }
        })
      })()

      return await Promise.race([loadAndPrint, timeoutPromise, abortPromise])
    } finally {
      removeAbortListener?.()
      removeLoadListeners?.()
      if (timer) {
        clearTimeout(timer)
      }
      if (!win.isDestroyed()) {
        win.destroy()
      }
    }
  } finally {
    exportSession.removeListener('will-download', onWillDownload)
    exportSession.webRequest.onBeforeRequest(null)
    exportSession.webRequest.onHeadersReceived(null)
    await Promise.allSettled([
      exportSession.clearStorageData(),
      exportSession.clearCache(),
      exportSession.clearAuthCache(),
      exportSession.closeAllConnections()
    ])
    await removeOwnTempDocument(tempPath)
  }
}

function isAlreadyExists(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'EEXIST'
}

// unlink removes the entry without following a symlink swapped in by another process.
async function removeOwnTempDocument(tempPath: string): Promise<void> {
  try {
    await unlink(tempPath)
  } catch {
    // Best-effort temp cleanup must not turn successful export into failure.
  }
}
