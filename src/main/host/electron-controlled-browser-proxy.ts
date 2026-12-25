// Dial-time IP-pinned local validating forward proxy with 407 token auth & upstream-proxy SSRF guard (R2-2 / R1-11).
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { connect as netConnect, type Socket } from 'node:net'
import { session } from 'electron'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { ModelFabricAddressBlockedError } from '../model-fabric/model-fabric-address-guard'
import { registerInternalLoopbackControlPort, unregisterInternalLoopbackControlPort } from '../pelago-direct/internal-loopback-ports'
import { assertControlledBrowserUrlAllowedWithIps, assertControlledBrowserUrlSyntactic } from '../pelago-direct/pelago-direct-browser-guard'
import type { ControlledBrowserDomainPolicy } from '../pelago-direct/pelago-direct-browser-port'

export type UpstreamHttpProxy = { host: string; port: number }
export const CONTROLLED_BROWSER_PROXY_USER = 'pelago'
const DIAL_TIMEOUT_MS = 12_000
const ALLOWED_CONNECT_PORTS = new Set([80, 443, 8080, 8443])
const LOCAL_DNS_MISSING_CODES = new Set(['ENOTFOUND', 'EAI_NONAME', 'EAI_AGAIN'])

let proxyServer: Server | null = null
let proxyPort: number | null = null
let proxyToken: string | null = null
let proxyStartPromise: Promise<number> | null = null

const isLoopbackRemote = (addr: string | undefined): boolean =>
  addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'

export function isValidControlledBrowserProxyAuth(headerValue: string | string[] | undefined, expectedToken: string): boolean {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue
  if (typeof raw !== 'string' || !expectedToken) { return false }
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(raw.trim())
  if (!match) { return false }
  let decoded: string
  try { decoded = Buffer.from(match[1]!, 'base64').toString('utf8') } catch { return false }
  const actualBuf = Buffer.from(decoded, 'utf8')
  const expectedBuf = Buffer.from(`${CONTROLLED_BROWSER_PROXY_USER}:${expectedToken}`, 'utf8')
  return actualBuf.byteLength === expectedBuf.byteLength && timingSafeEqual(actualBuf, expectedBuf)
}

export function getControlledBrowserProxyAuth(): { port: number; username: string; token: string } | null {
  return proxyPort !== null && proxyToken ? { port: proxyPort, username: CONTROLLED_BROWSER_PROXY_USER, token: proxyToken } : null
}

function parseStrictUpstreamProxy(proxySpec: string, selfPort: number | null): UpstreamHttpProxy | null {
  const parts = proxySpec.split(';').map((s) => s.trim()).filter(Boolean)
  if (parts.length === 0 || parts.some((p) => /^DIRECT$/i.test(p))) { return null }
  const match = /^(?:PROXY|HTTP)\s+([^\s:]+|\[[^\]]+\]):(\d{1,5})$/i.exec(parts[0] ?? '')
  if (!match) { return null }
  const host = match[1]!.replace(/^\[|\]$/g, '').trim()
  const port = Number.parseInt(match[2]!, 10)
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) { return null }
  if (selfPort !== null && (host === '127.0.0.1' || host === 'localhost' || host === '::1') && port === selfPort) { return null }
  return { host, port }
}

async function resolveSystemUpstreamProxy(targetUrl: string): Promise<UpstreamHttpProxy | null> {
  try { return parseStrictUpstreamProxy(await session.defaultSession.resolveProxy(targetUrl), proxyPort) } catch { return null }
}

function parseConnectAuthority(authority: string): { host: string; port: number } | null {
  const trimmed = authority.trim()
  const v6 = /^\[([^\]]+)\]:(\d{1,5})$/.exec(trimmed)
  if (v6) { return { host: v6[1]!, port: Number.parseInt(v6[2]!, 10) } }
  const idx = trimmed.lastIndexOf(':')
  if (idx <= 0) { return null }
  const host = trimmed.slice(0, idx)
  const port = Number.parseInt(trimmed.slice(idx + 1), 10)
  return host && Number.isInteger(port) && port >= 1 && port <= 65535 ? { host, port } : null
}

function writeConnectError(socket: Socket, status: number, message: string, extraHeaders = ''): void {
  if (!socket.destroyed) { socket.end(`HTTP/1.1 ${status} ${message}\r\n${extraHeaders}Connection: close\r\n\r\n`) }
}

function isLocalDnsUnavailableError(err: unknown): boolean {
  if (err instanceof ModelFabricAddressBlockedError) { return false }
  const code = (err as NodeJS.ErrnoException | null)?.code
  return typeof code === 'string' && LOCAL_DNS_MISSING_CODES.has(code)
}

async function validateUpstreamProxyDestination(
  rawUrl: string, port: number, options: { resolveDns?: AddressLookup; domainPolicy?: ControlledBrowserDomainPolicy }
): Promise<void> {
  if (!ALLOWED_CONNECT_PORTS.has(port)) { throw new Error('Blocked non-standard proxied port.') }
  const enforceDomainPolicy = options.domainPolicy !== undefined
  assertControlledBrowserUrlSyntactic(rawUrl, { domainPolicy: options.domainPolicy, enforceDomainPolicy, strictSecretPatterns: false })
  try {
    await assertControlledBrowserUrlAllowedWithIps(rawUrl, {
      domainPolicy: options.domainPolicy, enforceDomainPolicy, strictSecretPatterns: false,
      allowFakeIpWithUpstreamProxy: true, resolveDns: options.resolveDns
    })
  } catch (err) {
    if (!isLocalDnsUnavailableError(err)) { throw err }
  }
}

function wireBidirectionalTunnel(clientSocket: Socket, upstreamSocket: Socket, head: Buffer, leftover?: Buffer): void {
  if (clientSocket.destroyed) { upstreamSocket.destroy(); return }
  clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
  if (leftover && leftover.length > 0) { clientSocket.write(leftover) }
  if (head.length > 0) { upstreamSocket.write(head) }
  upstreamSocket.pipe(clientSocket)
  clientSocket.pipe(upstreamSocket)
  const cleanup = () => { clientSocket.destroy(); upstreamSocket.destroy() }
  clientSocket.on('error', cleanup)
  upstreamSocket.on('error', cleanup)
  clientSocket.on('close', () => upstreamSocket.destroy())
  upstreamSocket.on('close', () => clientSocket.destroy())
}

export type ControlledBrowserProxyServerDeps = {
  token?: string
  resolveUpstreamProxy?: (targetUrl: string) => Promise<UpstreamHttpProxy | null>
  resolveDns?: AddressLookup
  getDomainPolicy?: () => ControlledBrowserDomainPolicy | undefined
}

/** Creates an authenticated `127.0.0.1` validating forward proxy server (testable without Electron mocks). */
export function createControlledBrowserProxyServer(deps: ControlledBrowserProxyServerDeps = {}): { server: Server; token: string } {
  const activeToken = deps.token ?? randomBytes(24).toString('hex')
  const resolveUpstream = deps.resolveUpstreamProxy ?? resolveSystemUpstreamProxy

  const handleConnect = async (req: IncomingMessage, clientSocket: Socket, head: Buffer): Promise<void> => {
    if (!isLoopbackRemote(clientSocket.remoteAddress)) { clientSocket.destroy(); return }
    if (!isValidControlledBrowserProxyAuth(req.headers['proxy-authorization'], activeToken)) {
      writeConnectError(clientSocket, 407, 'Proxy Authentication Required', 'Proxy-Authenticate: Basic realm="Pelago Controlled Browser"\r\n')
      return
    }
    const authority = parseConnectAuthority(req.url ?? '')
    if (!authority) { writeConnectError(clientSocket, 400, 'Bad Request'); return }
    const hostBracket = authority.host.includes(':') ? `[${authority.host}]` : authority.host
    const probeUrl = authority.port === 80 ? `http://${hostBracket}:${authority.port}/` : `https://${hostBracket}:${authority.port}/`
    const upstreamProxy = await resolveUpstream(probeUrl)
    const domainPolicy = deps.getDomainPolicy?.()

    let dialHost: string
    let dialPort: number
    let viaUpstreamProxy = false
    try {
      if (upstreamProxy) {
        await validateUpstreamProxyDestination(probeUrl, authority.port, { resolveDns: deps.resolveDns, domainPolicy })
        dialHost = upstreamProxy.host; dialPort = upstreamProxy.port; viaUpstreamProxy = true
      } else {
        const checked = await assertControlledBrowserUrlAllowedWithIps(probeUrl, {
          domainPolicy, enforceDomainPolicy: domainPolicy !== undefined, strictSecretPatterns: false,
          allowFakeIpWithUpstreamProxy: false, resolveDns: deps.resolveDns
        })
        dialHost = checked.dialableAddresses[0]!; dialPort = authority.port
      }
    } catch { writeConnectError(clientSocket, 403, 'Forbidden'); return }

    const upstream = netConnect({ host: dialHost, port: dialPort })
    upstream.setTimeout(DIAL_TIMEOUT_MS, () => { upstream.destroy(); writeConnectError(clientSocket, 504, 'Gateway Timeout') })
    upstream.once('error', () => writeConnectError(clientSocket, 502, 'Bad Gateway'))
    upstream.once('connect', () => {
      upstream.setTimeout(0)
      if (!viaUpstreamProxy) { wireBidirectionalTunnel(clientSocket, upstream, head); return }
      upstream.write(`CONNECT ${hostBracket}:${authority.port} HTTP/1.1\r\nHost: ${hostBracket}:${authority.port}\r\n\r\n`)
      let respBuf = Buffer.alloc(0)
      const onData = (chunk: Buffer) => {
        respBuf = Buffer.concat([respBuf, chunk])
        const headerEnd = respBuf.indexOf('\r\n\r\n')
        if (headerEnd === -1) {
          if (respBuf.byteLength > 16_384) { upstream.removeListener('data', onData); upstream.destroy(); writeConnectError(clientSocket, 502, 'Bad Gateway') }
          return
        }
        upstream.removeListener('data', onData)
        const statusLine = respBuf.subarray(0, headerEnd).toString('latin1').split('\r\n', 1)[0] ?? ''
        if (!/^HTTP\/1\.[01]\s+200\b/i.test(statusLine)) { upstream.destroy(); writeConnectError(clientSocket, 502, 'Bad Gateway'); return }
        wireBidirectionalTunnel(clientSocket, upstream, head, respBuf.subarray(headerEnd + 4))
      }
      upstream.on('data', onData)
    })
  }

  const handleHttpRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!isLoopbackRemote(req.socket.remoteAddress)) { res.writeHead(403); res.end('Forbidden'); return }
    if (!isValidControlledBrowserProxyAuth(req.headers['proxy-authorization'], activeToken)) {
      res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="Pelago Controlled Browser"', Connection: 'close' })
      res.end('Proxy Authentication Required')
      return
    }
    const rawUrl = req.url ?? ''
    if (!/^http:\/\//i.test(rawUrl)) { res.writeHead(400); res.end('Absolute http:// URL required'); return }
    const upstreamProxy = await resolveUpstream(rawUrl)
    const domainPolicy = deps.getDomainPolicy?.()
    const headers: Record<string, string | string[] | undefined> = { ...req.headers }
    delete headers['proxy-connection']
    delete headers['proxy-authorization']

    const forward = (opts: { host: string; port: number; path: string; reqHeaders: typeof headers }) => {
      const proxied = httpRequest(
        { host: opts.host, port: opts.port, method: req.method, path: opts.path, headers: opts.reqHeaders, timeout: DIAL_TIMEOUT_MS },
        (upRes) => { res.writeHead(upRes.statusCode ?? 502, upRes.headers); upRes.pipe(res) }
      )
      proxied.on('error', () => { if (!res.headersSent) { res.writeHead(502) } res.end('Bad Gateway') })
      req.pipe(proxied)
    }

    try {
      const parsed = new URL(rawUrl)
      const targetPort = parsed.port ? Number.parseInt(parsed.port, 10) : 80
      if (upstreamProxy) {
        await validateUpstreamProxyDestination(rawUrl, targetPort, { resolveDns: deps.resolveDns, domainPolicy })
        forward({ host: upstreamProxy.host, port: upstreamProxy.port, path: rawUrl, reqHeaders: headers })
        return
      }
      const checked = await assertControlledBrowserUrlAllowedWithIps(rawUrl, {
        domainPolicy, enforceDomainPolicy: domainPolicy !== undefined, strictSecretPatterns: false,
        allowFakeIpWithUpstreamProxy: false, resolveDns: deps.resolveDns
      })
      forward({ host: checked.dialableAddresses[0]!, port: targetPort, path: `${checked.url.pathname}${checked.url.search}`, reqHeaders: { ...headers, host: checked.url.host } })
    } catch { res.writeHead(403); res.end('Blocked by Controlled Browser SSRF policy') }
  }

  const server = createServer((req, res) => { void handleHttpRequest(req, res) })
  server.on('connect', (req, socket, head) => { void handleConnect(req, socket as Socket, head) })
  return { server, token: activeToken }
}

/** Starts (or returns) the singleton ephemeral `127.0.0.1` authenticated dial-time IP-pinning proxy port. */
export async function ensureControlledBrowserProxyPort(): Promise<number> {
  if (proxyPort !== null && proxyServer?.listening) { return proxyPort }
  if (proxyStartPromise) { return proxyStartPromise }
  proxyStartPromise = new Promise<number>((resolve, reject) => {
    const { server: srv, token } = createControlledBrowserProxyServer()
    srv.once('error', (err) => { proxyStartPromise = null; reject(err) })
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      if (!addr || typeof addr === 'string') { srv.close(); proxyStartPromise = null; reject(new Error('Failed to bind controlled browser validating proxy.')); return }
      proxyServer = srv; proxyPort = addr.port; proxyToken = token
      registerInternalLoopbackControlPort(addr.port)
      resolve(addr.port)
    })
  })
  return proxyStartPromise
}

/** Closes the validating forward proxy and unregisters its loopback control port on app quit. */
export async function closeControlledBrowserProxy(): Promise<void> {
  const srv = proxyServer
  const port = proxyPort
  proxyServer = null; proxyPort = null; proxyToken = null; proxyStartPromise = null
  if (port !== null) { unregisterInternalLoopbackControlPort(port) }
  if (srv) { await new Promise<void>((resolve) => { srv.close(() => resolve()) }) }
}
