// SSRF-pinned, host-bound HTTP(S) client with OAuth2 auto-refresh, allowlisted redirects & binary handling (R2-1).
import { readFetchResponseBytesWithinLimit } from '../../shared/network/fetch-response-body'
import {
  isOAuth2VaultAuthScheme,
  type PelagoVaultHttpMethod,
  type PelagoVaultProxyConfig
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { isPdfHeader } from '../im-bridge/im-bridge-attachments'
import {
  applyVaultAuthInjection,
  assertVaultTargetUrlAllowed,
  sanitizeCallerProxyHeaders,
  withJsonBodyType
} from './pelago-direct-vault-http-guard'
import {
  executePinnedVaultSingleHop,
  isLikelyBinaryVaultResponse,
  resolveNextVaultRedirectHop,
  VAULT_REDIRECT_HTTP_STATUSES,
  type VaultCustomTransport
} from './pelago-direct-vault-http-transport'
import { acquireVaultOAuthAccessToken } from './pelago-direct-vault-oauth'
import { filterSafeResponseHeaders, scrubVaultProxyText } from './pelago-direct-vault-scrubber'
import { containsOutboundSecret, detectCharsetAndDecode } from './pelago-direct-web-url-guard'

export {
  assertVaultTargetUrlAllowed,
  sanitizeCallerProxyHeaders
} from './pelago-direct-vault-http-guard'
export { isLikelyBinaryVaultResponse, VAULT_PROXY_MAX_REDIRECTS } from './pelago-direct-vault-http-transport'

export const VAULT_PROXY_DEFAULT_TIMEOUT_MS = 15_000
export const VAULT_PROXY_MAX_RESPONSE_BYTES = 1024 * 1024
export const VAULT_PROXY_MAX_BINARY_RESPONSE_BYTES = 25 * 1024 * 1024
export const VAULT_PROXY_MAX_REQUEST_BODY_BYTES = 512 * 1024

export type GuardedVaultHttpInput = {
  entryId?: string
  entryUpdatedAt?: number
  rawUrl: string
  method: PelagoVaultHttpMethod
  callerHeaders?: Record<string, string>
  bodyText?: string
  rawBodyBytes?: Uint8Array
  rawBodyContentType?: string
  isMultipart?: boolean
  isReadOnlyGraphqlPost?: boolean
  proxy: PelagoVaultProxyConfig
  secretValue: string
  secondarySecret?: string | null
  loginIdentifier: string
  allEntrySecrets: readonly string[]
  baseVaultSecrets: readonly string[]
  forbiddenLoopbackPorts?: ReadonlySet<number>
  bypassOAuthCache?: boolean
  allowBinaryDownload?: boolean
  expectFileDownload?: boolean
  onPersistRotatedRefreshToken?: (
    rotatedRefreshToken: string,
    previousRefreshToken?: string | null
  ) => Promise<boolean | void>
  timeoutMs?: number
  signal?: AbortSignal
  resolveDns?: AddressLookup
  customTransport?: VaultCustomTransport
}

export type GuardedVaultHttpResult = {
  finalUrl: string
  host: string
  status: number
  contentType: string
  contentDisposition: string
  headers: Record<string, string>
  bodyText: string
  binaryBytes?: Uint8Array
  isBinary: boolean
  byteLength: number
  redirectCount: number
  oauthTokenAcquired?: boolean
  oauthExpiresInSec?: number | null
  extraScrubSecrets: string[]
}

/** Executes an authenticated HTTP(S) call with SSRF pinning, OAuth2 auto-refresh, allowlisted redirects & scrubbing. */
export async function guardedVaultHttpRequest(
  input: GuardedVaultHttpInput
): Promise<GuardedVaultHttpResult> {
  const timeoutMs = Math.max(1_000, Math.min(30_000, input.timeoutMs ?? VAULT_PROXY_DEFAULT_TIMEOUT_MS))
  const baseSecretList = [
    ...new Set([
      ...input.baseVaultSecrets,
      input.secretValue,
      ...(input.secondarySecret ? [input.secondarySecret] : []),
      ...input.allEntrySecrets
    ])
  ].filter(Boolean)

  const initialUrl = assertVaultTargetUrlAllowed(input.rawUrl, input.proxy, {
    baseVaultSecrets: baseSecretList,
    forbiddenLoopbackPorts: input.forbiddenLoopbackPorts
  })
  let safeCallerHeaders = sanitizeCallerProxyHeaders(
    input.callerHeaders,
    input.proxy,
    baseSecretList,
    { isMultipart: input.isMultipart === true }
  )

  let initialBodyBytes: Uint8Array | undefined
  if (input.rawBodyBytes && input.rawBodyBytes.byteLength > 0) {
    if (input.method === 'GET' || input.method === 'HEAD') {
      throw new Error(`HTTP ${input.method} requests cannot include a request body.`)
    }
    initialBodyBytes = input.rawBodyBytes
    if (input.rawBodyContentType) {
      safeCallerHeaders['content-type'] = input.rawBodyContentType
    }
  } else if (input.bodyText !== undefined && input.bodyText.length > 0) {
    if (input.method === 'GET' || input.method === 'HEAD') {
      throw new Error(`HTTP ${input.method} requests cannot include a request body.`)
    }
    if (containsOutboundSecret(input.bodyText, baseSecretList)) {
      throw new Error('Refusing vault proxy request because the request body appears to contain secret material.')
    }
    initialBodyBytes = Buffer.from(input.bodyText, 'utf8')
    if (initialBodyBytes.byteLength > VAULT_PROXY_MAX_REQUEST_BODY_BYTES) {
      throw new Error(`Request body exceeds ${VAULT_PROXY_MAX_REQUEST_BODY_BYTES} byte limit.`)
    }
    safeCallerHeaders = withJsonBodyType(safeCallerHeaders, input.bodyText)
  }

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

  const isOAuth = isOAuth2VaultAuthScheme(input.proxy.authScheme)
  const extraScrubSet = new Set<string>()
  let oauthTokenAcquired = false
  let oauthExpiresInSec: number | null = null

  try {
    const runAttempt = async (forceOAuthRefresh: boolean, failedAccessToken?: string | null) => {
      let oauthAccessToken: string | null = null
      let usedCachedOAuth = false
      if (isOAuth) {
        const acquired = await acquireVaultOAuthAccessToken({
          entryId: input.entryId ?? 'ephemeral',
          entryUpdatedAt: input.entryUpdatedAt,
          proxy: input.proxy,
          loginIdentifier: input.loginIdentifier,
          secretValue: input.secretValue,
          secondarySecret: input.secondarySecret,
          allEntrySecrets: input.allEntrySecrets,
          baseVaultSecrets: input.baseVaultSecrets,
          forbiddenLoopbackPorts: input.forbiddenLoopbackPorts,
          forceRefresh: forceOAuthRefresh,
          failedAccessToken,
          bypassCache: input.bypassOAuthCache,
          onPersistRotatedRefreshToken: input.onPersistRotatedRefreshToken,
          timeoutMs,
          signal: controller.signal,
          resolveDns: input.resolveDns,
          customTransport: input.customTransport
        })
        oauthAccessToken = acquired.accessToken
        usedCachedOAuth = acquired.fromCache
        oauthTokenAcquired = true
        oauthExpiresInSec = acquired.expiresInSec
        for (const s of acquired.extraSecretsToScrub) { extraScrubSet.add(s) }
      }

      let currentUrl = new URL(initialUrl.toString())
      let currentMethod: string = input.method
      let currentHeaders: Record<string, string> = { ...safeCallerHeaders }
      let currentBody: Uint8Array | undefined = initialBodyBytes
      let forwardAuth = true
      let redirectCount = 0

      while (true) {
        const { transportUrl, transportHeaders } = forwardAuth
          ? applyVaultAuthInjection(
              currentUrl, currentHeaders, input.proxy, input.secretValue, input.loginIdentifier,
              { secondarySecret: input.secondarySecret, oauthAccessToken }
            )
          : {
              transportUrl: new URL(currentUrl.toString()),
              transportHeaders: {
                accept: 'application/json, text/plain;q=0.9, text/html;q=0.7, */*;q=0.2',
                'accept-encoding': 'gzip, deflate, br', ...currentHeaders
              }
            }
        const response = await executePinnedVaultSingleHop({
          validatedUrl: currentUrl, transportUrl, method: currentMethod, headers: transportHeaders,
          body: currentBody, proxy: input.proxy, signal: controller.signal, timeoutMs,
          resolveDns: input.resolveDns, customTransport: input.customTransport
        })
        if (response.type === 'opaqueredirect') {
          await response.body?.cancel().catch(() => undefined)
          throw new Error('Vault proxy blocked opaque redirect to prevent credential leakage.')
        }
        if (VAULT_REDIRECT_HTTP_STATUSES.has(response.status)) {
          const location = response.headers.get('location')?.trim() ?? ''
          await response.body?.cancel().catch(() => undefined)
          const hop = resolveNextVaultRedirectHop({
            status: response.status, location, currentUrl, currentMethod, redirectCount,
            proxy: input.proxy, baseVaultSecrets: [...baseSecretList, ...extraScrubSet],
            forbiddenLoopbackPorts: input.forbiddenLoopbackPorts, isReadOnlyGraphqlPost: input.isReadOnlyGraphqlPost
          })
          currentUrl = hop.nextUrl
          if (hop.stripAuthOnRedirect) { forwardAuth = false }
          if (hop.dropBodyAndSwitchToGet) {
            currentMethod = 'GET'
            currentBody = undefined
            delete currentHeaders['content-type']
            delete currentHeaders['content-length']
          }
          redirectCount += 1
          continue
        }
        return { response, finalValidatedUrl: currentUrl, redirectCount, usedCachedOAuth, oauthAccessToken }
      }
    }

    let attempt = await runAttempt(false)
    if (isOAuth && attempt.response.status === 401 && attempt.usedCachedOAuth) {
      await attempt.response.body?.cancel().catch(() => undefined)
      // Do NOT clear cache before retrying so rotated refresh tokens are preserved and concurrent 401s coalesce.
      attempt = await runAttempt(true, attempt.oauthAccessToken)
    }

    const { response, finalValidatedUrl, redirectCount } = attempt
    const is2xx = response.status >= 200 && response.status < 300
    const rawContentType = response.headers.get('content-type') ?? ''
    const rawDisposition = response.headers.get('content-disposition') ?? ''
    const expectBinary =
      is2xx && input.allowBinaryDownload === true && isLikelyBinaryVaultResponse(rawContentType, rawDisposition)
    const maxBytes =
      expectBinary || (is2xx && input.allowBinaryDownload === true && input.expectFileDownload === true)
        ? VAULT_PROXY_MAX_BINARY_RESPONSE_BYTES
        : VAULT_PROXY_MAX_RESPONSE_BYTES
    const bytes = await readFetchResponseBytesWithinLimit(response, maxBytes)

    const injectedSecrets = [
      input.secretValue,
      ...(input.secondarySecret ? [input.secondarySecret] : []),
      ...input.allEntrySecrets,
      ...extraScrubSet
    ].filter(Boolean)
    const basicLogin = input.loginIdentifier || null
    const scrub = (text: string) =>
      scrubVaultProxyText(text, injectedSecrets, basicLogin, input.baseVaultSecrets)
    const mimeOnly = rawContentType.split(';', 1)[0]?.trim() ?? ''
    const safeContentType = scrub(
      /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(mimeOnly) ? mimeOnly : rawContentType
    ).slice(0, 80)
    const safeDisposition = scrub(rawDisposition).slice(0, 240)
    const scrubbedHeaders = filterSafeResponseHeaders(response.headers, scrub)

    const isBinary = is2xx && input.allowBinaryDownload === true && (expectBinary || isPdfHeader(bytes))
    const bodyText = isBinary ? '' : scrub(detectCharsetAndDecode(bytes, rawContentType).text)

    const keepRawBytes = isBinary || (is2xx && input.allowBinaryDownload === true && input.expectFileDownload === true)

    return {
      finalUrl: scrub(finalValidatedUrl.toString()),
      host: finalValidatedUrl.host.toLowerCase(),
      status: response.status,
      contentType: safeContentType,
      contentDisposition: safeDisposition,
      headers: scrubbedHeaders,
      bodyText,
      ...(keepRawBytes ? { binaryBytes: bytes } : {}),
      isBinary,
      byteLength: bytes.byteLength,
      redirectCount,
      ...(isOAuth ? { oauthTokenAcquired, oauthExpiresInSec } : {}),
      extraScrubSecrets: [...extraScrubSet]
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(
      scrubVaultProxyText(msg, [...baseSecretList, ...extraScrubSet], input.loginIdentifier || null, input.baseVaultSecrets)
    )
  } finally {
    clearTimeout(timer)
    input.signal?.removeEventListener('abort', onParentAbort)
  }
}
