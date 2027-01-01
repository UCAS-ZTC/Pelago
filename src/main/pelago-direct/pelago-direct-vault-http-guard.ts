// Target-URL host binding, SSRF precheck, caller header sanitization, and auth injection for Vault Proxy (P3-2).
import {
  isOAuth2VaultAuthScheme,
  isPrivateOrLoopbackHostname,
  isValidVaultAuthHeaderName,
  isValidVaultHeaderPrefix,
  isValidVaultQueryParamName,
  matchesVaultAllowedHost,
  type PelagoVaultProxyConfig
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import { assertUpstreamUrlSyntacticallyAllowed } from '../model-fabric/model-fabric-address-guard'
import { stripBracketsAndZone } from '../model-fabric/model-fabric-ip-parsing'
import {
  assertPublicWebUrlSyntactic,
  containsOutboundSecret,
  isLoopbackIp
} from './pelago-direct-web-url-guard'

const FORBIDDEN_CALLER_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'upgrade',
  'keep-alive',
  'proxy-connection',
  'te',
  'trailer',
  'expect',
  'x-http-method-override',
  'x-method-override',
  'x-http-method',
  'x-original-url',
  'x-rewrite-url',
  'x-forwarded-host',
  'forwarded'
])
const SAFE_HEADER_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const FORBIDDEN_HEADER_VAL_RE = /[^\t\x20-\x7e]/
const FORBIDDEN_CTRL_RE = /\p{Cc}/u

export function defaultVaultHttpPort(url: URL): number {
  if (url.port) {
    return Number.parseInt(url.port, 10)
  }
  return url.protocol === 'https:' ? 443 : 80
}

/** Validates target URL against vault `allowedHosts`, HTTPS/SSRF rules, and forbidden internal control-plane ports. */
export function assertVaultTargetUrlAllowed(
  rawUrl: string,
  proxy: PelagoVaultProxyConfig,
  options: {
    baseVaultSecrets?: readonly string[]
    forbiddenLoopbackPorts?: ReadonlySet<number>
  } = {}
): URL {
  const trimmed = rawUrl.trim()
  if (!trimmed || /\p{Cc}/u.test(trimmed)) {
    throw new Error('vault_http_request requires a clean non-empty http(s) URL.')
  }
  if (!proxy.enabled) {
    throw new Error('Controlled execution proxy is disabled on this credential.')
  }
  if (proxy.allowedHosts.length === 0) {
    throw new Error('Credential proxy requires at least one bound allowed host before execution.')
  }
  if (containsOutboundSecret(trimmed, options.baseVaultSecrets)) {
    throw new Error('Refusing vault proxy request because the URL appears to contain secret material.')
  }
  const url = !proxy.allowPrivateNetwork
    ? assertPublicWebUrlSyntactic(trimmed, {
        enforceDomainPolicy: false,
        vaultSecrets: options.baseVaultSecrets
      })
    : assertUpstreamUrlSyntacticallyAllowed(trimmed, { allowPrivateNetwork: true }).url
  const bare = stripBracketsAndZone(url.hostname).toLowerCase().replace(/\.+$/, '')
  if (!proxy.allowPrivateNetwork && url.protocol !== 'https:') {
    throw new Error('Vault proxy requires https:// for public endpoints to prevent cleartext credential leakage.')
  }
  if (proxy.allowPrivateNetwork && !isPrivateOrLoopbackHostname(bare) && url.protocol !== 'https:') {
    throw new Error('Vault proxy requires https:// for non-private endpoints.')
  }
  if (!matchesVaultAllowedHost(url, proxy.allowedHosts, proxy.allowPrivateNetwork)) {
    throw new Error(
      `Target host "${url.host}" is not in this credential's bound allowedHosts (${proxy.allowedHosts.join(', ')}).`
    )
  }
  if (
    options.forbiddenLoopbackPorts?.size &&
    (bare === 'localhost' || bare.endsWith('.localhost') || isLoopbackIp(bare)) &&
    options.forbiddenLoopbackPorts.has(defaultVaultHttpPort(url))
  ) {
    throw new Error('Refusing vault proxy request to Pelago internal control-plane loopback port.')
  }
  return url
}

export function sanitizeCallerProxyHeaders(
  raw: Record<string, string> | undefined,
  proxy: PelagoVaultProxyConfig,
  baseSecrets: readonly string[],
  options: { isMultipart?: boolean } = {}
): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw) {
    return out
  }
  const blockedInjected = new Set<string>()
  if (
    (proxy.authScheme === 'header' ||
      proxy.authScheme === 'dual_header' ||
      isOAuth2VaultAuthScheme(proxy.authScheme)) &&
    proxy.headerName?.trim()
  ) {
    blockedInjected.add(proxy.headerName.trim().toLowerCase())
  }
  if (proxy.authScheme === 'dual_header' && proxy.secondaryHeaderName?.trim()) {
    blockedInjected.add(proxy.secondaryHeaderName.trim().toLowerCase())
  }
  for (const [key, val] of Object.entries(raw)) {
    const k = key.trim()
    const lower = k.toLowerCase()
    if (!SAFE_HEADER_KEY_RE.test(k)) {
      throw new Error(`Invalid request header name "${k.slice(0, 40)}".`)
    }
    if (Object.hasOwn(out, lower)) {
      throw new Error(`Duplicate caller header "${k}" (case-insensitive) is not allowed.`)
    }
    if (
      FORBIDDEN_CALLER_HEADERS.has(lower) ||
      blockedInjected.has(lower) ||
      (options.isMultipart && lower === 'content-type')
    ) {
      throw new Error(`Caller header "${k}" is forbidden on vault_http_request.`)
    }
    const cleanVal = String(val).trim()
    if (FORBIDDEN_HEADER_VAL_RE.test(cleanVal)) {
      throw new Error(`Header "${k}" contains forbidden control or non-ASCII characters.`)
    }
    if (containsOutboundSecret(cleanVal, baseSecrets)) {
      throw new Error(`Refusing vault proxy request because header "${k}" appears to contain secret material.`)
    }
    out[lower] = cleanVal
  }
  return out
}

function setNormalizedHeader(target: Record<string, string>, name: string, value: string): void {
  const lower = name.trim().toLowerCase()
  for (const existing of Object.keys(target)) {
    if (existing.toLowerCase() === lower) {
      delete target[existing]
    }
  }
  target[lower] = value
}

export function applyVaultAuthInjection(
  url: URL,
  headers: Record<string, string>,
  proxy: PelagoVaultProxyConfig,
  secretValue: string,
  loginIdentifier: string,
  options: { secondarySecret?: string | null; oauthAccessToken?: string | null } = {}
): { transportUrl: URL; transportHeaders: Record<string, string> } {
  const isOAuth = isOAuth2VaultAuthScheme(proxy.authScheme)
  if (!isOAuth && proxy.authScheme !== 'query' && proxy.authScheme !== 'basic' && FORBIDDEN_HEADER_VAL_RE.test(secretValue)) {
    throw new Error('Vault credential secret contains control or non-ASCII characters forbidden in HTTP headers.')
  }
  if (proxy.authScheme === 'basic' && (FORBIDDEN_CTRL_RE.test(loginIdentifier) || FORBIDDEN_CTRL_RE.test(secretValue))) {
    throw new Error('Vault Basic credentials contain control characters forbidden in HTTP headers.')
  }
  const transportUrl = new URL(url.toString())
  const transportHeaders: Record<string, string> = {
    accept: 'application/json, text/plain;q=0.9, text/html;q=0.7, */*;q=0.2',
    'accept-encoding': 'gzip, deflate, br',
    ...headers
  }
  if (proxy.authScheme === 'bearer') {
    setNormalizedHeader(transportHeaders, 'authorization', `Bearer ${secretValue}`)
  } else if (proxy.authScheme === 'basic') {
    const token = Buffer.from(`${loginIdentifier}:${secretValue}`, 'utf8').toString('base64')
    setNormalizedHeader(transportHeaders, 'authorization', `Basic ${token}`)
  } else if (proxy.authScheme === 'header') {
    if (!proxy.headerName || !isValidVaultAuthHeaderName(proxy.headerName)) {
      throw new Error('Custom auth header scheme requires a valid headerName on the credential.')
    }
    const prefix = proxy.headerPrefix ?? ''
    if (prefix && !isValidVaultHeaderPrefix(prefix)) {
      throw new Error('Custom auth header prefix contains invalid characters.')
    }
    setNormalizedHeader(transportHeaders, proxy.headerName, `${prefix}${secretValue}`)
  } else if (proxy.authScheme === 'dual_header') {
    if (
      !proxy.headerName ||
      !proxy.secondaryHeaderName ||
      !isValidVaultAuthHeaderName(proxy.headerName) ||
      !isValidVaultAuthHeaderName(proxy.secondaryHeaderName)
    ) {
      throw new Error('Dual-header auth scheme requires valid primary and secondary header names.')
    }
    const secondary = options.secondarySecret?.trim() ?? ''
    if (!secondary) {
      throw new Error('Dual-header auth scheme requires both primary and secondary secret values.')
    }
    if (FORBIDDEN_HEADER_VAL_RE.test(secondary)) {
      throw new Error('Vault secondary secret contains control or non-ASCII characters forbidden in HTTP headers.')
    }
    const primaryPrefix = proxy.headerPrefix ?? ''
    const secondaryPrefix = proxy.secondaryHeaderPrefix ?? ''
    if ((primaryPrefix && !isValidVaultHeaderPrefix(primaryPrefix)) || (secondaryPrefix && !isValidVaultHeaderPrefix(secondaryPrefix))) {
      throw new Error('Dual-header auth prefix contains invalid characters.')
    }
    setNormalizedHeader(transportHeaders, proxy.headerName, `${primaryPrefix}${secretValue}`)
    setNormalizedHeader(transportHeaders, proxy.secondaryHeaderName, `${secondaryPrefix}${secondary}`)
  } else if (proxy.authScheme === 'query') {
    if (!proxy.headerName || !isValidVaultQueryParamName(proxy.headerName)) {
      throw new Error('Query auth scheme requires a valid parameter name on the credential.')
    }
    const targetLower = proxy.headerName.toLowerCase()
    for (const existingKey of Array.from(transportUrl.searchParams.keys())) {
      if (existingKey.toLowerCase() === targetLower) {
        transportUrl.searchParams.delete(existingKey)
      }
    }
    transportUrl.searchParams.set(proxy.headerName, secretValue)
  } else if (isOAuth) {
    const token = options.oauthAccessToken?.trim() ?? ''
    if (!token || FORBIDDEN_HEADER_VAL_RE.test(token)) {
      throw new Error('OAuth2 access token is missing or invalid.')
    }
    const targetHeader = proxy.headerName?.trim() || 'authorization'
    if (!isValidVaultAuthHeaderName(targetHeader)) {
      throw new Error('OAuth2 auth header name is invalid.')
    }
    const defaultPrefix = targetHeader.toLowerCase() === 'authorization' ? 'Bearer ' : ''
    const prefix = proxy.headerPrefix ?? defaultPrefix
    if (prefix && !isValidVaultHeaderPrefix(prefix)) {
      throw new Error('OAuth2 auth header prefix contains invalid characters.')
    }
    setNormalizedHeader(transportHeaders, targetHeader, `${prefix}${token}`)
  }
  return { transportUrl, transportHeaders }
}

/** Says that a JSON body is JSON where the caller did not name a type: many services refuse the request otherwise.
 *  The headers were already checked; a type the caller gave is never changed. */
export function withJsonBodyType(headers: Record<string, string>, bodyText: string): Record<string, string> {
  if (!/^\s*[{[]/.test(bodyText) || Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
    return headers
  }
  try {
    JSON.parse(bodyText)
  } catch {
    return headers
  }
  return { ...headers, 'content-type': 'application/json' }
}
