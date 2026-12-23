// Dial-time IP-pinned local validating forward proxy for `persist:pelago-bot-browser` (R2-2).
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { connect as netConnect, type Socket } from 'node:net'
import { session } from 'electron'
import {
  registerInternalLoopbackControlPort,
  unregisterInternalLoopbackControlPort
} from '../pelago-direct/internal-loopback-ports'
import {
  assertControlledBrowserUrlAllowedWithIps,
  assertControlledBrowserUrlSyntactic
} from '../pelago-direct/pelago-direct-browser-guard'

type UpstreamHttpProxy = { host: string; port: number }
const DIAL_TIMEOUT_MS = 12_000
const ALLOWED_CONNECT_PORTS = new Set([80, 443, 8080, 8443])

let proxyServer: Server | null = null
let proxyPort: number | null = null
let proxyStartPromise: Promise<number> | null = null

function isLoopbackRemote(addr: string | undefined): boolean {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

function parseStrictUpstreamProxy(proxySpec: string): UpstreamHttpProxy | null {
  const parts = proxySpec.split(';').map((s) => s.trim()).filter(Boolean)
  if (parts.length === 0 || parts.some((p) => /^DIRECT$/i.test(p))) { return null }
  const match = /^(?:PROXY|HTTP)\s+([^\s:]+|\[[^\]]+\]):(\d{1,5})$/i.exec(parts[0] ?? '')
  if (!match) { return null }
  const host = match[1]!.replace(/^\[|\]$/g, '').trim()
  const port = Number.parseInt(match[2]!, 10)
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) { return null }
  if (proxyPort !== null && (host === '127.0.0.1' || host === 'localhost' || host === '::1') && port === proxyPort) {
    return null
  }
  return { host, port }
}

async function resolveSystemUpstreamProxy(targetUrl: string): Promise<UpstreamHttpProxy | null> {
  try {
    return parseStrictUpstreamProxy(await session.defaultSession.resolveProxy(targetUrl))
  } catch {
    return null
  }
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

function writeConnectError(socket: Socket, status: number, message: string): void {
  if (!socket.destroyed) { socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`) }
}

function wireBidirectionalTunnel(clientSocket: Socket, upstreamSocket: Socket, head: Buffer, leftover?: Buffer): void {
  if (clientSocket.destroyed) {
    upstreamSocket.destroy()
    return
  }
  clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
  if (leftover && leftover.length > 0) { clientSocket.write(leftover) }
  if (head.length > 0) { upstreamSocket.write(head) }
  upstreamSocket.pipe(clientSocket)
  clientSocket.pipe(upstreamSocket)
  const cleanup = () => {
    clientSocket.destroy()
    upstreamSocket.destroy()
  }
  clientSocket.on('error', cleanup)
  upstreamSocket.on('error', cleanup)
  clientSocket.on('close', () => upstreamSocket.destroy())
  upstreamSocket.on('close', () => clientSocket.destroy())
}

async function handleConnect(req: IncomingMessage, clientSocket: Socket, head: Buffer): Promise<void> {
  if (!isLoopbackRemote(clientSocket.remoteAddress)) {
    clientSocket.destroy()
    return
  }
  const authority = parseConnectAuthority(req.url ?? '')
  if (!authority) {
    writeConnectError(clientSocket, 400, 'Bad Request')
    return
  }
  const hostBracket = authority.host.includes(':') ? `[${authority.host}]` : authority.host
  const probeUrl = `https://${hostBracket}:${authority.port}/`
  const upstreamProxy = await resolveSystemUpstreamProxy(probeUrl)

  let dialHost: string
  let dialPort: number
  let viaUpstreamProxy = false
  try {
    if (upstreamProxy) {
      assertControlledBrowserUrlSyntactic(probeUrl, { enforceDomainPolicy: false, strictSecretPatterns: false })
      if (!ALLOWED_CONNECT_PORTS.has(authority.port)) { throw new Error('Blocked non-standard CONNECT port.') }
      dialHost = upstreamProxy.host
      dialPort = upstreamProxy.port
      viaUpstreamProxy = true
    } else {
      const checked = await assertControlledBrowserUrlAllowedWithIps(
        authority.port === 80 ? `http://${hostBracket}:${authority.port}/` : probeUrl,
        { enforceDomainPolicy: false, strictSecretPatterns: false, allowFakeIpWithUpstreamProxy: false }
      )
      dialHost = checked.dialableAddresses[0]!
      dialPort = authority.port
    }
  } catch {
    writeConnectError(clientSocket, 403, 'Forbidden')
    return
  }

  const upstream = netConnect({ host: dialHost, port: dialPort })
  upstream.setTimeout(DIAL_TIMEOUT_MS, () => {
    upstream.destroy()
    writeConnectError(clientSocket, 504, 'Gateway Timeout')
  })
  upstream.once('error', () => writeConnectError(clientSocket, 502, 'Bad Gateway'))
  upstream.once('connect', () => {
    upstream.setTimeout(0)
    if (!viaUpstreamProxy) {
      wireBidirectionalTunnel(clientSocket, upstream, head)
      return
    }
    upstream.write(`CONNECT ${hostBracket}:${authority.port} HTTP/1.1\r\nHost: ${hostBracket}:${authority.port}\r\n\r\n`)
    let respBuf = Buffer.alloc(0)
    const onData = (chunk: Buffer) => {
      respBuf = Buffer.concat([respBuf, chunk])
      const headerEnd = respBuf.indexOf('\r\n\r\n')
      if (headerEnd === -1) {
        if (respBuf.byteLength > 16_384) {
          upstream.removeListener('data', onData)
          upstream.destroy()
          writeConnectError(clientSocket, 502, 'Bad Gateway')
        }
        return
      }
      upstream.removeListener('data', onData)
      const statusLine = respBuf.subarray(0, headerEnd).toString('latin1').split('\r\n', 1)[0] ?? ''
      if (!/^HTTP\/1\.[01]\s+200\b/i.test(statusLine)) {
        upstream.destroy()
        writeConnectError(clientSocket, 502, 'Bad Gateway')
        return
      }
      wireBidirectionalTunnel(clientSocket, upstream, head, respBuf.subarray(headerEnd + 4))
    }
    upstream.on('data', onData)
  })
}

async function handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!isLoopbackRemote(req.socket.remoteAddress)) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }
  const rawUrl = req.url ?? ''
  if (!/^http:\/\//i.test(rawUrl)) {
    res.writeHead(400)
    res.end('Absolute http:// URL required')
    return
  }
  const upstreamProxy = await resolveSystemUpstreamProxy(rawUrl)
  const headers: Record<string, string | string[] | undefined> = { ...req.headers }
  delete headers['proxy-connection']
  delete headers['proxy-authorization']

  const forward = (opts: { host: string; port: number; path: string; reqHeaders: typeof headers }) => {
    const proxied = httpRequest(
      { host: opts.host, port: opts.port, method: req.method, path: opts.path, headers: opts.reqHeaders, timeout: DIAL_TIMEOUT_MS },
      (upRes) => {
        res.writeHead(upRes.statusCode ?? 502, upRes.headers)
        upRes.pipe(res)
      }
    )
    proxied.on('error', () => {
      if (!res.headersSent) { res.writeHead(502) }
      res.end('Bad Gateway')
    })
    req.pipe(proxied)
  }

  try {
    if (upstreamProxy) {
      assertControlledBrowserUrlSyntactic(rawUrl, { enforceDomainPolicy: false, strictSecretPatterns: false })
      forward({ host: upstreamProxy.host, port: upstreamProxy.port, path: rawUrl, reqHeaders: headers })
      return
    }
    const checked = await assertControlledBrowserUrlAllowedWithIps(rawUrl, {
      enforceDomainPolicy: false,
      strictSecretPatterns: false,
      allowFakeIpWithUpstreamProxy: false
    })
    const targetUrl = checked.url
    forward({
      host: checked.dialableAddresses[0]!,
      port: targetUrl.port ? Number.parseInt(targetUrl.port, 10) : 80,
      path: `${targetUrl.pathname}${targetUrl.search}`,
      reqHeaders: { ...headers, host: targetUrl.host }
    })
  } catch {
    res.writeHead(403)
    res.end('Blocked by Controlled Browser SSRF policy')
  }
}

/** Starts (or returns) the singleton ephemeral `127.0.0.1` dial-time IP-pinning proxy port. */
export async function ensureControlledBrowserProxyPort(): Promise<number> {
  if (proxyPort !== null && proxyServer?.listening) { return proxyPort }
  if (proxyStartPromise) { return proxyStartPromise }
  proxyStartPromise = new Promise<number>((resolve, reject) => {
    const srv = createServer((req, res) => { void handleHttpRequest(req, res) })
    srv.on('connect', (req, socket, head) => { void handleConnect(req, socket as Socket, head) })
    srv.once('error', (err) => {
      proxyStartPromise = null
      reject(err)
    })
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      if (!addr || typeof addr === 'string') {
        srv.close()
        proxyStartPromise = null
        reject(new Error('Failed to bind controlled browser validating proxy.'))
        return
      }
      proxyServer = srv
      proxyPort = addr.port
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
  proxyServer = null
  proxyPort = null
  proxyStartPromise = null
  if (port !== null) { unregisterInternalLoopbackControlPort(port) }
  if (srv) {
    await new Promise<void>((resolve) => { srv.close(() => resolve()) })
  }
}
