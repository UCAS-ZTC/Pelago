import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { fetchLinkPreviewResource } from './link-preview-page-fetch'

describe('fetchLinkPreviewResource user agent', () => {
  let server: Server | null = null

  afterEach(() => {
    server?.closeAllConnections()
    server?.close()
    server = null
  })

  it('sends the PelagoLinkPreview user-agent header', async () => {
    let seenUserAgent: string | undefined
    server = createServer((req, res) => {
      seenUserAgent = req.headers['user-agent']
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<html><head><title>Pelago</title></head><body>ok</body></html>')
    })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0

    const resource = await fetchLinkPreviewResource(`http://preview.example:${port}/`, {
      kind: 'page',
      mimeTypes: new Set(['text/html']),
      maxBytes: 4096,
      signal: AbortSignal.timeout(5_000),
      lookup: (_host, opts, cb) => {
        if (typeof opts === 'object' && opts?.all) {
          cb(null, [{ address: '127.0.0.1', family: 4 }])
        } else {
          cb(null, '127.0.0.1', 4)
        }
      }
    })

    expect(resource).not.toBeNull()
    expect(seenUserAgent).toBe(
      'Mozilla/5.0 (compatible; PelagoLinkPreview/1.0; +https://github.com/UCAS-ZTC/Pelago)'
    )
  })

  it('honors HTTP_PROXY safely when configured without leaking cookies or bypassing SSRF checks', async () => {
    const prevHttpProxy = process.env.HTTP_PROXY
    const prevNoProxy = process.env.NO_PROXY
    let proxiedRequestUrl: string | undefined
    server = createServer((req, res) => {
      proxiedRequestUrl = req.url
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<html><head><title>Proxied Preview</title></head><body>ok</body></html>')
    })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0

    process.env.HTTP_PROXY = `http://127.0.0.1:${port}`
    delete process.env.NO_PROXY
    try {
      // Public IP literal avoids system DNS while verifying proxy routing & SSRF check
      const resource = await fetchLinkPreviewResource('http://93.184.216.34/docs', {
        kind: 'page',
        mimeTypes: new Set(['text/html']),
        maxBytes: 4096,
        signal: AbortSignal.timeout(5_000)
      })
      expect(resource).not.toBeNull()
      expect(resource?.body.toString('utf8')).toContain('Proxied Preview')
      expect(proxiedRequestUrl).toBe('http://93.184.216.34/docs')

      // SSRF target must still be blocked even with HTTP_PROXY configured
      const blocked = await fetchLinkPreviewResource('http://169.254.169.254/latest/meta-data/', {
        kind: 'page',
        mimeTypes: new Set(['text/html']),
        maxBytes: 4096,
        signal: AbortSignal.timeout(5_000)
      })
      expect(blocked).toBeNull()
    } finally {
      if (prevHttpProxy === undefined) {
        delete process.env.HTTP_PROXY
      } else {
        process.env.HTTP_PROXY = prevHttpProxy
      }
      if (prevNoProxy === undefined) {
        delete process.env.NO_PROXY
      } else {
        process.env.NO_PROXY = prevNoProxy
      }
    }
  })
})
