// SSRF-hardened, redirect-validating, proxy-aware HTTP(S) client for Pelago Direct web_search & web_fetch.
import { readFetchResponseBytesWithinLimit } from '../../shared/network/fetch-response-body'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { fetchWithElectronManualRedirects } from '../host/electron-manual-redirect-fetch'
import {
  assertUpstreamUrlAllowed,
  ModelFabricAddressBlockedError
} from '../model-fabric/model-fabric-address-guard'
import { resolveEnvProxyUrl, sendEnvProxyRequest } from '../model-fabric/model-fabric-env-proxy'
import { getMainHttpClient } from '../network/http-client'
import {
  isStrictProxyResolution,
  raceWithAbort,
  sendPinnedDirectGet,
  stripCrossOriginHeaders
} from './pelago-direct-web-http-hop'
import {
  assertPublicWebUrlSyntactic,
  containsOutboundSecret,
  detectCharsetAndDecode,
  isLoopbackIp,
  isSupportedTextContentType
} from './pelago-direct-web-url-guard'

export { assertPublicWebUrlSyntactic, containsOutboundSecret }

export const WEB_FETCH_DEFAULT_TIMEOUT_MS = 15_000
export const WEB_FETCH_MAX_REDIRECTS = 5
export const WEB_FETCH_MAX_BYTES = 2 * 1024 * 1024

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

const DEFAULT_WEB_HEADERS: Readonly<Record<string, string>> = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,application/json;q=0.8,*/*;q=0.2',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  'accept-encoding': 'gzip, deflate, br'
}

export type GuardedWebFetchOptions = {
  domainPolicy?: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
  enforceDomainPolicy?: boolean
  /** When set (e.g. Mode C approval), redirects may not cross to an unapproved host. */
  allowedRedirectHost?: string
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
  headers?: Record<string, string>
  vaultSecrets?: readonly string[]
  signal?: AbortSignal
  resolveDns?: AddressLookup
  /** Test-only transport injection (still runs full URL/domain/redirect validation). */
  customTransport?: (url: URL, headers: Record<string, string>, signal: AbortSignal) => Promise<Response>
}

export type GuardedWebFetchResult = {
  url: string
  finalUrl: string
  status: number
  contentType: string
  charset: string
  bodyText: string
  byteLength: number
  redirectCount: number
}

async function precheckProxyDnsIfResolvable(
  url: URL,
  signal: AbortSignal,
  resolveDns?: AddressLookup
): Promise<void> {
  try {
    const checked = await raceWithAbort(
      assertUpstreamUrlAllowed(url.toString(), { allowPrivateNetwork: false, resolve: resolveDns }),
      signal
    )
    if (checked.dialableAddresses.some((addr) => isLoopbackIp(addr))) {
      throw new ModelFabricAddressBlockedError(`Web access blocked: "${url.hostname}" resolved to loopback.`)
    }
  } catch (err) {
    if (signal.aborted || err instanceof ModelFabricAddressBlockedError) {
      throw err
    }
  }
}

async function dispatchSingleHop(
  url: URL,
  headers: Record<string, string>,
  signal: AbortSignal,
  timeoutMs: number,
  options: GuardedWebFetchOptions
): Promise<Response> {
  if (options.customTransport) {
    return options.customTransport(url, headers, signal)
  }
  // Prefer Node env-proxy transport when HTTP(S)_PROXY is set so NODE_EXTRA_CA_CERTS & custom corporate CAs work.
  const envProxy = resolveEnvProxyUrl(url)
  if (envProxy) {
    await precheckProxyDnsIfResolvable(url, signal, options.resolveDns)
    return sendEnvProxyRequest(url, envProxy, { method: 'GET', headers, signal, connectTimeoutMs: timeoutMs })
  }
  let proxySession: ReturnType<ReturnType<typeof getMainHttpClient>['proxySession']> = null
  try {
    proxySession = getMainHttpClient().proxySession()
  } catch {
    proxySession = null
  }
  if (proxySession) {
    const resolved = await raceWithAbort(
      proxySession.resolveProxy(url.toString()).catch(() => 'DIRECT'),
      signal
    )
    if (isStrictProxyResolution(resolved)) {
      await precheckProxyDnsIfResolvable(url, signal, options.resolveDns)
      return fetchWithElectronManualRedirects(url.toString(), { headers, signal }, proxySession)
    }
  }
  const checked = await raceWithAbort(
    assertUpstreamUrlAllowed(url.toString(), { allowPrivateNetwork: false, resolve: options.resolveDns }),
    signal
  )
  if (checked.dialableAddresses.length === 0 || checked.dialableAddresses.some((addr) => isLoopbackIp(addr))) {
    throw new Error(`Web access blocked: "${url.hostname}" resolved to a loopback or non-public address.`)
  }
  return sendPinnedDirectGet(url, checked.dialableAddresses, headers, signal)
}

/** Fetches a public HTTP(S) text resource with per-hop SSRF/domain validation, timeouts, and byte caps. */
export async function guardedWebFetch(
  rawUrl: string,
  options: GuardedWebFetchOptions = {}
): Promise<GuardedWebFetchResult> {
  const timeoutMs = Math.max(1_000, Math.min(30_000, options.timeoutMs ?? WEB_FETCH_DEFAULT_TIMEOUT_MS))
  const maxBytes = Math.max(4_096, Math.min(4 * 1024 * 1024, options.maxBytes ?? WEB_FETCH_MAX_BYTES))
  const maxRedirects = Math.max(0, Math.min(8, options.maxRedirects ?? WEB_FETCH_MAX_REDIRECTS))
  let hopHeaders: Record<string, string> = { ...DEFAULT_WEB_HEADERS, ...options.headers }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`Web request timed out after ${timeoutMs}ms.`)), timeoutMs)
  timer.unref?.()
  const onParentAbort = () => controller.abort(options.signal?.reason ?? new Error('Web request aborted.'))
  if (options.signal?.aborted) {
    clearTimeout(timer)
    throw options.signal.reason instanceof Error ? options.signal.reason : new Error('Web request aborted.')
  }
  options.signal?.addEventListener('abort', onParentAbort, { once: true })

  try {
    let currentUrl = assertPublicWebUrlSyntactic(rawUrl, options)
    let redirectCount = 0
    let response: Response | null = null
    while (true) {
      response = await dispatchSingleHop(currentUrl, hopHeaders, controller.signal, timeoutMs, options)
      if (response.type === 'opaqueredirect' || response.status === 0) {
        await response.body?.cancel().catch(() => undefined)
        throw new Error('Blocked opaque redirect response for security.')
      }
      if (!REDIRECT_STATUSES.has(response.status)) {
        break
      }
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => undefined)
      if (!location) {
        throw new Error(`Redirect (${response.status}) missing Location header.`)
      }
      if (redirectCount >= maxRedirects) {
        throw new Error(`Too many redirects (exceeded limit of ${maxRedirects}).`)
      }
      let nextUrlStr: string
      try {
        nextUrlStr = new URL(location, currentUrl).toString()
      } catch {
        throw new Error('Redirect target URL is malformed.')
      }
      const nextUrl = assertPublicWebUrlSyntactic(nextUrlStr, options)
      if (options.allowedRedirectHost && nextUrl.hostname.toLowerCase() !== options.allowedRedirectHost.toLowerCase()) {
        throw new Error(
          `Blocked cross-host redirect to "${nextUrl.hostname}" outside Founder-approved host "${options.allowedRedirectHost}".`
        )
      }
      if (nextUrl.origin !== currentUrl.origin) {
        hopHeaders = stripCrossOriginHeaders(hopHeaders)
      }
      currentUrl = nextUrl
      redirectCount += 1
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (response.status >= 400) {
      await response.body?.cancel().catch(() => undefined)
      return {
        url: rawUrl.trim(),
        finalUrl: currentUrl.toString(),
        status: response.status,
        contentType,
        charset: 'utf-8',
        bodyText: '',
        byteLength: 0,
        redirectCount
      }
    }
    if (response.status >= 200 && response.status < 300 && !isSupportedTextContentType(contentType)) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(
        `Unsupported binary content type "${contentType.split(';', 1)[0]?.trim().slice(0, 80) || 'binary'}" for webpage reader.`
      )
    }
    const bytes = await readFetchResponseBytesWithinLimit(response, maxBytes)
    const decoded = detectCharsetAndDecode(bytes, contentType)
    return {
      url: rawUrl.trim(),
      finalUrl: currentUrl.toString(),
      status: response.status,
      contentType,
      charset: decoded.charset,
      bodyText: decoded.text,
      byteLength: bytes.byteLength,
      redirectCount
    }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onParentAbort)
  }
}
