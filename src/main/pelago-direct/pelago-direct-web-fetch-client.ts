// SSRF-hardened, redirect-validating, proxy-aware HTTP(S) client for Pelago Direct web_search & web_fetch.
import { extname } from 'node:path'
import {
  detectLegacyOfficeFormat,
  formatLegacyOfficeConversionHint
} from '../../shared/ztc-bots/pelago-legacy-office'
import {
  readFetchResponseBytesUpToLimit,
  readFetchResponseBytesWithinLimit
} from '../../shared/network/fetch-response-body'
import { normalizeSearxngBaseUrl } from '../../shared/ztc-bots/pelago-web-search-config'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { assertUpstreamUrlSyntacticallyAllowed } from '../model-fabric/model-fabric-address-guard'
import { stripBracketsAndZone } from '../model-fabric/model-fabric-ip-parsing'
import { collectInternalControlLoopbackPorts } from './pelago-direct-vault-precheck'
import {
  detectSupportedWebDocumentKind,
  extensionFromDisposition,
  hasValidDocumentMagicBytes,
  readAndSniffGenericWebResponse,
  WEB_FETCH_MAX_DOC_BYTES,
  type SupportedWebDocumentKind
} from './pelago-direct-web-doc-sniff'
import { dispatchGuardedWebHop, stripCrossOriginHeaders } from './pelago-direct-web-http-hop'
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
  method?: 'GET' | 'POST'
  body?: string
  domainPolicy?: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
  enforceDomainPolicy?: boolean
  /** When set (e.g. Mode C approval), redirects may not cross to an unapproved host. */
  allowedRedirectHost?: string
  /** Allows hosted PDF/DOCX/XLSX/PPTX binary responses up to 10 MiB for Channel 2 parsing. */
  allowBinaryDocuments?: boolean
  /** Truncates oversized text/HTML responses cleanly at `maxBytes` instead of throwing. */
  truncateOversizedText?: boolean
  /** Strictly for owner-configured SearXNG endpoints (still blocks IMDS & forces maxRedirects=0). */
  allowOwnerConfiguredPrivateHost?: boolean
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
  headers?: Record<string, string>
  vaultSecrets?: readonly string[]
  signal?: AbortSignal
  resolveDns?: AddressLookup
  /** Test-only transport injection (still runs full URL/domain/redirect validation). */
  customTransport?: (
    url: URL,
    headers: Record<string, string>,
    signal: AbortSignal,
    init?: { method: 'GET' | 'POST'; body?: Uint8Array }
  ) => Promise<Response>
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
  truncatedByByteCap?: boolean
  detectedDocumentKind?: SupportedWebDocumentKind
  rawBytes?: Uint8Array
}

function hasAsciiControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

function validateInitialUrl(rawUrl: string, options: GuardedWebFetchOptions): URL {
  if (options.allowOwnerConfiguredPrivateHost) {
    const trimmed = rawUrl.trim()
    if (!trimmed || hasAsciiControlChar(trimmed) || containsOutboundSecret(trimmed, options.vaultSecrets)) {
      throw new Error('Refusing outbound web request because the URL is invalid or contains secret material.')
    }
    const { url, isLoopback } = assertUpstreamUrlSyntacticallyAllowed(trimmed, {
      allowPrivateNetwork: true
    })
    const checkedOrigin = normalizeSearxngBaseUrl(url.origin)
    if (!checkedOrigin.url) {
      throw new Error(checkedOrigin.error ?? 'Blocked owner-configured search endpoint URL.')
    }
    const bare = stripBracketsAndZone(url.hostname).toLowerCase().replace(/\.+$/, '')
    const port = url.port ? Number.parseInt(url.port, 10) : url.protocol === 'https:' ? 443 : 80
    if ((isLoopback || bare === 'localhost' || isLoopbackIp(bare)) && collectInternalControlLoopbackPorts().has(port)) {
      throw new Error('Refusing search request to Pelago internal control-plane loopback port.')
    }
    return url
  }
  return assertPublicWebUrlSyntactic(rawUrl, options)
}

/** Fetches a public HTTP(S) text or supported document resource with per-hop SSRF/domain validation & caps. */
export async function guardedWebFetch(
  rawUrl: string,
  options: GuardedWebFetchOptions = {}
): Promise<GuardedWebFetchResult> {
  const timeoutMs = Math.max(1_000, Math.min(30_000, options.timeoutMs ?? WEB_FETCH_DEFAULT_TIMEOUT_MS))
  const maxBytes = Math.max(4_096, Math.min(4 * 1024 * 1024, options.maxBytes ?? WEB_FETCH_MAX_BYTES))
  const maxRedirects = options.allowOwnerConfiguredPrivateHost
    ? 0
    : Math.max(0, Math.min(8, options.maxRedirects ?? WEB_FETCH_MAX_REDIRECTS))
  let hopMethod: 'GET' | 'POST' = options.method ?? 'GET'
  let hopBody: Uint8Array | undefined =
    hopMethod === 'POST' && typeof options.body === 'string'
      ? new TextEncoder().encode(options.body)
      : undefined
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
    let currentUrl = validateInitialUrl(rawUrl, options)
    let redirectCount = 0
    let response: Response | null = null
    while (true) {
      response = await dispatchGuardedWebHop({
        url: currentUrl,
        method: hopMethod,
        body: hopBody,
        headers: hopHeaders,
        signal: controller.signal,
        timeoutMs,
        allowPrivateNetwork: options.allowOwnerConfiguredPrivateHost === true,
        resolveDns: options.resolveDns,
        customTransport: options.customTransport
      })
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
        if (hopMethod === 'POST') {
          throw new Error('Blocked cross-origin redirect on POST web request for security.')
        }
      }
      if (hopMethod === 'POST' && (response.status === 301 || response.status === 302 || response.status === 303)) {
        hopMethod = 'GET'
        hopBody = undefined
      }
      currentUrl = nextUrl
      redirectCount += 1
    }
    const contentType = response.headers.get('content-type') ?? ''
    const contentDisposition = response.headers.get('content-disposition') ?? ''
    if (response.status >= 400) {
      let errorSample = ''
      let errorCharset = 'utf-8'
      let errorBytes = 0
      try {
        const errSlice = await readFetchResponseBytesUpToLimit(response, 8_192)
        errorBytes = errSlice.bytes.byteLength
        const decodedErr = detectCharsetAndDecode(errSlice.bytes, contentType, {
          trimmedAtByteCap: errSlice.truncated
        })
        errorSample = decodedErr.text
        errorCharset = decodedErr.charset
      } catch {
        await response.body?.cancel().catch(() => undefined)
      }
      return {
        url: rawUrl.trim(),
        finalUrl: currentUrl.toString(),
        status: response.status,
        contentType,
        charset: errorCharset,
        bodyText: errorSample,
        byteLength: errorBytes,
        redirectCount
      }
    }
    const docKind =
      options.allowBinaryDocuments && response.status >= 200 && response.status < 300
        ? detectSupportedWebDocumentKind(contentType, currentUrl.pathname, contentDisposition)
        : null
    if (docKind) {
      const bytes = await readFetchResponseBytesWithinLimit(response, WEB_FETCH_MAX_DOC_BYTES)
      if (!contentType.trim() && !hasValidDocumentMagicBytes(bytes, docKind)) {
        const ole2Fallback = detectLegacyOfficeFormat({ bytes })
        if (ole2Fallback) {
          throw new Error(formatLegacyOfficeConversionHint(currentUrl.pathname || currentUrl.hostname, ole2Fallback, 'bilingual'))
        }
        const clamped = bytes.byteLength > maxBytes ? bytes.subarray(0, maxBytes) : bytes
        const truncatedHtml = bytes.byteLength > maxBytes
        const decoded = detectCharsetAndDecode(clamped, 'text/html', { trimmedAtByteCap: truncatedHtml })
        return {
          url: rawUrl.trim(), finalUrl: currentUrl.toString(), status: response.status,
          contentType: 'text/html', charset: decoded.charset, bodyText: decoded.text,
          byteLength: clamped.byteLength, redirectCount, ...(truncatedHtml ? { truncatedByByteCap: true } : {})
        }
      }
      return {
        url: rawUrl.trim(), finalUrl: currentUrl.toString(), status: response.status,
        contentType, charset: 'binary', bodyText: '', byteLength: bytes.byteLength,
        redirectCount, detectedDocumentKind: docKind, rawBytes: bytes
      }
    }
    if (response.status >= 200 && response.status < 300) {
      const bareMime = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
      const isGeneric = !bareMime || ['application/octet-stream', 'binary/octet-stream', 'application/download', 'application/zip', 'text/plain'].includes(bareMime)
      const candidateExt = isGeneric ? extname(currentUrl.pathname) || extensionFromDisposition(contentDisposition) : ''
      const legacyWebDoc = detectLegacyOfficeFormat({ ext: candidateExt, mime: contentType })
      if (legacyWebDoc) {
        await response.body?.cancel().catch(() => undefined)
        throw new Error(formatLegacyOfficeConversionHint(currentUrl.pathname || currentUrl.hostname, legacyWebDoc, 'bilingual'))
      }
      const supportedText = isSupportedTextContentType(contentType)
      if (!supportedText || (options.allowBinaryDocuments && isGeneric)) {
        if (options.allowBinaryDocuments && isGeneric) {
          const sniffed = await readAndSniffGenericWebResponse({
            response, rawUrl, currentUrl, contentType, redirectCount, supportedText,
            truncateOversizedText: options.truncateOversizedText, maxBytes
          })
          if (sniffed) { return sniffed }
        } else {
          await response.body?.cancel().catch(() => undefined)
        }
        throw new Error(`Unsupported binary content type "${bareMime.slice(0, 80) || 'binary'}" for webpage reader.`)
      }
    }
    const readRes = options.truncateOversizedText
      ? await readFetchResponseBytesUpToLimit(response, maxBytes)
      : { bytes: await readFetchResponseBytesWithinLimit(response, maxBytes), truncated: false }
    if (response.status >= 200 && response.status < 300) {
      const ole2Body = detectLegacyOfficeFormat({ bytes: readRes.bytes })
      if (ole2Body) {
        throw new Error(formatLegacyOfficeConversionHint(currentUrl.pathname || currentUrl.hostname, ole2Body, 'bilingual'))
      }
    }
    const decoded = detectCharsetAndDecode(readRes.bytes, contentType, {
      trimmedAtByteCap: readRes.truncated
    })
    return {
      url: rawUrl.trim(),
      finalUrl: currentUrl.toString(),
      status: response.status,
      contentType,
      charset: decoded.charset,
      bodyText: decoded.text,
      byteLength: readRes.bytes.byteLength,
      redirectCount,
      ...(readRes.truncated ? { truncatedByByteCap: true } : {})
    }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onParentAbort)
  }
}
