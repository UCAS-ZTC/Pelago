// Adversarial security tests for R1-11: Controlled Browser Proxy SSRF/407 auth & WS Transport loopback port blacklist.
import { createServer, request as httpRequest, type Server } from 'node:http'
import { connect as netConnect, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { assertVaultTargetUrlAllowed } from '../pelago-direct/pelago-direct-vault-http-client'
import { collectInternalControlLoopbackPorts } from '../pelago-direct/pelago-direct-vault-precheck'
import { WebSocketTransport } from '../runtime/rpc/transports/websocket/ws-transport'
import {
  CONTROLLED_BROWSER_PROXY_USER,
  createControlledBrowserProxyServer,
  isValidControlledBrowserProxyAuth
} from './electron-controlled-browser-proxy'

const closers: (() => Promise<void>)[] = []

afterEach(async () => {
  while (closers.length > 0) {
    await closers.pop()?.()
  }
})

function sendRawConnect(port: number, authority: string, proxyAuth?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket: Socket = netConnect({ host: '127.0.0.1', port })
    let response = ''
    socket.once('connect', () => {
      const authLine = proxyAuth ? `Proxy-Authorization: ${proxyAuth}\r\n` : ''
      socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${authLine}\r\n`)
    })
    socket.on('data', (chunk) => {
      response += chunk.toString('latin1')
      if (response.includes('\r\n\r\n')) {
        socket.destroy()
        resolve(response.split('\r\n', 1)[0] ?? '')
      }
    })
    socket.once('end', () => resolve(response.split('\r\n', 1)[0] ?? ''))
    socket.once('error', reject)
  })
}

function sendProxyHttpGet(port: number, targetUrl: string, proxyAuth?: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: new URL(targetUrl).host }
    if (proxyAuth) {
      headers['proxy-authorization'] = proxyAuth
    }
    const req = httpRequest(
      { host: '127.0.0.1', port, method: 'GET', path: targetUrl, headers },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }))
      }
    )
    req.on('error', reject)
    req.end()
  })
}

describe('R1-11 Controlled Browser validating proxy 407 auth, upstream-proxy SSRF guard & WS RPC port registration', () => {
  it('enforces 407 Proxy-Authorization, strips proxy-authorization before upstream, blocks private/loopback/IMDS DNS even with upstream proxy, and allows Fake-IP 198.18.0.42', async () => {
    let upstreamConnectCount = 0
    let upstreamHttpCount = 0
    const upstreamSeenHeaders: Record<string, string | string[] | undefined>[] = []

    const mockUpstreamProxy: Server = createServer((req, res) => {
      upstreamHttpCount += 1
      upstreamSeenHeaders.push({ ...req.headers })
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('upstream-http-ok')
    })
    mockUpstreamProxy.on('connect', (_req, clientSocket) => {
      upstreamConnectCount += 1
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      clientSocket.end()
    })
    await new Promise<void>((r) => mockUpstreamProxy.listen(0, '127.0.0.1', r))
    closers.push(() => new Promise<void>((r) => mockUpstreamProxy.close(() => r())))
    const upstreamPort = (mockUpstreamProxy.address() as { port: number }).port

    const dnsTable: Record<string, string[]> = {
      'loopback.attacker.example': ['127.0.0.1'],
      'imds.attacker.example': ['169.254.169.254'],
      'lan.attacker.example': ['10.0.0.5'],
      'v6mapped.attacker.example': ['::ffff:127.0.0.1'],
      'fakeip.ok.example': ['198.18.0.42'],
      'public.ok.example': ['93.184.216.34']
    }

    const { server, token } = createControlledBrowserProxyServer({
      resolveUpstreamProxy: async () => ({ host: '127.0.0.1', port: upstreamPort }),
      resolveDns: async (hostname) => {
        const ips = dnsTable[hostname]
        if (!ips) {
          const err = new Error(`ENOTFOUND ${hostname}`) as NodeJS.ErrnoException
          err.code = 'ENOTFOUND'
          throw err
        }
        return ips
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    closers.push(() => new Promise<void>((r) => server.close(() => r())))
    const proxyPort = (server.address() as { port: number }).port
    const validAuth = `Basic ${Buffer.from(`${CONTROLLED_BROWSER_PROXY_USER}:${token}`).toString('base64')}`
    const wrongAuth = `Basic ${Buffer.from(`${CONTROLLED_BROWSER_PROXY_USER}:wrong-token`).toString('base64')}`

    expect(isValidControlledBrowserProxyAuth(validAuth, token)).toBe(true)
    expect(isValidControlledBrowserProxyAuth(wrongAuth, token)).toBe(false)
    expect(isValidControlledBrowserProxyAuth(undefined, token)).toBe(false)

    // 1) Missing or wrong Proxy-Authorization returns 407 on both CONNECT and HTTP GET.
    expect(await sendRawConnect(proxyPort, 'public.ok.example:443')).toContain('407')
    expect(await sendRawConnect(proxyPort, 'public.ok.example:443', wrongAuth)).toContain('407')
    expect((await sendProxyHttpGet(proxyPort, 'http://public.ok.example/')).status).toBe(407)
    expect((await sendProxyHttpGet(proxyPort, 'http://public.ok.example/', wrongAuth)).status).toBe(407)
    expect(upstreamConnectCount).toBe(0)
    expect(upstreamHttpCount).toBe(0)

    // 2) Hostile DNS targets resolving to loopback, IMDS, RFC1918, or IPv4-mapped loopback MUST return 403 and NEVER contact upstream proxy!
    for (const evilHost of ['loopback.attacker.example', 'imds.attacker.example', 'lan.attacker.example', 'v6mapped.attacker.example']) {
      expect(await sendRawConnect(proxyPort, `${evilHost}:443`, validAuth), `CONNECT ${evilHost}`).toContain('403')
      expect((await sendProxyHttpGet(proxyPort, `http://${evilHost}/secret`, validAuth)).status, `GET ${evilHost}`).toBe(403)
    }
    expect(upstreamConnectCount).toBe(0)
    expect(upstreamHttpCount).toBe(0)

    // 3) Fake-IP (198.18.0.42) and public IP (93.184.216.34) forward cleanly and strip proxy-authorization!
    expect(await sendRawConnect(proxyPort, 'fakeip.ok.example:443', validAuth)).toContain('200')
    expect(await sendRawConnect(proxyPort, 'public.ok.example:443', validAuth)).toContain('200')
    const fakeIpHttp = await sendProxyHttpGet(proxyPort, 'http://fakeip.ok.example/ok', validAuth)
    expect(fakeIpHttp.status).toBe(200)
    expect(fakeIpHttp.body).toBe('upstream-http-ok')
    expect(upstreamConnectCount).toBe(2)
    expect(upstreamHttpCount).toBe(1)
    expect(upstreamSeenHeaders[0]?.['proxy-authorization']).toBeUndefined()
  })

  it('registers WebSocketTransport bound port in internal loopback control-plane blacklist and unregisters on stop', async () => {
    const transport = new WebSocketTransport({ host: '127.0.0.1', port: 0 })
    await transport.start()
    const boundPort = transport.resolvedPort
    closers.push(() => transport.stop())

    expect(boundPort).toBeGreaterThan(0)
    expect(collectInternalControlLoopbackPorts().has(boundPort)).toBe(true)

    // Vault proxy with allowPrivateNetwork: true MUST still refuse hitting the Runtime RPC port!
    expect(() =>
      assertVaultTargetUrlAllowed(
        `http://127.0.0.1:${boundPort}/rpc`,
        {
          enabled: true,
          allowedHosts: [`127.0.0.1:${boundPort}`],
          authScheme: 'bearer',
          headerName: null,
          secretSlot: 'secretValue',
          allowWriteMethods: true,
          allowPrivateNetwork: true
        },
        { forbiddenLoopbackPorts: collectInternalControlLoopbackPorts() }
      )
    ).toThrow(/internal|control|loopback/i)

    await transport.stop()
    expect(collectInternalControlLoopbackPorts().has(boundPort)).toBe(false)
  })
})
