// Low-level pinned direct HTTP(S) dial, hop dispatch, abort racing, PAC strictness, and header stripping.
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { fetchWithElectronManualRedirects } from '../host/electron-manual-redirect-fetch'
import {
  assertUpstreamUrlAllowed,
  ModelFabricAddressBlockedError
} from '../model-fabric/model-fabric-address-guard'
import { resolveEnvProxyUrl, sendEnvProxyRequest } from '../model-fabric/model-fabric-env-proxy'
import { buildWebResponseFromIncoming } from '../model-fabric/model-fabric-env-proxy-helpers'
import { stripBracketsAndZone } from '../model-fabric/model-fabric-ip-parsing'
import { getMainHttpClient } from '../network/http-client'
import { isLoopbackIp } from './pelago-direct-web-url-guard'

const SENSITIVE_REDIRECT_HEADERS = new Set([
  'authorization',
  'cookie',
  'proxy-authorization',
  'x-api-key',
  'x-goog-api-key',
  'x-subscription-token',
  'host'
])

/** True only when EVERY PAC directive is an explicit proxy (never allows mixed `PROXY ...; DIRECT` unpinned fallback). */
export function isStrictProxyResolution(resolved: string): boolean {
  const parts = resolved
    .split(';')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length > 0)
  return parts.length > 0 && parts.every((p) => p !== 'DIRECT')
}

export function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('Web request aborted.'))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () =>
      reject(signal.reason instanceof Error ? signal.reason : new Error('Web request aborted.'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      }
    )
  })
}

export function stripCrossOriginHeaders(headers: Record<string, string>): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    if (!SENSITIVE_REDIRECT_HEADERS.has(k.toLowerCase())) {
      next[k] = v
    }
  }
  return next
}

/** Dials a validated URL pinning all SSRF-checked dialable IPs (IPv4-preferred, `agent: false`), supporting GET/POST. */
export function sendPinnedDirectRequest(
  url: URL,
  dialableAddresses: readonly string[],
  headers: Record<string, string>,
  signal: AbortSignal,
  options: { method?: 'GET' | 'POST'; body?: Uint8Array } = {}
): Promise<Response> {
  if (signal.aborted) {
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('Web request aborted.'))
  }
  const method = options.method ?? 'GET'
  const body = options.body
  const reqHeaders: Record<string, string> = { ...headers }
  if (body && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-length')) {
    reqHeaders['content-length'] = String(body.byteLength)
  }
  const expandedAddresses: string[] = []
  for (const rawAddr of dialableAddresses) {
    const clean = stripBracketsAndZone(rawAddr).toLowerCase()
    if (clean === 'localhost') {
      expandedAddresses.push('127.0.0.1', '::1')
    } else if (isIP(clean) !== 0) {
      expandedAddresses.push(clean)
    }
  }
  if (expandedAddresses.length === 0) {
    return Promise.reject(new Error(`No valid numeric IP addresses available for "${url.hostname}".`))
  }
  const entries = [...new Set(expandedAddresses)].map((address) => ({
    address,
    family: (isIP(address) === 6 ? 6 : 4) as 4 | 6
  }))
  const ordered = [...entries.filter((e) => e.family === 4), ...entries.filter((e) => e.family === 6)]
  const primary = ordered[0]!
  return new Promise<Response>((resolve, reject) => {
    const isHttps = url.protocol === 'https:'
    const bareHost = stripBracketsAndZone(url.hostname)
    const port = url.port ? Number.parseInt(url.port, 10) : isHttps ? 443 : 80
    let settled = false
    const finishReject = (err: Error) => {
      if (settled) {
        return
      }
      settled = true
      signal.removeEventListener('abort', onAbort)
      reject(err)
    }
    const reqFn = isHttps ? httpsRequest : httpRequest
    const req = reqFn(
      {
        protocol: url.protocol,
        hostname: bareHost,
        port,
        path: `${url.pathname}${url.search}`,
        method,
        headers: reqHeaders,
        agent: false,
        lookup: (_h, opts, cb) => {
          if (typeof opts === 'object' && opts && opts.all) {
            cb(null, ordered)
          } else {
            cb(null, primary.address, primary.family)
          }
        },
        ...(isHttps && isIP(bareHost) === 0 ? { servername: bareHost } : {})
      },
      (res) => {
        if (settled) {
          res.destroy()
          return
        }
        settled = true
        signal.removeEventListener('abort', onAbort)
        resolve(buildWebResponseFromIncoming(res, req, signal))
      }
    )
    const onAbort = () => {
      req.destroy()
      finishReject(signal.reason instanceof Error ? signal.reason : new Error('Web request aborted.'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    req.on('error', (err) => finishReject(err instanceof Error ? err : new Error(String(err))))
    if (body && body.byteLength > 0) {
      req.end(Buffer.from(body.buffer, body.byteOffset, body.byteLength))
    } else {
      req.end()
    }
  })
}

/** Dials a validated URL via pinned direct GET. */
export function sendPinnedDirectGet(
  url: URL,
  dialableAddresses: readonly string[],
  headers: Record<string, string>,
  signal: AbortSignal
): Promise<Response> {
  return sendPinnedDirectRequest(url, dialableAddresses, headers, signal, { method: 'GET' })
}

async function precheckProxyDnsIfResolvable(
  url: URL,
  signal: AbortSignal,
  allowPrivateNetwork: boolean,
  resolveDns?: AddressLookup
): Promise<void> {
  try {
    const checked = await raceWithAbort(
      assertUpstreamUrlAllowed(url.toString(), { allowPrivateNetwork, resolve: resolveDns }),
      signal
    )
    if (!allowPrivateNetwork && checked.dialableAddresses.some((addr) => isLoopbackIp(addr))) {
      throw new ModelFabricAddressBlockedError(`Web access blocked: "${url.hostname}" resolved to loopback.`)
    }
  } catch (err) {
    if (signal.aborted || err instanceof ModelFabricAddressBlockedError) {
      throw err
    }
  }
}

/** Dispatches one SSRF-checked HTTP(S) hop across custom transport, env proxy, Electron proxy, or pinned direct dial. */
export async function dispatchGuardedWebHop(args: {
  url: URL
  method: 'GET' | 'POST'
  body?: Uint8Array
  headers: Record<string, string>
  signal: AbortSignal
  timeoutMs: number
  allowPrivateNetwork: boolean
  resolveDns?: AddressLookup
  customTransport?: (
    url: URL,
    headers: Record<string, string>,
    signal: AbortSignal,
    init?: { method: 'GET' | 'POST'; body?: Uint8Array }
  ) => Promise<Response>
}): Promise<Response> {
  if (args.customTransport) {
    return args.customTransport(args.url, args.headers, args.signal, {
      method: args.method,
      ...(args.body ? { body: args.body } : {})
    })
  }
  const envProxy = resolveEnvProxyUrl(args.url)
  if (envProxy) {
    await precheckProxyDnsIfResolvable(args.url, args.signal, args.allowPrivateNetwork, args.resolveDns)
    return sendEnvProxyRequest(args.url, envProxy, {
      method: args.method,
      headers: args.headers,
      body: args.body,
      signal: args.signal,
      connectTimeoutMs: args.timeoutMs
    })
  }
  let proxySession: ReturnType<ReturnType<typeof getMainHttpClient>['proxySession']> = null
  try {
    proxySession = getMainHttpClient().proxySession()
  } catch {
    proxySession = null
  }
  if (proxySession) {
    const resolved = await raceWithAbort(
      proxySession.resolveProxy(args.url.toString()).catch(() => 'DIRECT'),
      args.signal
    )
    if (isStrictProxyResolution(resolved)) {
      await precheckProxyDnsIfResolvable(args.url, args.signal, args.allowPrivateNetwork, args.resolveDns)
      return fetchWithElectronManualRedirects(
        args.url.toString(),
        {
          method: args.method,
          headers: args.headers,
          ...(args.body ? { body: Buffer.from(args.body) } : {}),
          signal: args.signal
        },
        proxySession
      )
    }
  }
  const checked = await raceWithAbort(
    assertUpstreamUrlAllowed(args.url.toString(), {
      allowPrivateNetwork: args.allowPrivateNetwork,
      resolve: args.resolveDns
    }),
    args.signal
  )
  if (
    checked.dialableAddresses.length === 0 ||
    (!args.allowPrivateNetwork && checked.dialableAddresses.some((addr) => isLoopbackIp(addr)))
  ) {
    throw new Error(`Web access blocked: "${args.url.hostname}" resolved to a loopback or non-public address.`)
  }
  return sendPinnedDirectRequest(args.url, checked.dialableAddresses, args.headers, args.signal, {
    method: args.method,
    body: args.body
  })
}
