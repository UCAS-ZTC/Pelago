// Electron-free SSRF-guarded upstream fetch supporting Desktop system proxy, env proxy & DNS-pinned DIRECT fallback.
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { assertUpstreamUrlSyntacticallyAllowed } from '../model-fabric/model-fabric-address-guard'
import {
  createDefaultEnvProxyFetch,
  resolveEnvProxyUrl
} from '../model-fabric/model-fabric-env-proxy'
import {
  createGuardedUpstreamFetch,
  type UpstreamFetchFn
} from '../model-fabric/model-fabric-pinned-fetch'
import { getMainHttpClient } from '../network/http-client'
import {
  assertNotInternalLoopbackControlTarget,
  assertProxiedUrlSsrfPrecheck
} from '../security/proxied-url-ssrf-precheck'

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
 * - Runs shared proxy SSRF precheck (scheme, credentials, single-label/private suffixes, internal loopback control ports,
 *   and local DNS rebinding check while allowing FakeIP 198.18/15 and split-DNS ENOTFOUND for public domains like api.telegram.org).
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
    const syntactic = assertUpstreamUrlSyntacticallyAllowed(input.url, {
      allowPrivateNetwork: input.allowPrivateNetwork
    })
    assertNotInternalLoopbackControlTarget(syntactic.url)
    if (syntactic.isLoopback) {
      return directPinned(input)
    }

    const httpClient = getMainHttpClient()
    const proxySession = httpClient.proxySession()
    if (options.useSystemProxy && proxySession) {
      const resolvedProxy = await proxySession
        .resolveProxy(syntactic.url.toString())
        .catch(() => 'DIRECT')
      if (!isDirectProxyResolution(resolvedProxy)) {
        const { url } = await assertProxiedUrlSsrfPrecheck(input.url, {
          allowPrivateNetwork: input.allowPrivateNetwork,
          resolveDns: options.resolveDns,
          signal: input.signal
        })
        return sendThroughProxyFetch(
          (targetUrl, init) => httpClient.fetch(targetUrl, init),
          url.toString(),
          input
        )
      }
    }

    if (resolveEnvProxyUrl(syntactic.url) !== null) {
      const { url } = await assertProxiedUrlSsrfPrecheck(input.url, {
        allowPrivateNetwork: input.allowPrivateNetwork,
        resolveDns: options.resolveDns,
        signal: input.signal
      })
      return sendThroughProxyFetch(defaultEnvProxyFetch, url.toString(), input)
    }

    return directPinned(input)
  }
}
