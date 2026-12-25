// Security tests for R1-12: htmlToPdf ephemeral session sandbox, CSP/URL lock & export:html-to-pdf IPC sender trust.
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type BeforeRequestDetails = { url: string; resourceType?: string }
type HeadersReceivedDetails = { responseHeaders?: Record<string, string[]> }

const mocks = vi.hoisted(() => {
  const captured: {
    partition: string | null
    partitionOpts: Record<string, unknown> | null
    windowOpts: Record<string, unknown> | null
    onBeforeRequest: ((details: BeforeRequestDetails, cb: (r: { cancel: boolean }) => void) => void) | null
    onHeadersReceived: ((details: HeadersReceivedDetails, cb: (r: { responseHeaders?: Record<string, string[]> }) => void) => void) | null
    windowOpenHandler: ((details: { url: string }) => { action: string }) | null
    willDownloadHandler: ((e: { preventDefault: () => void }, item: { cancel: () => void }) => void) | null
    permissionRequestHandler: ((wc: unknown, perm: string, cb: (allowed: boolean) => void) => void) | null
    wcEvents: Map<string, ((...args: unknown[]) => void)[]>
    loadedFile: string | null
    clearStorageData: ReturnType<typeof vi.fn>
    clearCache: ReturnType<typeof vi.fn>
    clearAuthCache: ReturnType<typeof vi.fn>
    closeAllConnections: ReturnType<typeof vi.fn>
    ipcHandlers: Map<string, (...args: unknown[]) => unknown>
    assertTrustedIpcSender: ReturnType<typeof vi.fn>
  } = {
    partition: null,
    partitionOpts: null,
    windowOpts: null,
    onBeforeRequest: null,
    onHeadersReceived: null,
    windowOpenHandler: null,
    willDownloadHandler: null,
    permissionRequestHandler: null,
    wcEvents: new Map(),
    loadedFile: null,
    clearStorageData: vi.fn().mockResolvedValue(undefined),
    clearCache: vi.fn().mockResolvedValue(undefined),
    clearAuthCache: vi.fn().mockResolvedValue(undefined),
    closeAllConnections: vi.fn().mockResolvedValue(undefined),
    ipcHandlers: new Map(),
    assertTrustedIpcSender: vi.fn()
  }
  return captured
})

vi.mock('electron', () => {
  class FakeBrowserWindow {
    private onceListeners = new Map<string, ((...args: unknown[]) => void)[]>()
    webContents = {
      setWindowOpenHandler: (fn: (details: { url: string }) => { action: string }) => {
        mocks.windowOpenHandler = fn
      },
      on: (event: string, fn: (...args: unknown[]) => void) => {
        const list = mocks.wcEvents.get(event) ?? []
        list.push(fn)
        mocks.wcEvents.set(event, list)
      },
      once: (event: string, fn: (...args: unknown[]) => void) => {
        const list = this.onceListeners.get(event) ?? []
        list.push(fn)
        this.onceListeners.set(event, list)
      },
      removeListener: (event: string, fn: (...args: unknown[]) => void) => {
        const list = this.onceListeners.get(event) ?? []
        this.onceListeners.set(event, list.filter((f) => f !== fn))
      },
      printToPDF: vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4\nfake-pdf\n%%EOF'))
    }
    constructor(opts: Record<string, unknown>) {
      mocks.windowOpts = opts
    }
    loadFile = vi.fn(async (filePath: string) => {
      mocks.loadedFile = filePath
      const listeners = this.onceListeners.get('did-finish-load') ?? []
      this.onceListeners.delete('did-finish-load')
      for (const fn of listeners) { fn() }
    })
    isDestroyed = () => false
    destroy = vi.fn()
  }

  return {
    app: {
      getPath: () => tmpdir()
    },
    BrowserWindow: FakeBrowserWindow,
    session: {
      fromPartition: vi.fn((partition: string, opts?: Record<string, unknown>) => {
        mocks.partition = partition
        mocks.partitionOpts = opts ?? null
        return {
          setPermissionRequestHandler: (fn: (wc: unknown, perm: string, cb: (allowed: boolean) => void) => void) => {
            mocks.permissionRequestHandler = fn
          },
          setPermissionCheckHandler: vi.fn(),
          setDevicePermissionHandler: vi.fn(),
          on: (event: string, fn: (...args: unknown[]) => void) => {
            if (event === 'will-download') {
              mocks.willDownloadHandler = fn as typeof mocks.willDownloadHandler
            }
          },
          removeListener: vi.fn(),
          webRequest: {
            onBeforeRequest: (fn: typeof mocks.onBeforeRequest) => {
              if (fn) { mocks.onBeforeRequest = fn }
            },
            onHeadersReceived: (fn: typeof mocks.onHeadersReceived) => {
              if (fn) { mocks.onHeadersReceived = fn }
            }
          },
          clearStorageData: mocks.clearStorageData,
          clearCache: mocks.clearCache,
          clearAuthCache: mocks.clearAuthCache,
          closeAllConnections: mocks.closeAllConnections
        }
      })
    },
    ipcMain: {
      removeHandler: vi.fn(),
      handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
        mocks.ipcHandlers.set(channel, handler)
      })
    },
    dialog: {
      showSaveDialog: vi.fn().mockResolvedValue({ canceled: true })
    }
  }
})

vi.mock('../ipc/renderer-requests/main-renderer-sender-trust', () => ({
  assertTrustedIpcSender: (...args: unknown[]) => (mocks.assertTrustedIpcSender as (...a: unknown[]) => unknown)(...args)
}))

import { htmlToPdf, isAllowedPdfExportRequestUrl, PDF_EXPORT_CSP } from './html-to-pdf'
import { registerExportHandlers } from '../ipc/export'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.partition = null
  mocks.partitionOpts = null
  mocks.windowOpts = null
  mocks.onBeforeRequest = null
  mocks.onHeadersReceived = null
  mocks.windowOpenHandler = null
  mocks.willDownloadHandler = null
  mocks.permissionRequestHandler = null
  mocks.wcEvents.clear()
  mocks.loadedFile = null
  mocks.ipcHandlers.clear()
  mocks.assertTrustedIpcSender.mockReturnValue('main')
})

describe('R1-12 htmlToPdf zero-trust sandbox & export:html-to-pdf IPC sender trust', () => {
  it('allows ONLY exact temp HTML mainFrame file URL and data: URIs while blocking http/https/ws/blob/other file URLs', () => {
    const tempPath = process.platform === 'win32' ? 'C:\\Temp\\orca-pdf-1.html' : '/tmp/orca-pdf-1.html'
    const tempUrl = pathToFileURL(tempPath).href

    expect(isAllowedPdfExportRequestUrl(tempUrl, tempPath, 'mainFrame')).toBe(true)
    expect(isAllowedPdfExportRequestUrl('data:image/png;base64,iVBORw0KGgo=', tempPath, 'image')).toBe(true)
    expect(isAllowedPdfExportRequestUrl('data:font/woff2;base64,AAAA', tempPath, 'font')).toBe(true)

    // Blocked external, loopback SSRF, arbitrary local file, script/frame/subframe escapes:
    expect(isAllowedPdfExportRequestUrl(tempUrl, tempPath, 'subFrame')).toBe(false)
    expect(isAllowedPdfExportRequestUrl('http://127.0.0.1:18790/probe', tempPath, 'image')).toBe(false)
    expect(isAllowedPdfExportRequestUrl('https://tracker.example/pixel.png', tempPath, 'image')).toBe(false)
    expect(isAllowedPdfExportRequestUrl('ws://127.0.0.1:9222/', tempPath, 'webSocket')).toBe(false)
    expect(isAllowedPdfExportRequestUrl('blob:null/123', tempPath, 'image')).toBe(false)
    expect(isAllowedPdfExportRequestUrl(pathToFileURL(process.platform === 'win32' ? 'C:\\Users\\secret.png' : '/etc/passwd').href, tempPath, 'image')).toBe(false)
  })

  it('creates an ephemeral non-persistent session with javascript:false, enforces CSP + URL blocking + popup/nav/download deny, and clears session state', async () => {
    const pdfBytes = await htmlToPdf(
      '<html><body><img src="http://127.0.0.1:18790/probe"><img src="data:image/png;base64,AAAA"><script>window.open("https://evil.example")</script></body></html>'
    )
    expect(pdfBytes.toString('utf8')).toContain('%PDF-1.4')

    // Ephemeral in-memory partition (NOT defaultSession, NOT persist:*) and javascript: false!
    expect(mocks.partition).toMatch(/^pdf-export-/)
    expect(mocks.partitionOpts).toEqual({ cache: false })
    const webPrefs = mocks.windowOpts?.webPreferences as Record<string, unknown>
    expect(webPrefs.partition).toBe(mocks.partition)
    expect(webPrefs.javascript).toBe(false)
    expect(webPrefs.sandbox).toBe(true)
    expect(webPrefs.contextIsolation).toBe(true)
    expect(webPrefs.disableDialogs).toBe(true)

    // Verify onBeforeRequest blocks http/https/other file while allowing data: and temp HTML.
    let cancelledHttp = false
    mocks.onBeforeRequest?.({ url: 'http://127.0.0.1:18790/probe', resourceType: 'image' }, (r) => { cancelledHttp = r.cancel })
    expect(cancelledHttp).toBe(true)

    let cancelledData = true
    mocks.onBeforeRequest?.({ url: 'data:image/png;base64,AAAA', resourceType: 'image' }, (r) => { cancelledData = r.cancel })
    expect(cancelledData).toBe(false)

    // Verify CSP header injection.
    let injectedCsp: string[] | undefined
    mocks.onHeadersReceived?.({ responseHeaders: { 'Content-Type': ['text/html'] } }, (r) => {
      injectedCsp = r.responseHeaders?.['Content-Security-Policy']
    })
    expect(injectedCsp).toEqual([PDF_EXPORT_CSP])
    expect(PDF_EXPORT_CSP).toContain("script-src 'none'")
    expect(PDF_EXPORT_CSP).toContain('img-src data:')
    expect(PDF_EXPORT_CSP).toContain('font-src data:')

    // Verify popup, navigation, download, and permission denials.
    expect(mocks.windowOpenHandler?.({ url: 'https://evil.example' })).toEqual({ action: 'deny' })
    const navPrevent = vi.fn()
    mocks.wcEvents.get('will-navigate')?.[0]?.({ preventDefault: navPrevent })
    expect(navPrevent).toHaveBeenCalledTimes(1)
    const dlPrevent = vi.fn()
    const dlCancel = vi.fn()
    mocks.willDownloadHandler?.({ preventDefault: dlPrevent }, { cancel: dlCancel })
    expect(dlPrevent).toHaveBeenCalledTimes(1)
    expect(dlCancel).toHaveBeenCalledTimes(1)
    let permAllowed = true
    mocks.permissionRequestHandler?.({}, 'notifications', (v) => { permAllowed = v })
    expect(permAllowed).toBe(false)

    // Verify ephemeral session cleanup ran.
    expect(mocks.clearStorageData).toHaveBeenCalledTimes(1)
    expect(mocks.clearCache).toHaveBeenCalledTimes(1)
    expect(mocks.closeAllConnections).toHaveBeenCalledTimes(1)
  })

  it('rejects untrusted IPC senders and oversized (>10 MiB) HTML in export:html-to-pdf', async () => {
    registerExportHandlers()
    const handler = mocks.ipcHandlers.get('export:html-to-pdf')
    expect(handler).toBeDefined()

    // 1) Untrusted webContents / subframe rejected before touching htmlToPdf.
    mocks.assertTrustedIpcSender.mockImplementationOnce(() => {
      throw new Error('Unauthorized IPC sender for export:html-to-pdf (requires main-only trusted main frame).')
    })
    await expect(handler!({}, { html: '<p>hi</p>', title: 'a' })).rejects.toThrow(/Unauthorized IPC sender/)
    expect(mocks.partition).toBeNull()

    // 2) Oversized HTML (> 10 MiB) rejected cleanly before creating export window.
    const hugeHtml = 'a'.repeat(10 * 1024 * 1024 + 64)
    const bigResult = await handler!({}, { html: hugeHtml, title: 'big' })
    expect(bigResult).toMatchObject({ success: false, error: expect.stringMatching(/10 MiB/i) })
    expect(mocks.partition).toBeNull()
  })
})
