// Low-level SSRF-pinned, DNS-validated HTTP(S) single-hop transport shared by Vault Proxy & OAuth2 (R2-1).
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import {
  isPrivateOrLoopbackHostname,
  type PelagoVaultProxyConfig
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import {
  assertUpstreamUrlAllowed,
  ModelFabricAddressBlockedError
} from '../model-fabric/model-fabric-address-guard'
import { resolveEnvProxyUrl, sendEnvProxyRequest } from '../model-fabric/model-fabric-env-proxy'
import { buildWebResponseFromIncoming } from '../model-fabric/model-fabric-env-proxy-helpers'
import { stripBracketsAndZone } from '../model-fabric/model-fabric-ip-parsing'
import {
  hasGraphqlControlQueryParams,
  isGraphqlEndpointPath
} from './pelago-direct-vault-graphql'
import { assertVaultTargetUrlAllowed, defaultVaultHttpPort } from './pelago-direct-vault-http-guard'
import { raceWithAbort } from './pelago-direct-web-http-hop'
import { isLoopbackIp } from './pelago-direct-web-url-guard'

export const VAULT_PROXY_MAX_REDIRECTS = 3
export const VAULT_REDIRECT_HTTP_STATUSES = new Set([301, 302, 303, 307, 308])

const BINARY_MIME_PREFIXES = [
  'application/pdf',
  'application/zip',
  'application/x-zip-compressed',
  'application/octet-stream',
  'application/vnd.openxmlformats-officedocument.',
  'application/vnd.ms-excel',
  'application/msword',
  'application/vnd.ms-powerpoint',
  'audio/',
  'video/'
] as const

export function isLikelyBinaryVaultResponse(contentType: string, contentDisposition: string): boolean {
  const mime = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (mime.startsWith('image/') && mime !== 'image/svg+xml') {
    return true
  }
  if (BINARY_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))) {
    return true
  }
  return /^\s*attachment\b/i.test(contentDisposition)
}

/** Validates and resolves a 3xx redirect hop strictly within the SAME credential's `allowedHosts` (max 3 hops). */
export function resolveNextVaultRedirectHop(input: {
  status: number
  location: string
  currentUrl: URL
  currentMethod: string
  redirectCount: number
  proxy: PelagoVaultProxyConfig
  baseVaultSecrets: readonly string[]
  forbiddenLoopbackPorts?: ReadonlySet<number>
  isReadOnlyGraphqlPost?: boolean
}): { nextUrl: URL; dropBodyAndSwitchToGet: boolean; stripAuthOnRedirect: boolean } {
  if (!input.location) {
    throw new Error(`Vault proxy blocked HTTP ${input.status} redirect with missing Location header.`)
  }
  if (input.redirectCount >= VAULT_PROXY_MAX_REDIRECTS) {
    throw new Error(
      `Vault proxy blocked HTTP ${input.status} redirect: exceeded maximum ${VAULT_PROXY_MAX_REDIRECTS} hops.`
    )
  }
  let resolvedNext: URL
  try {
    resolvedNext = new URL(input.location, input.currentUrl)
  } catch {
    throw new Error(`Vault proxy blocked HTTP ${input.status} redirect with invalid Location URL.`)
  }
  if (input.currentUrl.protocol === 'https:' && resolvedNext.protocol !== 'https:') {
    throw new Error(
      `Vault proxy blocked HTTP ${input.status} redirect that downgrades HTTPS to ${resolvedNext.protocol}.`
    )
  }
  if (input.proxy.authScheme === 'query' && input.proxy.headerName) {
    const lowerParam = input.proxy.headerName.toLowerCase()
    for (const k of Array.from(resolvedNext.searchParams.keys())) {
      if (k.toLowerCase() === lowerParam) {
        resolvedNext.searchParams.delete(k)
      }
    }
  }
  let validatedNext: URL
  try {
    validatedNext = assertVaultTargetUrlAllowed(resolvedNext.toString(), input.proxy, {
      baseVaultSecrets: input.baseVaultSecrets,
      forbiddenLoopbackPorts: input.forbiddenLoopbackPorts
    })
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'disallowed redirect host'
    throw new Error(`Vault proxy blocked HTTP ${input.status} redirect: ${detail}`)
  }
  const dropBodyAndSwitchToGet =
    (input.status === 303 && input.currentMethod !== 'HEAD') ||
    ((input.status === 301 || input.status === 302) && input.currentMethod === 'POST')
  if (
    input.isReadOnlyGraphqlPost &&
    !dropBodyAndSwitchToGet &&
    input.currentMethod === 'POST' &&
    (!isGraphqlEndpointPath(validatedNext.toString()) || hasGraphqlControlQueryParams(validatedNext.toString()))
  ) {
    throw new Error(
      `Vault proxy blocked HTTP ${input.status} redirect of a read-only GraphQL POST to a non-GraphQL endpoint.`
    )
  }
  const stripAuthOnRedirect = validatedNext.origin !== input.currentUrl.origin
  return { nextUrl: validatedNext, dropBodyAndSwitchToGet, stripAuthOnRedirect }
}

export type VaultCustomTransport = (
  url: URL,
  init: { method: string; headers: Record<string, string>; body?: Uint8Array; signal: AbortSignal }
) => Promise<Response>

export function sendPinnedVaultRequest(
  url: URL,
  dialableAddresses: readonly string[],
  init: { method: string; headers: Record<string, string>; body?: Uint8Array; signal: AbortSignal }
): Promise<Response> {
  if (init.signal.aborted) {
    return Promise.reject(
      init.signal.reason instanceof Error ? init.signal.reason : new Error('Request aborted.')
    )
  }
  const entries = dialableAddresses.map((rawAddr) => {
    // Node net.Socket custom lookup requires concrete IP literals; map 'localhost' sentinel to 127.0.0.1.
    const address = isIP(rawAddr) === 0 && rawAddr.toLowerCase() === 'localhost' ? '127.0.0.1' : rawAddr
    return {
      address,
      family: (isIP(address) === 6 ? 6 : 4) as 4 | 6
    }
  })
  const ordered = [
    ...entries.filter((e) => e.family === 4),
    ...entries.filter((e) => e.family === 6)
  ]
  const primary = ordered[0]!
  return new Promise<Response>((resolve, reject) => {
    const isHttps = url.protocol === 'https:'
    const bareHost = stripBracketsAndZone(url.hostname)
    const headers: Record<string, string> = { ...init.headers }
    if (
      init.body &&
      init.body.byteLength > 0 &&
      !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')
    ) {
      headers['content-length'] = String(init.body.byteLength)
    }
    let settled = false
    const finishReject = (err: Error) => {
      if (settled) {
        return
      }
      settled = true
      init.signal.removeEventListener('abort', onAbort)
      reject(err)
    }
    const req = (isHttps ? httpsRequest : httpRequest)(
      {
        protocol: url.protocol,
        hostname: bareHost,
        port: defaultVaultHttpPort(url),
        path: `${url.pathname}${url.search}`,
        method: init.method,
        headers,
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
        init.signal.removeEventListener('abort', onAbort)
        resolve(buildWebResponseFromIncoming(res, req, init.signal))
      }
    )
    const onAbort = () => {
      req.destroy()
      finishReject(
        init.signal.reason instanceof Error ? init.signal.reason : new Error('Request aborted.')
      )
    }
    init.signal.addEventListener('abort', onAbort, { once: true })
    req.on('error', (err) => finishReject(err instanceof Error ? err : new Error(String(err))))
    if (init.body && init.body.byteLength > 0) {
      req.end(Buffer.from(init.body.buffer, init.body.byteOffset, init.body.byteLength))
    } else {
      req.end()
    }
  })
}

/** Sends one DNS-pinned / env-proxy-guarded HTTP(S) hop without automatic redirects. */
export async function executePinnedVaultSingleHop(input: {
  validatedUrl: URL
  transportUrl: URL
  method: string
  headers: Record<string, string>
  body?: Uint8Array
  proxy: Pick<PelagoVaultProxyConfig, 'allowPrivateNetwork'>
  signal: AbortSignal
  timeoutMs: number
  resolveDns?: AddressLookup
  customTransport?: VaultCustomTransport
}): Promise<Response> {
  if (input.customTransport) {
    return input.customTransport(input.transportUrl, {
      method: input.method,
      headers: input.headers,
      body: input.body,
      signal: input.signal
    })
  }
  const bareHost = stripBracketsAndZone(input.validatedUrl.hostname)
    .toLowerCase()
    .replace(/\.+$/, '')
  const explicitLoopback = bareHost === 'localhost' || isLoopbackIp(bareHost)
  const isPrivateTarget = explicitLoopback || isPrivateOrLoopbackHostname(bareHost)
  const envProxy = isPrivateTarget ? null : resolveEnvProxyUrl(input.transportUrl)
  if (envProxy) {
    const dnsCheck = await raceWithAbort(
      assertUpstreamUrlAllowed(input.validatedUrl.toString(), {
        allowPrivateNetwork: input.proxy.allowPrivateNetwork,
        resolve: input.resolveDns
      }),
      input.signal
    )
    if (
      !input.proxy.allowPrivateNetwork &&
      dnsCheck.dialableAddresses.some((a) => isLoopbackIp(a))
    ) {
      throw new ModelFabricAddressBlockedError(
        `Vault proxy blocked loopback DNS answer for "${input.validatedUrl.hostname}".`
      )
    }
    return sendEnvProxyRequest(input.transportUrl, envProxy, {
      method: input.method,
      headers: input.headers,
      body: input.body,
      signal: input.signal,
      connectTimeoutMs: input.timeoutMs
    })
  }
  const checked = await raceWithAbort(
    assertUpstreamUrlAllowed(input.validatedUrl.toString(), {
      allowPrivateNetwork: input.proxy.allowPrivateNetwork,
      resolve: input.resolveDns
    }),
    input.signal
  )
  const hasLoopback = checked.dialableAddresses.some((addr) => isLoopbackIp(addr))
  if (
    checked.dialableAddresses.length === 0 ||
    (hasLoopback && (!input.proxy.allowPrivateNetwork || !explicitLoopback))
  ) {
    throw new Error(
      `Vault proxy blocked non-public or DNS-rebound address for "${input.validatedUrl.hostname}".`
    )
  }
  return sendPinnedVaultRequest(input.transportUrl, checked.dialableAddresses, {
    method: input.method,
    headers: input.headers,
    body: input.body,
    signal: input.signal
  })
}
