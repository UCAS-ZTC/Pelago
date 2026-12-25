// LAN IPv4/IPv6 discovery, Host-header validation, and Electron system-proxy-aware A2A upstream transport.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { isExplicitLoopbackHost } from '../../shared/model-fabric/model-fabric-url-normalization'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import {
  createGuardedUpstreamFetch,
  type UpstreamFetchFn
} from '../model-fabric/model-fabric-pinned-fetch'
import { getMainHttpClient } from '../network/http-client'
import {
  registerInternalLoopbackControlPort,
  unregisterInternalLoopbackControlPort
} from '../pelago-direct/internal-loopback-ports'
import { assertProxiedUrlSsrfPrecheck } from '../security/proxied-url-ssrf-precheck'
import { formatA2aJsonRpcError, PelagoA2aHttpError } from './pelago-a2a-server-auth'

const DEFAULT_CONNECT_TIMEOUT_MS = 30_000
const SAFE_HOST_HEADER_RE = /^(?:\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(?::\d{1,5})?$/

function isPrivateRfc1918Ipv4(ip: string): boolean {
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) {
    return true
  }
  const m = /^172\.(\d+)\./.exec(ip)
  if (!m) {
    return false
  }
  const second = Number(m[1])
  return second >= 16 && second <= 31
}

/** Detects the host's primary non-internal, non-link-local LAN IPv4 address (preferring RFC 1918). */
export function detectActiveLanIpv4(): string | null {
  const ifaces = networkInterfaces()
  const preferred: string[] = []
  const fallback: string[] = []
  for (const entries of Object.values(ifaces)) {
    if (!entries) {
      continue
    }
    for (const entry of entries) {
      if (entry.internal || entry.family !== 'IPv4') {
        continue
      }
      const addr = entry.address
      if (!addr || addr.startsWith('169.254.') || addr.startsWith('127.') || addr === '0.0.0.0') {
        continue
      }
      if (isPrivateRfc1918Ipv4(addr)) {
        preferred.push(addr)
      } else {
        fallback.push(addr)
      }
    }
  }
  return preferred[0] ?? fallback[0] ?? null
}

/** Collects all active non-internal IPv4 and non-link-local IPv6 addresses bound to this host's interfaces. */
export function detectActiveLanAddresses(): ReadonlySet<string> {
  const ifaces = networkInterfaces()
  const active = new Set<string>()
  for (const entries of Object.values(ifaces)) {
    if (!entries) {
      continue
    }
    for (const entry of entries) {
      if (entry.internal) {
        continue
      }
      const raw = entry.address?.split('%')[0]?.trim().toLowerCase()
      if (!raw || raw === '0.0.0.0' || raw === '::') {
        continue
      }
      if (entry.family === 'IPv4') {
        if (raw.startsWith('127.') || raw.startsWith('169.254.')) {
          continue
        }
        active.add(raw)
      } else if (entry.family === 'IPv6') {
        if (raw === '::1' || raw.startsWith('fe80:')) {
          continue
        }
        active.add(raw)
      }
    }
  }
  return active
}

/** Validates an inbound HTTP `Host` header strictly before reflecting it into an Agent Card URL. */
export function parseSafeHttpHostHeader(rawHost: string | undefined): string | null {
  if (typeof rawHost !== 'string') {
    return null
  }
  const trimmed = rawHost.trim()
  if (!trimmed || trimmed.length > 255 || !SAFE_HOST_HEADER_RE.test(trimmed)) {
    return null
  }
  try {
    const parsed = new URL(`http://${trimmed}`)
    const bare = parsed.hostname.replace(/^\[(.*)\]$/, '$1')
    if (!bare || bare === '0.0.0.0' || bare === '::') {
      return null
    }
    if (parsed.port) {
      const portNum = Number(parsed.port)
      if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
        return null
      }
    }
    return parsed.host
  } catch {
    return null
  }
}

function isDirectProxyResolution(resolved: string): boolean {
  return resolved
    .split(';')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length > 0)
    .every((entry) => entry === 'DIRECT')
}

function abortReasonOf(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('A2A request aborted.')
}

/**
 * Builds the default A2A outbound fetch transport:
 * - Honors Electron desktop `proxySession()` when a non-DIRECT system proxy is configured for non-loopback hosts,
 *   enforcing shared SSRF precheck (DNS rebinding, IMDS, single-label names, internal loopback control ports).
 * - Falls back to DNS-pinned SSRF-guarded fetch (which also honors `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY`).
 */
export function createA2aDefaultUpstreamFetch(options: { resolveDns?: AddressLookup } = {}): UpstreamFetchFn {
  const guardedDirect = createGuardedUpstreamFetch({
    resolveDns: options.resolveDns,
    allowA2aLoopbackPeers: true
  })
  return async (input) => {
    const httpClient = getMainHttpClient()
    const proxySession = httpClient.proxySession()
    if (!proxySession) {
      return guardedDirect(input)
    }
    let parsed: URL
    try {
      parsed = new URL(input.url)
    } catch {
      return guardedDirect(input)
    }
    if (isExplicitLoopbackHost(parsed.hostname)) {
      return guardedDirect(input)
    }
    const resolvedProxy = await proxySession
      .resolveProxy(parsed.toString())
      .catch(() => 'DIRECT')
    if (isDirectProxyResolution(resolvedProxy)) {
      return guardedDirect(input)
    }
    const { url: safeUrl } = await assertProxiedUrlSsrfPrecheck(input.url, {
      allowPrivateNetwork: input.allowPrivateNetwork,
      allowA2aLoopbackPeers: input.allowPrivateNetwork === true,
      resolveDns: options.resolveDns,
      signal: input.signal
    })
    const timeoutMs = input.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS
    const timeoutCtrl = new AbortController()
    const timer = setTimeout(() => {
      timeoutCtrl.abort(new Error(`Remote A2A connection timed out after ${timeoutMs}ms.`))
    }, timeoutMs)
    timer.unref?.()
    const signal = input.signal
      ? AbortSignal.any([input.signal, timeoutCtrl.signal])
      : timeoutCtrl.signal
    let response: Response
    try {
      response = await httpClient.fetch(safeUrl.toString(), {
        method: input.method,
        headers: input.headers,
        body: input.body ? Buffer.from(input.body) : undefined,
        redirect: 'manual',
        signal
      })
    } finally {
      clearTimeout(timer)
    }
    if (input.signal?.aborted || timeoutCtrl.signal.aborted) {
      await response.body?.cancel().catch(() => undefined)
      throw abortReasonOf(input.signal?.aborted ? input.signal : timeoutCtrl.signal)
    }
    if (
      response.type === 'opaqueredirect' ||
      response.status === 0 ||
      (response.status >= 300 && response.status < 400)
    ) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(`Upstream redirect (${response.status}) blocked for security.`)
    }
    return response
  }
}

export function closeA2aHttpServer(server: Server): Promise<void> {
  server.closeAllConnections?.()
  return new Promise<void>((resolve) => server.close(() => resolve()))
}

export function bindA2aHttpServer(args: {
  bindHost: '127.0.0.1' | '0.0.0.0'
  port: number
  isStale: () => boolean
  onRequest: (req: IncomingMessage, res: ServerResponse) => Promise<void>
  onRuntimeError: (message: string) => void
}): Promise<{ server: Server; port: number } | null> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      void args.onRequest(req, res).catch(() => {
        if (!res.destroyed && !res.writableEnded) {
          res.destroy()
        }
      })
    })
    server.headersTimeout = 10_000
    server.requestTimeout = 30_000
    server.keepAliveTimeout = 5_000
    server.maxConnections = 64

    const onBootError = (err: Error) => {
      args.onRuntimeError(err.message)
      reject(err)
    }
    server.once('error', onBootError)
    server.listen(args.port, args.bindHost, () => {
      server.off('error', onBootError)
      if (args.isStale()) {
        void closeA2aHttpServer(server).then(() => resolve(null))
        return
      }
      server.on('error', (err) => args.onRuntimeError(err.message))
      const addr = server.address()
      const boundPort = typeof addr === 'object' && addr ? addr.port : args.port
      if (boundPort > 0) {
        registerInternalLoopbackControlPort(boundPort, 'a2a')
        server.once('close', () => unregisterInternalLoopbackControlPort(boundPort))
      }
      resolve({ server, port: boundPort })
    })
  })
}

export function writeA2aHttpError(
  req: IncomingMessage,
  res: ServerResponse,
  error: unknown,
  jsonHeaders: Record<string, string>
): void {
  if (res.destroyed || res.writableEnded) {
    return
  }
  if (res.headersSent) {
    res.end()
    return
  }
  const isHttpErr = error instanceof PelagoA2aHttpError
  const headers =
    isHttpErr && error.options?.closeConnection ? { ...jsonHeaders, Connection: 'close' } : jsonHeaders
  res.writeHead(isHttpErr ? error.status : 500, headers)
  res.end(
    formatA2aJsonRpcError(
      isHttpErr ? (error.options?.rpcId ?? null) : null,
      isHttpErr ? error.rpcCode : -32603,
      isHttpErr ? error.message : 'Internal A2A server error.'
    ),
    () => {
      if (isHttpErr && error.options?.closeConnection) {
        req.socket?.destroy()
      }
    }
  )
}
