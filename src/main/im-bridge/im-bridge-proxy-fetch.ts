// Electron-free SSRF-guarded upstream fetch supporting Desktop system proxy, env proxy & DNS-pinned DIRECT fallback.
import { isIP } from 'node:net'
import {
  isExplicitLoopbackHost,
  isForbiddenHostLabel
} from '../../shared/model-fabric/model-fabric-url-normalization'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { assertUpstreamUrlAllowed } from '../model-fabric/model-fabric-address-guard'
import {
  createDefaultEnvProxyFetch,
  resolveEnvProxyUrl
} from '../model-fabric/model-fabric-env-proxy'
import {
  createGuardedUpstreamFetch,
  type UpstreamFetchFn
} from '../model-fabric/model-fabric-pinned-fetch'
import { getMainHttpClient } from '../network/http-client'

const DEFAULT_CONNECT_TIMEOUT_MS = 30_000

export function isDirectProxyResolution(resolved: string): boolean {
  const parts = resolved
    .split(';')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length > 0)
  if (parts.length === 0 || parts[0] === 'DIRECT') {
    return true
  }
  return !/^(?:PROXY|HTTPS|SOCKS|SOCKS4|SOCKS5)\s+\S+/.test(parts[0]!)
}

function abortReasonOf(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('Request aborted.')
}

/**
 * Validates URL scheme, credentials, forbidden host labels, and literal IP SSRF rules WITHOUT
 * performing local OS DNS resolution (which fails on ISP DNS-poisoned domains behind a proxy tunnel).
 */
async function validateProxiedImUrl(
  rawUrl: string,
  allowPrivateNetwork?: boolean
): Promise<{ url: URL; isLoopback: boolean }> {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new Error('Upstream URL is malformed.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Unsupported URL scheme: ${url.protocol}`)
  }
  if (url.username || url.password) {
    throw new Error('Upstream URL must not contain embedded credentials.')
  }
  if (isForbiddenHostLabel(url.hostname)) {
    throw new Error(`Blocked upstream hostname: ${url.hostname}`)
  }
  if (isExplicitLoopbackHost(url.hostname)) {
    return { url, isLoopback: true }
  }
  const bare = url.hostname.replace(/^\[(.*)\]$/, '$1')
  if (isIP(bare) !== 0) {
    // Literal IP targets still undergo full IMDS/private-LAN validation without triggering OS DNS.
    await assertUpstreamUrlAllowed(rawUrl, { allowPrivateNetwork })
  }
  return { url, isLoopback: false }
}

async function sendThroughProxyFetch(
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
  url: string,
  input: Parameters<UpstreamFetchFn>[0]
): Promise<Response> {
  const timeoutMs = input.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS
  const timeoutCtrl = new AbortController()
  const timer = setTimeout(() => {
    timeoutCtrl.abort(new Error(`Upstream connection timed out after ${timeoutMs}ms.`))
  }, timeoutMs)
  timer.unref?.()
  const signal = input.signal
    ? AbortSignal.any([input.signal, timeoutCtrl.signal])
    : timeoutCtrl.signal
  let response: Response
  try {
    response = await fetchImpl(url, {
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

/**
 * Builds an SSRF-guarded upstream fetcher for IM channels:
 * - Resolves Electron system proxy & env proxy BEFORE local OS DNS so DNS-poisoned domains
 *   (e.g. `api.telegram.org`) are tunneled safely without failing local ISP DNS pre-checks.
 * - Retains URL scheme, credential, forbidden-host, and literal-IP/IMDS checks before proxying.
 * - Direct connections always execute strict local DNS resolution + DNS-pinned dialing.
 */
export function createImUpstreamFetch(options: {
  useSystemProxy: boolean
  resolveDns?: AddressLookup
}): UpstreamFetchFn {
  const directPinned = createGuardedUpstreamFetch({
    resolveDns: options.resolveDns,
    proxyFetch: null
  })
  const defaultEnvProxyFetch = createDefaultEnvProxyFetch()

  return async (input) => {
    const validated = await validateProxiedImUrl(input.url, input.allowPrivateNetwork)
    if (validated.isLoopback) {
      return directPinned(input)
    }

    const httpClient = getMainHttpClient()
    const proxySession = httpClient.proxySession()
    if (options.useSystemProxy && proxySession) {
      const resolvedProxy = await proxySession
        .resolveProxy(validated.url.toString())
        .catch(() => 'DIRECT')
      if (!isDirectProxyResolution(resolvedProxy)) {
        return sendThroughProxyFetch(
          (url, init) => httpClient.fetch(url, init),
          validated.url.toString(),
          input
        )
      }
    }

    if (resolveEnvProxyUrl(validated.url) !== null) {
      return sendThroughProxyFetch(defaultEnvProxyFetch, validated.url.toString(), input)
    }

    return directPinned(input)
  }
}
