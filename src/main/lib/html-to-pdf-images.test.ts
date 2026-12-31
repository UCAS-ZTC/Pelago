// Regression tests for D077:
// htmlToPdf pre-fetches public http(s) <img> URLs in main process with SSRF precheck on every hop
// to inline as data: URIs (keeping PDF_EXPORT_CSP and javascript:false intact), while replacing
// SSRF-blocked or unreachable images with visible inline placeholders.
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  writtenHtml: null as string | null,
  httpFetch: vi.fn(),
  ssrfPrecheck: vi.fn()
}))

vi.mock('electron', () => {
  class FakeBrowserWindow {
    private onceListeners = new Map<string, ((...args: unknown[]) => void)[]>()
    webContents = {
      setWindowOpenHandler: () => {},
      on: () => {},
      once: (event: string, fn: (...args: unknown[]) => void) => {
        const list = this.onceListeners.get(event) ?? []
        list.push(fn)
        this.onceListeners.set(event, list)
      },
      removeListener: () => {},
      printToPDF: vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4\nok\n%%EOF'))
    }
    loadFile = vi.fn(async (filePath: string) => {
      mocks.writtenHtml = readFileSync(filePath, 'utf8')
      const listeners = this.onceListeners.get('did-finish-load') ?? []
      this.onceListeners.delete('did-finish-load')
      for (const fn of listeners) {
        fn()
      }
    })
    isDestroyed = () => false
    destroy = vi.fn()
  }
  return {
    app: { getPath: () => tmpdir() },
    BrowserWindow: FakeBrowserWindow,
    session: {
      fromPartition: () => ({
        setPermissionRequestHandler: () => {},
        setPermissionCheckHandler: () => {},
        setDevicePermissionHandler: () => {},
        on: () => {},
        removeListener: () => {},
        webRequest: { onBeforeRequest: () => {}, onHeadersReceived: () => {} },
        clearStorageData: async () => {},
        clearCache: async () => {},
        clearAuthCache: async () => {},
        closeAllConnections: async () => {}
      })
    }
  }
})

vi.mock('../network/http-client', () => ({
  getMainHttpClient: () => ({
    fetch: (...args: unknown[]) => mocks.httpFetch(...args)
  })
}))

vi.mock('../security/proxied-url-ssrf-precheck', () => ({
  assertProxiedUrlSsrfPrecheck: (...args: unknown[]) => mocks.ssrfPrecheck(...args)
}))

import { htmlToPdf } from './html-to-pdf'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.writtenHtml = null
  mocks.ssrfPrecheck.mockImplementation(async (rawUrl: string) => {
    const parsed = new URL(rawUrl)
    if (
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '169.254.169.254'
    ) {
      throw new Error(`Blocked private/loopback host: ${parsed.hostname}`)
    }
    return { url: parsed, isLoopback: false }
  })
})

describe('htmlToPdf main-process image inlining, SSRF blocking, and visible placeholders (D077)', () => {
  it('inlines public https images as data: URIs and renders visible placeholders for SSRF-blocked, redirect-blocked, and unreachable images', async () => {
    mocks.httpFetch.mockImplementation(async (url: string) => {
      if (url === 'https://cdn.example.com/photo.png') {
        return new Response(TINY_PNG, {
          status: 200,
          headers: { 'content-type': 'image/png' }
        })
      }
      if (url === 'https://public.example.com/redir-to-local') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1:8080/internal.png' }
        })
      }
      if (url === 'https://cdn.example.com/missing.png') {
        return new Response('Not Found', { status: 404 })
      }
      throw new Error(`Unexpected fetch to ${url}`)
    })

    const html = [
      '<html><body>',
      '<img src="https://cdn.example.com/photo.png" alt="Public photo">',
      '<img src="http://127.0.0.1:8080/secret.png" alt="Loopback secret">',
      '<img src="https://public.example.com/redir-to-local" alt="Redirect secret">',
      '<img src="https://cdn.example.com/missing.png" alt="Missing chart">',
      '</body></html>'
    ].join('\n')

    await htmlToPdf(html)

    expect(mocks.writtenHtml).not.toBeNull()
    const rendered = mocks.writtenHtml!

    // 1. Public image was pre-fetched and inlined as a data: URI.
    expect(rendered).toContain(`data:image/png;base64,${TINY_PNG.toString('base64')}`)
    expect(rendered).not.toContain('https://cdn.example.com/photo.png')

    // 2. Direct loopback and redirect-to-loopback images were NEVER fetched from 127.0.0.1
    //    and were replaced by visible placeholders (no broken raw <img> left behind).
    const fetchedUrls = mocks.httpFetch.mock.calls.map((c) => String(c[0]))
    expect(fetchedUrls.some((u) => u.includes('127.0.0.1'))).toBe(false)
    expect(rendered).not.toContain('http://127.0.0.1:8080/secret.png')
    expect(rendered).not.toContain('https://public.example.com/redir-to-local')
    expect(rendered).toContain('Loopback secret')
    expect(rendered).toContain('Redirect secret')

    // 3. Unreachable 404 image was also replaced with a visible placeholder containing its alt text.
    expect(rendered).not.toContain('https://cdn.example.com/missing.png')
    expect(rendered).toContain('Missing chart')
  })
})
