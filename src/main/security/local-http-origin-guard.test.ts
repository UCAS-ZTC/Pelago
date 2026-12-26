import http, { type IncomingMessage, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import {
  checkLocalHttpOriginAndHost,
  isStrictLoopbackHost,
  parseAllowedOriginEntries,
  parseHostAuthority,
  parseOriginAuthority,
  rejectLocalUpgradeWithHttpStatus,
  type GuardableRequest
} from './local-http-origin-guard'
import { LocalhostWorktreeLabelProxy } from '../ports/workspace-labels/localhost-worktree-label-proxy'
import { WebSocketTransport } from '../runtime/rpc/transports/websocket/ws-transport'
import { AgentHookServer } from '../agent-hooks/server/agent-hook-server'

vi.mock('../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('../telemetry/cohort-classifier', () => ({ getCohortAtEmit: () => ({}) }))

function makeReq(
  headers: Record<string, string | string[]>,
  options: { method?: string; rawHeaders?: string[] } = {}
): GuardableRequest {
  return {
    method: options.method ?? 'GET',
    headers,
    rawHeaders: options.rawHeaders
  }
}

function sendRawHttpRequest(options: {
  port: number
  method?: string
  path?: string
  headers?: Record<string, string>
  body?: string
}): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: options.port,
        method: options.method ?? 'GET',
        path: options.path ?? '/',
        headers: options.headers
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8')
          })
        })
      }
    )
    req.on('error', reject)
    if (options.body) {
      req.write(options.body)
    }
    req.end()
  })
}

function dialRawWebSocket(options: {
  port: number
  path?: string
  headers?: Record<string, string>
}): Promise<{ ok: true; ws: WebSocket } | { ok: false; statusCode: number }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${options.port}${options.path ?? '/'}`, {
      headers: options.headers
    })
    let settled = false
    const finish = (result: { ok: true; ws: WebSocket } | { ok: false; statusCode: number }) => {
      if (settled) {
        return
      }
      settled = true
      resolve(result)
    }
    ws.once('open', () => finish({ ok: true, ws }))
    ws.once('unexpected-response', (_req, res) => {
      res.resume()
      finish({ ok: false, statusCode: res.statusCode ?? 0 })
    })
    ws.once('error', (err) => {
      if (!settled) {
        settled = true
        reject(err)
      }
    })
  })
}

describe('local-http-origin-guard unit tests', () => {
  it('parses Host and Origin authorities strictly', () => {
    expect(parseHostAuthority('127.0.0.1:9420')).toEqual({ host: '127.0.0.1', port: '9420' })
    expect(parseHostAuthority('[::1]:9420')).toEqual({ host: '::1', port: '9420' })
    expect(parseHostAuthority('MyApp.ORCA.Localhost.:51234')).toEqual({
      host: 'myapp.orca.localhost',
      port: '51234'
    })
    expect(parseHostAuthority('evil.com/path')).toBeNull()
    expect(parseHostAuthority('127.0.0.1:9420@evil.com')).toBeNull()
    expect(parseHostAuthority('127.0.0.1:0')).toBeNull()
    expect(parseHostAuthority('127.0.0.1:70000')).toBeNull()

    expect(parseOriginAuthority('https://example.com:8443')).toEqual({
      scheme: 'https',
      host: 'example.com',
      port: '8443'
    })
    expect(parseOriginAuthority('null')).toBeNull()
    expect(parseOriginAuthority('file://')).toBeNull()
    expect(parseOriginAuthority('chrome-extension://abcdef')).toBeNull()
    expect(parseOriginAuthority('http://127.0.0.1:9420@evil.com')).toBeNull()
  })

  it('ignores wildcards, allows URL path prefixes in allowed origin lists, normalizes ws/wss, and canonicalizes expanded IPv6 loopback', () => {
    expect(
      parseAllowedOriginEntries([
        '*',
        'https://paired.example.com/pelago/web',
        'http://proxy.internal:8443/prefix?foo=bar',
        'wss://ws.example.com:8443/rpc',
        'http://user:pass@evil.com/prefix'
      ])
    ).toEqual([
      { scheme: 'https', host: 'paired.example.com', port: '' },
      { scheme: 'http', host: 'proxy.internal', port: '8443' },
      { scheme: 'https', host: 'ws.example.com', port: '8443' }
    ])
    // Strict Origin header parser still rejects path prefixes.
    expect(parseOriginAuthority('https://paired.example.com/pelago/web')).toBeNull()

    expect(isStrictLoopbackHost('0:0:0:0:0:0:0:1')).toBe(true)
    expect(isStrictLoopbackHost('0000:0000:0000:0000:0000:0000:0000:0001')).toBe(true)
    expect(isStrictLoopbackHost('::0:1')).toBe(true)
    expect(isStrictLoopbackHost('0:0:0:0:0:ffff:127.0.0.1')).toBe(true)
    expect(isStrictLoopbackHost('::ffff:7f00:1')).toBe(true)
    expect(isStrictLoopbackHost('0:0:0:0:0:0:0:2')).toBe(false)
    expect(isStrictLoopbackHost('::ffff:192.168.1.1')).toBe(false)
    expect(parseHostAuthority('[0:0:0:0:0:0:0:1]:9420')).toEqual({ host: '::1', port: '9420' })
    expect(
      checkLocalHttpOriginAndHost(
        makeReq({ host: '[0:0:0:0:0:0:0:1]:9420' }),
        { mode: 'strict-loopback', expectedPort: 9420 }
      )
    ).toMatchObject({ ok: true, host: '::1', port: '9420' })
  })

  it('attaches safe error handling and cleans up sockets in rejectLocalUpgradeWithHttpStatus', () => {
    const fakeSocket = new PassThrough()
    const chunks: Buffer[] = []
    fakeSocket.on('data', (chunk: Buffer) => chunks.push(chunk))
    rejectLocalUpgradeWithHttpStatus(fakeSocket, 403)
    expect(fakeSocket.listenerCount('error')).toBeGreaterThan(0)
    // Emitting EPIPE must not throw uncaught and must destroy the socket cleanly.
    expect(() => fakeSocket.emit('error', Object.assign(new Error('EPIPE'), { code: 'EPIPE' }))).not.toThrow()
    expect(fakeSocket.destroyed).toBe(true)
    expect(Buffer.concat(chunks).toString('utf8')).toContain('HTTP/1.1 403 Forbidden')
  })

  it('blocks DNS rebinding, duplicate Host, and port mismatches across modes', () => {
    const rebind = checkLocalHttpOriginAndHost(
      makeReq({ host: 'attacker.evil:9420', origin: 'http://attacker.evil:9420' }),
      { mode: 'paired-browser', includeEnvAllowedOrigins: false }
    )
    expect(rebind).toMatchObject({ ok: false, statusCode: 403, reason: 'disallowed-host' })

    const subdomainSpoof = checkLocalHttpOriginAndHost(
      makeReq({ host: 'localhost.attacker.evil:9420' }),
      { mode: 'paired-browser', includeEnvAllowedOrigins: false }
    )
    expect(subdomainSpoof).toMatchObject({ ok: false, statusCode: 403, reason: 'disallowed-host' })

    const duplicateHost = checkLocalHttpOriginAndHost(
      makeReq(
        { host: '127.0.0.1:9420' },
        { rawHeaders: ['Host', '127.0.0.1:9420', 'Host', 'attacker.evil:9420'] }
      ),
      { mode: 'paired-browser', includeEnvAllowedOrigins: false }
    )
    expect(duplicateHost).toMatchObject({ ok: false, statusCode: 403, reason: 'duplicate-host' })

    const wrongPort = checkLocalHttpOriginAndHost(
      makeReq({ host: 'app.orca.localhost:9999' }),
      { mode: 'strict-worktree-label-proxy', expectedPort: 51234 }
    )
    expect(wrongPort).toMatchObject({ ok: false, statusCode: 403, reason: 'port-mismatch' })
  })

  it('blocks cross-site, sandboxed null, duplicate, and cross-port origins', () => {
    expect(
      checkLocalHttpOriginAndHost(
        makeReq({ host: 'app.orca.localhost:51234', origin: 'https://evil.com' }),
        { mode: 'strict-worktree-label-proxy', expectedPort: 51234 }
      )
    ).toMatchObject({ ok: false, statusCode: 403, reason: 'disallowed-origin' })

    expect(
      checkLocalHttpOriginAndHost(
        makeReq({ host: 'app.orca.localhost:51234', origin: 'http://other.orca.localhost:51234' }),
        { mode: 'strict-worktree-label-proxy', expectedPort: 51234 }
      )
    ).toMatchObject({ ok: false, statusCode: 403, reason: 'disallowed-origin' })

    expect(
      checkLocalHttpOriginAndHost(
        makeReq({ host: '127.0.0.1:9420', origin: 'http://127.0.0.1:3000' }),
        { mode: 'paired-browser', includeEnvAllowedOrigins: false }
      )
    ).toMatchObject({ ok: false, statusCode: 403, reason: 'disallowed-origin' })

    expect(
      checkLocalHttpOriginAndHost(
        makeReq({ host: '127.0.0.1:9420', origin: 'null' }),
        { mode: 'paired-browser', includeEnvAllowedOrigins: false }
      )
    ).toMatchObject({ ok: false, statusCode: 403, reason: 'invalid-origin' })

    expect(
      checkLocalHttpOriginAndHost(
        makeReq(
          { host: '127.0.0.1:9420', origin: 'http://127.0.0.1:9420' },
          { rawHeaders: ['Host', '127.0.0.1:9420', 'Origin', 'http://127.0.0.1:9420', 'Origin', 'https://evil.com'] }
        ),
        { mode: 'paired-browser', includeEnvAllowedOrigins: false }
      )
    ).toMatchObject({ ok: false, statusCode: 403, reason: 'disallowed-origin' })
  })

  it('enforces Sec-Fetch-Site rules accurately for strict, worktree-label-proxy, and paired-browser modes', () => {
    // Passive top-level GET document navigation (e.g. OAuth callback / cross-worktree link) is allowed in strict-worktree-label-proxy.
    expect(
      checkLocalHttpOriginAndHost(
        makeReq({
          host: 'app.orca.localhost:51234',
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document'
        }),
        { mode: 'strict-worktree-label-proxy', expectedPort: 51234 }
      )
    ).toMatchObject({ ok: true })

    expect(
      checkLocalHttpOriginAndHost(
        makeReq({
          host: 'app.orca.localhost:51234',
          'sec-fetch-site': 'same-site',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document'
        }),
        { mode: 'strict-worktree-label-proxy', expectedPort: 51234 }
      )
    ).toMatchObject({ ok: true })

    // Cross-site POST, XHR/fetch, subresource script, and WS upgrades remain strictly blocked in strict-worktree-label-proxy.
    expect(
      checkLocalHttpOriginAndHost(
        makeReq(
          {
            host: 'app.orca.localhost:51234',
            'sec-fetch-site': 'cross-site',
            'sec-fetch-mode': 'navigate',
            'sec-fetch-dest': 'document'
          },
          { method: 'POST' }
        ),
        { mode: 'strict-worktree-label-proxy', expectedPort: 51234 }
      )
    ).toMatchObject({ ok: false, statusCode: 403, reason: 'cross-site-fetch-metadata' })

    expect(
      checkLocalHttpOriginAndHost(
        makeReq({
          host: 'app.orca.localhost:51234',
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'cors',
          'sec-fetch-dest': 'empty'
        }),
        { mode: 'strict-worktree-label-proxy', expectedPort: 51234 }
      )
    ).toMatchObject({ ok: false, statusCode: 403, reason: 'cross-site-fetch-metadata' })

    expect(
      checkLocalHttpOriginAndHost(
        makeReq({
          host: 'app.orca.localhost:51234',
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document'
        }),
        { mode: 'strict-worktree-label-proxy', expectedPort: 51234, isUpgrade: true }
      )
    ).toMatchObject({ ok: false, statusCode: 403, reason: 'cross-site-fetch-metadata' })

    // strict-loopback still rejects even passive cross-site GET navigation.
    expect(
      checkLocalHttpOriginAndHost(
        makeReq({
          host: '127.0.0.1:9420',
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document'
        }),
        { mode: 'strict-loopback', expectedPort: 9420 }
      )
    ).toMatchObject({ ok: false, statusCode: 403, reason: 'cross-site-fetch-metadata' })

    // Passive top-level GET document navigation to paired-browser is allowed (e.g. clicking a pairing URL).
    expect(
      checkLocalHttpOriginAndHost(
        makeReq({
          host: '127.0.0.1:9420',
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document'
        }),
        { mode: 'paired-browser', includeEnvAllowedOrigins: false }
      )
    ).toMatchObject({ ok: true })

    // Cross-site WS upgrade or subresource fetch to paired-browser is rejected.
    expect(
      checkLocalHttpOriginAndHost(
        makeReq({
          host: '127.0.0.1:9420',
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document'
        }),
        { mode: 'paired-browser', isUpgrade: true, includeEnvAllowedOrigins: false }
      )
    ).toMatchObject({ ok: false, statusCode: 403, reason: 'cross-site-fetch-metadata' })

    expect(
      checkLocalHttpOriginAndHost(
        makeReq({
          host: '127.0.0.1:9420',
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'no-cors',
          'sec-fetch-dest': 'script'
        }),
        { mode: 'paired-browser', includeEnvAllowedOrigins: false }
      )
    ).toMatchObject({ ok: false, statusCode: 403, reason: 'cross-site-fetch-metadata' })
  })

  it('allows legitimate same-origin, loopback, literal IP, and allowlisted origins', () => {
    expect(
      checkLocalHttpOriginAndHost(
        makeReq({
          host: 'app.orca.localhost:51234',
          origin: 'http://app.orca.localhost:51234',
          'sec-fetch-site': 'same-origin'
        }),
        { mode: 'strict-worktree-label-proxy', expectedPort: 51234 }
      )
    ).toMatchObject({ ok: true })

    expect(
      checkLocalHttpOriginAndHost(
        makeReq({ host: '127.0.0.1:9420', origin: 'http://localhost:9420' }),
        { mode: 'paired-browser', includeEnvAllowedOrigins: false }
      )
    ).toMatchObject({ ok: true })

    expect(
      checkLocalHttpOriginAndHost(
        makeReq({ host: '[::1]:9420', origin: 'http://[::1]:9420' }),
        { mode: 'paired-browser', includeEnvAllowedOrigins: false }
      )
    ).toMatchObject({ ok: true })

    expect(
      checkLocalHttpOriginAndHost(
        makeReq({ host: '203.0.113.5:9420', origin: 'http://203.0.113.5:9420' }),
        { mode: 'paired-browser', includeEnvAllowedOrigins: false }
      )
    ).toMatchObject({ ok: true })

    expect(
      checkLocalHttpOriginAndHost(
        makeReq({
          host: 'paired.example.com',
          origin: 'https://paired.example.com',
          'sec-fetch-site': 'cross-site'
        }),
        {
          mode: 'paired-browser',
          allowedOrigins: ['https://paired.example.com'],
          includeEnvAllowedOrigins: false
        }
      )
    ).toMatchObject({ ok: true })
  })
})

describe('LocalhostWorktreeLabelProxy HTTP & WS security integration', () => {
  let upstreamServer: Server | null = null
  let upstreamWss: WebSocketServer | null = null
  let proxy: LocalhostWorktreeLabelProxy | null = null

  afterEach(async () => {
    if (proxy) {
      await proxy.close()
      proxy = null
    }
    if (upstreamWss) {
      for (const client of upstreamWss.clients) {
        client.terminate()
      }
      await new Promise<void>((resolve) => upstreamWss!.close(() => resolve()))
      upstreamWss = null
    }
    if (upstreamServer) {
      upstreamServer.closeAllConnections?.()
      await new Promise<void>((resolve) => upstreamServer!.close(() => resolve()))
      upstreamServer = null
    }
  })

  it('blocks DNS rebinding, cross-site HTTP/Sec-Fetch-Site, and cross-site WS while allowing same-origin .orca.localhost', async () => {
    let upstreamHttpHits = 0
    let upstreamWsHits = 0
    upstreamServer = http.createServer((_req, res) => {
      upstreamHttpHits += 1
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('dev-server-ok')
    })
    upstreamWss = new WebSocketServer({ server: upstreamServer })
    upstreamWss.on('connection', (ws) => {
      upstreamWsHits += 1
      ws.on('message', (data) => {
        ws.send(`echo:${String(data)}`)
      })
    })

    await new Promise<void>((resolve) => upstreamServer!.listen(0, '127.0.0.1', resolve))
    const upstreamAddr = upstreamServer.address()
    if (!upstreamAddr || typeof upstreamAddr === 'string') {
      throw new Error('Expected numeric upstream port')
    }

    proxy = new LocalhostWorktreeLabelProxy()
    const registered = await proxy.registerRoute({
      targetUrl: `http://127.0.0.1:${upstreamAddr.port}`,
      projectName: 'pelago',
      worktreeName: 'feature-auth',
      worktreeId: 'wt-1'
    })
    const labeledUrl = new URL(registered.url)
    const proxyPort = Number(labeledUrl.port)
    const expectedHost = labeledUrl.host

    // 1. Malicious cross-site HTTP POST (with Origin) -> 403, upstream untouched
    const crossSitePost = await sendRawHttpRequest({
      port: proxyPort,
      method: 'POST',
      path: '/api/mutate',
      headers: { host: expectedHost, origin: 'https://evil.com' }
    })
    expect(crossSitePost.statusCode).toBe(403)

    // 2. Malicious cross-site no-cors GET (Sec-Fetch-Site: cross-site, no Origin) -> 403
    const crossSiteFetch = await sendRawHttpRequest({
      port: proxyPort,
      path: '/secret.js',
      headers: {
        host: expectedHost,
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'no-cors',
        'sec-fetch-dest': 'script'
      }
    })
    expect(crossSiteFetch.statusCode).toBe(403)

    // 3. DNS rebinding via Host: attacker.evil -> 403
    const dnsRebind = await sendRawHttpRequest({
      port: proxyPort,
      headers: { host: `attacker.evil:${proxyPort}` }
    })
    expect(dnsRebind.statusCode).toBe(403)

    // 4. Cross-port local Origin -> 403
    const crossLocalPort = await sendRawHttpRequest({
      port: proxyPort,
      headers: { host: expectedHost, origin: 'http://localhost:3000' }
    })
    expect(crossLocalPort.statusCode).toBe(403)

    // 5. Cross-site WebSocket upgrade -> 403, upstream WS untouched
    const evilWs = await dialRawWebSocket({
      port: proxyPort,
      headers: { host: expectedHost, origin: 'https://evil.com' }
    })
    expect(evilWs).toEqual({ ok: false, statusCode: 403 })

    // 6. DNS rebinding WebSocket upgrade -> 403
    const rebindWs = await dialRawWebSocket({
      port: proxyPort,
      headers: { host: `attacker.evil:${proxyPort}`, origin: `http://attacker.evil:${proxyPort}` }
    })
    expect(rebindWs).toEqual({ ok: false, statusCode: 403 })

    expect(upstreamHttpHits).toBe(0)
    expect(upstreamWsHits).toBe(0)

    // 7. Legitimate direct browser navigation (`Sec-Fetch-Site: none`) -> 200
    const navOk = await sendRawHttpRequest({
      port: proxyPort,
      headers: {
        host: expectedHost,
        'sec-fetch-site': 'none',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document'
      }
    })
    expect(navOk).toEqual({ statusCode: 200, body: 'dev-server-ok' })

    // 7b. Legitimate trailing-dot Host + passive cross-site OAuth callback GET navigate/document -> 200
    const trailingDotRedirect = await sendRawHttpRequest({
      port: proxyPort,
      path: '/oauth/callback?code=ok',
      headers: {
        host: `${labeledUrl.hostname}.:${proxyPort}`,
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document'
      }
    })
    expect(trailingDotRedirect).toEqual({ statusCode: 200, body: 'dev-server-ok' })

    // 8. Legitimate same-origin POST -> 200
    const sameOriginPost = await sendRawHttpRequest({
      port: proxyPort,
      method: 'POST',
      headers: {
        host: expectedHost,
        origin: `http://${expectedHost}`,
        'sec-fetch-site': 'same-origin'
      }
    })
    expect(sameOriginPost).toEqual({ statusCode: 200, body: 'dev-server-ok' })

    // 9. Legitimate same-origin WebSocket upgrade -> 101 + echoes message
    const sameOriginWs = await dialRawWebSocket({
      port: proxyPort,
      headers: { host: expectedHost, origin: `http://${expectedHost}` }
    })
    expect(sameOriginWs.ok).toBe(true)
    if (sameOriginWs.ok) {
      const msg = await new Promise<string>((resolve) => {
        sameOriginWs.ws.once('message', (data) => resolve(String(data)))
        sameOriginWs.ws.send('hmr-ping')
      })
      expect(msg).toBe('echo:hmr-ping')
      sameOriginWs.ws.terminate()
    }
    expect(upstreamHttpHits).toBe(3)
    expect(upstreamWsHits).toBe(1)
  })
})

describe('WebSocketTransport & static-web-client-handler paired-browser guard integration', () => {
  let transport: WebSocketTransport | null = null
  let tempRoot: string | null = null

  afterEach(async () => {
    if (transport) {
      await transport.stop()
      transport = null
    }
    if (tempRoot) {
      rmSync(tempRoot, { recursive: true, force: true })
      tempRoot = null
    }
  })

  it('guards static HTTP assets and WS verifyClient against DNS rebinding and cross-site origins without breaking paired browsers', async () => {
    tempRoot = mkdtempSync(join(tmpdir(), 'pelago-ws-guard-'))
    const webDir = join(tempRoot, 'web')
    mkdirSync(webDir, { recursive: true })
    writeFileSync(join(webDir, 'web-index.html'), '<!doctype html><head></head><body>ok</body>')

    transport = new WebSocketTransport({
      host: '127.0.0.1',
      port: 0,
      staticRoot: webDir,
      allowedOrigins: ['https://paired.example.com']
    })
    await transport.start()
    const port = transport.resolvedPort

    // DNS rebinding against static web client -> 403
    const rebindHttp = await sendRawHttpRequest({
      port,
      path: '/web-index.html',
      headers: { host: `attacker.evil:${port}` }
    })
    expect(rebindHttp.statusCode).toBe(403)

    // Cross-site script probe -> 403
    const crossSiteScript = await sendRawHttpRequest({
      port,
      path: '/web-index.html',
      headers: {
        host: `127.0.0.1:${port}`,
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'no-cors',
        'sec-fetch-dest': 'script'
      }
    })
    expect(crossSiteScript.statusCode).toBe(403)

    // Legitimate paired browser page load -> 200
    const okHttp = await sendRawHttpRequest({
      port,
      path: '/web-index.html',
      headers: { host: `127.0.0.1:${port}`, 'sec-fetch-site': 'none' }
    })
    expect(okHttp.statusCode).toBe(200)
    expect(okHttp.body).toContain('<body>ok</body>')

    // Cross-site WS upgrade -> 403 at verifyClient
    const evilWs = await dialRawWebSocket({
      port,
      headers: { host: `127.0.0.1:${port}`, origin: 'https://evil.com' }
    })
    expect(evilWs).toEqual({ ok: false, statusCode: 403 })

    // Cross-port local WS upgrade -> 403
    const crossPortWs = await dialRawWebSocket({
      port,
      headers: { host: `127.0.0.1:${port}`, origin: 'http://127.0.0.1:3000' }
    })
    expect(crossPortWs).toEqual({ ok: false, statusCode: 403 })

    // DNS rebinding WS upgrade -> 403
    const rebindWs = await dialRawWebSocket({
      port,
      headers: { host: `attacker.evil:${port}`, origin: `http://attacker.evil:${port}` }
    })
    expect(rebindWs).toEqual({ ok: false, statusCode: 403 })

    // Legitimate paired browser WS upgrade (same-origin + localhost alias) -> connects
    const sameOriginWs = await dialRawWebSocket({
      port,
      headers: { host: `127.0.0.1:${port}`, origin: `http://localhost:${port}` }
    })
    expect(sameOriginWs.ok).toBe(true)
    if (sameOriginWs.ok) {
      sameOriginWs.ws.terminate()
    }

    // Legitimate allowlisted reverse-proxy paired browser WS upgrade -> connects
    const allowlistedWs = await dialRawWebSocket({
      port,
      headers: { host: 'paired.example.com', origin: 'https://paired.example.com' }
    })
    expect(allowlistedWs.ok).toBe(true)
    if (allowlistedWs.ok) {
      allowlistedWs.ws.terminate()
    }

    // Legitimate non-browser native WS client (no Origin) -> connects
    const nativeWs = await dialRawWebSocket({
      port,
      headers: { host: `127.0.0.1:${port}` }
    })
    expect(nativeWs.ok).toBe(true)
    if (nativeWs.ok) {
      nativeWs.ws.terminate()
    }
  })
})

describe('AgentHookServer loopback Host + Origin defense-in-depth integration', () => {
  let root: string | null = null
  let server: AgentHookServer | null = null

  afterEach(() => {
    server?.stop()
    server = null
    if (root) {
      rmSync(root, { recursive: true, force: true })
      root = null
    }
  })

  it('rejects DNS-rebound Host and browser Origin while preserving x-orca-agent-hook-token auth', async () => {
    root = mkdtempSync(join(tmpdir(), 'pelago-hook-guard-'))
    server = new AgentHookServer()
    await server.start({ env: 'production', userDataPath: join(root, 'orca') })

    const ptyEnv = server.buildPtyEnv()
    const port = Number(ptyEnv.ORCA_AGENT_HOOK_PORT)
    const token = ptyEnv.ORCA_AGENT_HOOK_TOKEN!
    expect(port).toBeGreaterThan(0)
    expect(token.length).toBeGreaterThan(0)

    const payload = JSON.stringify({
      paneKey: 'tab-1:11111111-1111-4111-8111-111111111111',
      tabId: 'tab-1',
      worktreeId: 'wt-1',
      env: 'production',
      payload: { hook_event_name: 'UserPromptSubmit', prompt: 'hello' }
    })

    // DNS rebinding Host even with valid token -> 403
    const rebindRes = await sendRawHttpRequest({
      port,
      method: 'POST',
      path: '/hook/claude',
      headers: {
        host: `attacker.evil:${port}`,
        'content-type': 'application/json',
        'x-orca-agent-hook-token': token
      },
      body: payload
    })
    expect(rebindRes.statusCode).toBe(403)

    // Browser Origin even with valid token -> 403
    const browserOriginRes = await sendRawHttpRequest({
      port,
      method: 'POST',
      path: '/hook/claude',
      headers: {
        host: `127.0.0.1:${port}`,
        origin: 'https://evil.com',
        'content-type': 'application/json',
        'x-orca-agent-hook-token': token
      },
      body: payload
    })
    expect(browserOriginRes.statusCode).toBe(403)

    // Missing/wrong token on loopback -> 403 (existing auth preserved)
    const wrongTokenRes = await sendRawHttpRequest({
      port,
      method: 'POST',
      path: '/hook/claude',
      headers: {
        host: `127.0.0.1:${port}`,
        'content-type': 'application/json',
        'x-orca-agent-hook-token': 'wrong-token'
      },
      body: payload
    })
    expect(wrongTokenRes.statusCode).toBe(403)

    // Legitimate loopback hook POST with valid UUID token -> 204
    const validRes = await sendRawHttpRequest({
      port,
      method: 'POST',
      path: '/hook/claude',
      headers: {
        host: `127.0.0.1:${port}`,
        'content-type': 'application/json',
        'x-orca-agent-hook-token': token
      },
      body: payload
    })
    expect(validRes.statusCode).toBe(204)
  })
})

export type _UnusedIncomingMessageCheck = IncomingMessage
