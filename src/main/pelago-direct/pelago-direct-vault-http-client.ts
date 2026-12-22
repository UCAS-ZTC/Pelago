// SSRF-pinned, host-bound, redirect-refusing HTTP(S) transport for Controlled Vault Execution Proxy (P3-2).
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { readFetchResponseBytesWithinLimit } from '../../shared/network/fetch-response-body'
import {
  isPrivateOrLoopbackHostname,
  type PelagoVaultHttpMethod,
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
  applyVaultAuthInjection,
  assertVaultTargetUrlAllowed,
  defaultVaultHttpPort,
  sanitizeCallerProxyHeaders
} from './pelago-direct-vault-http-guard'
import { filterSafeResponseHeaders, scrubVaultProxyText } from './pelago-direct-vault-scrubber'
import { raceWithAbort } from './pelago-direct-web-http-hop'
import { containsOutboundSecret, detectCharsetAndDecode, isLoopbackIp } from './pelago-direct-web-url-guard'

export { assertVaultTargetUrlAllowed, sanitizeCallerProxyHeaders } from './pelago-direct-vault-http-guard'

export const VAULT_PROXY_DEFAULT_TIMEOUT_MS = 15_000
export const VAULT_PROXY_MAX_RESPONSE_BYTES = 1024 * 1024
export const VAULT_PROXY_MAX_REQUEST_BODY_BYTES = 512 * 1024

export type GuardedVaultHttpInput = {
  rawUrl: string
  method: PelagoVaultHttpMethod
  callerHeaders?: Record<string, string>
  bodyText?: string
  proxy: PelagoVaultProxyConfig
  secretValue: string
  loginIdentifier: string
  allEntrySecrets: readonly string[]
  baseVaultSecrets: readonly string[]
  forbiddenLoopbackPorts?: ReadonlySet<number>
  timeoutMs?: number
  signal?: AbortSignal
  resolveDns?: AddressLookup
  customTransport?: (
    url: URL,
    init: { method: string; headers: Record<string, string>; body?: Uint8Array; signal: AbortSignal }
  ) => Promise<Response>
}

export type GuardedVaultHttpResult = {
  finalUrl: string
  host: string
  status: number
  contentType: string
  headers: Record<string, string>
  bodyText: string
  byteLength: number
}

function sendPinnedVaultRequest(
  url: URL,
  dialableAddresses: readonly string[],
  init: { method: string; headers: Record<string, string>; body?: Uint8Array; signal: AbortSignal }
): Promise<Response> {
  if (init.signal.aborted) {
    return Promise.reject(
      init.signal.reason instanceof Error ? init.signal.reason : new Error('Request aborted.')
    )
  }
  const entries = dialableAddresses.map((address) => ({
    address,
    family: (isIP(address) === 6 ? 6 : 4) as 4 | 6
  }))
  const ordered = [...entries.filter((e) => e.family === 4), ...entries.filter((e) => e.family === 6)]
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

/** Executes one host-injected authenticated HTTP(S) call with strict SSRF, no redirects, and expanded secret scrubbing. */
export async function guardedVaultHttpRequest(
  input: GuardedVaultHttpInput
): Promise<GuardedVaultHttpResult> {
  const timeoutMs = Math.max(1_000, Math.min(30_000, input.timeoutMs ?? VAULT_PROXY_DEFAULT_TIMEOUT_MS))
  const allCheckSecrets = [...new Set([...input.baseVaultSecrets, input.secretValue, ...input.allEntrySecrets])]
  const validatedUrl = assertVaultTargetUrlAllowed(input.rawUrl, input.proxy, {
    baseVaultSecrets: allCheckSecrets,
    forbiddenLoopbackPorts: input.forbiddenLoopbackPorts
  })
  const safeCallerHeaders = sanitizeCallerProxyHeaders(
    input.callerHeaders,
    input.proxy,
    allCheckSecrets
  )
  let bodyBytes: Uint8Array | undefined
  if (input.bodyText !== undefined && input.bodyText.length > 0) {
    if (input.method === 'GET' || input.method === 'HEAD') {
      throw new Error(`HTTP ${input.method} requests cannot include a request body.`)
    }
    if (containsOutboundSecret(input.bodyText, allCheckSecrets)) {
      throw new Error('Refusing vault proxy request because the request body appears to contain secret material.')
    }
    bodyBytes = Buffer.from(input.bodyText, 'utf8')
    if (bodyBytes.byteLength > VAULT_PROXY_MAX_REQUEST_BODY_BYTES) {
      throw new Error(`Request body exceeds ${VAULT_PROXY_MAX_REQUEST_BODY_BYTES} byte limit.`)
    }
  }
  const { transportUrl, transportHeaders } = applyVaultAuthInjection(
    validatedUrl,
    safeCallerHeaders,
    input.proxy,
    input.secretValue,
    input.loginIdentifier
  )

  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new Error(`Vault proxy request timed out after ${timeoutMs}ms.`)),
    timeoutMs
  )
  timer.unref?.()
  const onParentAbort = () =>
    controller.abort(input.signal?.reason ?? new Error('Vault proxy request aborted.'))
  if (input.signal?.aborted) {
    clearTimeout(timer)
    throw input.signal.reason instanceof Error
      ? input.signal.reason
      : new Error('Vault proxy request aborted.')
  }
  input.signal?.addEventListener('abort', onParentAbort, { once: true })

  try {
    let response: Response
    if (input.customTransport) {
      response = await input.customTransport(transportUrl, {
        method: input.method,
        headers: transportHeaders,
        body: bodyBytes,
        signal: controller.signal
      })
    } else {
      const bareHost = stripBracketsAndZone(validatedUrl.hostname).toLowerCase().replace(/\.+$/, '')
      const explicitLoopback = bareHost === 'localhost' || isLoopbackIp(bareHost)
      const isPrivateTarget = explicitLoopback || isPrivateOrLoopbackHostname(bareHost)
      const envProxy = isPrivateTarget ? null : resolveEnvProxyUrl(transportUrl)
      if (envProxy) {
        const dnsCheck = await raceWithAbort(
          assertUpstreamUrlAllowed(validatedUrl.toString(), {
            allowPrivateNetwork: input.proxy.allowPrivateNetwork,
            resolve: input.resolveDns
          }),
          controller.signal
        )
        if (!input.proxy.allowPrivateNetwork && dnsCheck.dialableAddresses.some((a) => isLoopbackIp(a))) {
          throw new ModelFabricAddressBlockedError(
            `Vault proxy blocked loopback DNS answer for "${validatedUrl.hostname}".`
          )
        }
        response = await sendEnvProxyRequest(transportUrl, envProxy, {
          method: input.method,
          headers: transportHeaders,
          body: bodyBytes,
          signal: controller.signal,
          connectTimeoutMs: timeoutMs
        })
      } else {
        const checked = await raceWithAbort(
          assertUpstreamUrlAllowed(validatedUrl.toString(), {
            allowPrivateNetwork: input.proxy.allowPrivateNetwork,
            resolve: input.resolveDns
          }),
          controller.signal
        )
        const hasLoopback = checked.dialableAddresses.some((addr) => isLoopbackIp(addr))
        if (
          checked.dialableAddresses.length === 0 ||
          (hasLoopback && (!input.proxy.allowPrivateNetwork || !explicitLoopback))
        ) {
          throw new Error(`Vault proxy blocked non-public or DNS-rebound address for "${validatedUrl.hostname}".`)
        }
        response = await sendPinnedVaultRequest(transportUrl, checked.dialableAddresses, {
          method: input.method,
          headers: transportHeaders,
          body: bodyBytes,
          signal: controller.signal
        })
      }
    }

    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(
        `Vault proxy blocked HTTP ${response.status || 'opaque'} redirect to prevent credential leakage.`
      )
    }
    const rawContentType = response.headers.get('content-type') ?? ''
    const bytes = await readFetchResponseBytesWithinLimit(response, VAULT_PROXY_MAX_RESPONSE_BYTES)
    const decoded = detectCharsetAndDecode(bytes, rawContentType)
    const injectedSecrets = [input.secretValue, ...input.allEntrySecrets]
    const basicLogin = input.loginIdentifier || null
    const mimeOnly = rawContentType.split(';', 1)[0]?.trim() ?? ''
    const safeContentType = scrubVaultProxyText(
      /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(mimeOnly) ? mimeOnly : rawContentType.slice(0, 80),
      injectedSecrets,
      basicLogin,
      input.baseVaultSecrets
    )
    const scrubbedBody = scrubVaultProxyText(decoded.text, injectedSecrets, basicLogin, input.baseVaultSecrets)
    const safeHeaders = filterSafeResponseHeaders(response.headers)
    const scrubbedHeaders: Record<string, string> = {}
    for (const [k, v] of Object.entries(safeHeaders)) {
      scrubbedHeaders[k] = scrubVaultProxyText(v, injectedSecrets, basicLogin, input.baseVaultSecrets)
    }
    return {
      finalUrl: validatedUrl.toString(),
      host: validatedUrl.host.toLowerCase(),
      status: response.status,
      contentType: safeContentType,
      headers: scrubbedHeaders,
      bodyText: scrubbedBody,
      byteLength: bytes.byteLength
    }
  } finally {
    clearTimeout(timer)
    input.signal?.removeEventListener('abort', onParentAbort)
  }
}
