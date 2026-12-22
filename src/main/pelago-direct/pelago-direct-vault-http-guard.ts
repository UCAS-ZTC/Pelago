// Target-URL host binding, SSRF precheck, caller header sanitization, and auth injection for Vault Proxy (P3-2).
import {
  isPrivateOrLoopbackHostname,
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
  baseSecrets: readonly string[]
): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw) {
    return out
  }
  const injectedHeaderLower =
    proxy.authScheme === 'header' ? (proxy.headerName ?? '').toLowerCase() : ''
  for (const [key, val] of Object.entries(raw)) {
    const k = key.trim()
    const lower = k.toLowerCase()
    if (!SAFE_HEADER_KEY_RE.test(k)) {
      throw new Error(`Invalid request header name "${k.slice(0, 40)}".`)
    }
    if (FORBIDDEN_CALLER_HEADERS.has(lower) || (injectedHeaderLower && lower === injectedHeaderLower)) {
      throw new Error(`Caller header "${k}" is forbidden on vault_http_request.`)
    }
    const cleanVal = String(val).trim()
    if (/[\r\n\0]/.test(cleanVal)) {
      throw new Error(`Header "${k}" contains forbidden control characters.`)
    }
    if (containsOutboundSecret(cleanVal, baseSecrets)) {
      throw new Error(`Refusing vault proxy request because header "${k}" appears to contain secret material.`)
    }
    out[lower] = cleanVal
  }
  return out
}

export function applyVaultAuthInjection(
  url: URL,
  headers: Record<string, string>,
  proxy: PelagoVaultProxyConfig,
  secretValue: string,
  loginIdentifier: string
): { transportUrl: URL; transportHeaders: Record<string, string> } {
  if (proxy.authScheme !== 'query' && /[\r\n\0]/.test(secretValue)) {
    throw new Error('Vault credential secret contains control characters forbidden in HTTP headers.')
  }
  if (proxy.authScheme === 'basic' && /[\r\n\0]/.test(loginIdentifier)) {
    throw new Error('Vault login identifier contains control characters forbidden in HTTP headers.')
  }
  const transportUrl = new URL(url.toString())
  const transportHeaders: Record<string, string> = {
    accept: 'application/json, text/plain;q=0.9, text/html;q=0.7, */*;q=0.2',
    'accept-encoding': 'gzip, deflate, br',
    ...headers
  }
  if (proxy.authScheme === 'bearer') {
    transportHeaders.authorization = `Bearer ${secretValue}`
  } else if (proxy.authScheme === 'basic') {
    const token = Buffer.from(`${loginIdentifier}:${secretValue}`, 'utf8').toString('base64')
    transportHeaders.authorization = `Basic ${token}`
  } else if (proxy.authScheme === 'header') {
    if (!proxy.headerName) {
      throw new Error('Custom auth header scheme requires headerName on the credential.')
    }
    transportHeaders[proxy.headerName] = secretValue
  } else if (proxy.authScheme === 'query') {
    if (!proxy.headerName) {
      throw new Error('Query auth scheme requires a parameter name on the credential.')
    }
    transportUrl.searchParams.set(proxy.headerName, secretValue)
  }
  return { transportUrl, transportHeaders }
}
