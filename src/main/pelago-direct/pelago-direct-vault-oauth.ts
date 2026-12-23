// Single-flight OAuth2 token exchange & auto-refresh for Controlled Vault Proxy (R2-1).
import { readFetchResponseBytesWithinLimit } from '../../shared/network/fetch-response-body'
import {
  isOAuth2VaultAuthScheme,
  type PelagoVaultProxyConfig
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { assertVaultTargetUrlAllowed } from './pelago-direct-vault-http-guard'
import {
  executePinnedVaultSingleHop,
  type VaultCustomTransport
} from './pelago-direct-vault-http-transport'
import {
  buildVaultOAuthTokenExchangeRequest,
  clearInFlightVaultOAuthExchange,
  computeVaultOAuthCacheKey,
  deleteSealedVaultOAuthCache,
  ensureVaultOAuthInvalidationHook,
  FORBIDDEN_OAUTH_PATH_KEYS,
  getInFlightVaultOAuthExchange,
  getVaultOAuthCacheGeneration,
  invalidateVaultOAuthTokenCache,
  readNestedOAuthField,
  readSealedVaultOAuthCache,
  setInFlightVaultOAuthExchange,
  writeSealedVaultOAuthCache
} from './pelago-direct-vault-oauth-cache'
import { scrubVaultProxyText } from './pelago-direct-vault-scrubber'
import { raceWithAbort } from './pelago-direct-web-http-hop'

export { invalidateVaultOAuthTokenCache }

const OAUTH2_TOKEN_MAX_RESPONSE_BYTES = 256 * 1024
const OAUTH2_TOKEN_MAX_CHARS = 8_192
const OAUTH2_DEFAULT_EXPIRES_IN_SEC = 3_600
const OAUTH2_MAX_EXPIRES_IN_SEC = 7 * 86_400
const FORBIDDEN_CTRL_RE = /\p{Cc}/u
const FORBIDDEN_TOKEN_CHAR_RE = /[^\x21-\x7e]/

export type AcquiredVaultOAuthToken = {
  accessToken: string
  expiresInSec: number
  fromCache: boolean
  extraSecretsToScrub: string[]
}

/** Acquires (or returns OS-encrypted cached) OAuth2 access token with single-flight locking & SSRF pinning. */
export async function acquireVaultOAuthAccessToken(input: {
  entryId: string
  entryUpdatedAt?: number
  proxy: PelagoVaultProxyConfig
  loginIdentifier: string
  secretValue: string
  secondarySecret?: string | null
  allEntrySecrets: readonly string[]
  baseVaultSecrets: readonly string[]
  forbiddenLoopbackPorts?: ReadonlySet<number>
  forceRefresh?: boolean
  failedAccessToken?: string | null
  bypassCache?: boolean
  nowMs?: number
  onPersistRotatedRefreshToken?: (
    rotatedRefreshToken: string,
    previousRefreshToken?: string | null
  ) => Promise<boolean | void>
  timeoutMs: number
  signal: AbortSignal
  resolveDns?: AddressLookup
  customTransport?: VaultCustomTransport
}): Promise<AcquiredVaultOAuthToken> {
  if (!isOAuth2VaultAuthScheme(input.proxy.authScheme) || !input.proxy.oauth2) {
    throw new Error('OAuth2 token exchange invoked on a non-OAuth2 vault credential.')
  }
  ensureVaultOAuthInvalidationHook()
  const now = input.nowMs ?? Date.now()
  const cacheKey = computeVaultOAuthCacheKey(input)

  let cachedRotatedRefresh: string | null = null
  if (!input.bypassCache) {
    const cached = readSealedVaultOAuthCache(cacheKey)
    if (cached) {
      cachedRotatedRefresh = cached.payload.rotatedRefreshToken ?? null
      const alreadyRefreshedPastFailure =
        Boolean(input.forceRefresh && input.failedAccessToken) &&
        cached.payload.accessToken !== input.failedAccessToken
      if ((!input.forceRefresh || alreadyRefreshedPastFailure) && now < cached.record.refreshBeforeAt) {
        return {
          accessToken: cached.payload.accessToken,
          expiresInSec: Math.max(1, Math.floor((cached.record.expiresAt - now) / 1000)),
          fromCache: true,
          extraSecretsToScrub: [
            cached.payload.accessToken,
            ...(cached.payload.rotatedRefreshToken ? [cached.payload.rotatedRefreshToken] : [])
          ]
        }
      }
    }
  }

  if (!input.bypassCache) {
    const inflight = getInFlightVaultOAuthExchange<AcquiredVaultOAuthToken>(cacheKey)
    if (inflight) {
      return raceWithAbort(inflight, input.signal)
    }
  }

  const startGeneration = getVaultOAuthCacheGeneration()
  const runExchange = async (): Promise<AcquiredVaultOAuthToken> => {
    const oauth2 = input.proxy.oauth2!
    const activeRefreshToken =
      input.proxy.authScheme === 'oauth2_refresh_token'
        ? (cachedRotatedRefresh ?? input.secondarySecret?.trim() ?? null)
        : null
    if (input.proxy.authScheme === 'oauth2_refresh_token' && !activeRefreshToken) {
      throw new Error('OAuth2 refresh-token mode requires a non-empty refresh token in the secondary secret field.')
    }
    if (input.proxy.authScheme === 'oauth2_client_credentials' && (!input.loginIdentifier.trim() || !input.secretValue.trim())) {
      throw new Error('OAuth2 client-credentials mode requires both Account/Client ID and primary Client Secret.')
    }
    const allSecrets = [
      ...new Set([
        ...input.baseVaultSecrets,
        input.secretValue,
        ...(input.secondarySecret ? [input.secondarySecret] : []),
        ...(activeRefreshToken ? [activeRefreshToken] : []),
        ...input.allEntrySecrets
      ])
    ].filter(Boolean)
    const exchangeTimeoutMs = Math.min(input.timeoutMs, 10_000)
    // Shared single-flight requests run on an internal bounded controller so one caller aborting cannot poison peers.
    const internalController = new AbortController()
    const timer = setTimeout(
      () => internalController.abort(new Error(`OAuth2 token exchange timed out after ${exchangeTimeoutMs}ms.`)),
      exchangeTimeoutMs
    )
    timer.unref?.()
    const onDirectAbort = () =>
      internalController.abort(input.signal.reason ?? new Error('OAuth2 token exchange aborted.'))
    if (input.bypassCache) {
      if (input.signal.aborted) {
        clearTimeout(timer)
        throw input.signal.reason instanceof Error ? input.signal.reason : new Error('OAuth2 token exchange aborted.')
      }
      input.signal.addEventListener('abort', onDirectAbort, { once: true })
    }

    const liveScrub = [...allSecrets]
    try {
      const validatedTokenUrl = assertVaultTargetUrlAllowed(oauth2.tokenUrl, input.proxy, {
        baseVaultSecrets: allSecrets,
        forbiddenLoopbackPorts: input.forbiddenLoopbackPorts
      })
      const { headers, body } = buildVaultOAuthTokenExchangeRequest({
        proxy: input.proxy,
        loginIdentifier: input.loginIdentifier,
        secretValue: input.secretValue,
        refreshToken: activeRefreshToken
      })
      const res = await executePinnedVaultSingleHop({
        validatedUrl: validatedTokenUrl,
        transportUrl: validatedTokenUrl,
        method: 'POST',
        headers,
        body,
        proxy: input.proxy,
        signal: internalController.signal,
        timeoutMs: exchangeTimeoutMs,
        resolveDns: input.resolveDns,
        customTransport: input.customTransport
      })
      if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
        await res.body?.cancel().catch(() => undefined)
        throw new Error(`OAuth2 token endpoint returned HTTP ${res.status || 'opaque'} redirect (blocked for security).`)
      }
      const bytes = await readFetchResponseBytesWithinLimit(res, OAUTH2_TOKEN_MAX_RESPONSE_BYTES)
      const rawText = Buffer.from(bytes).toString('utf8')
      let parsed: Record<string, unknown> | null = null
      try {
        const json = JSON.parse(rawText, (k, v) => (FORBIDDEN_OAUTH_PATH_KEYS.has(k) ? undefined : v))
        if (json && typeof json === 'object' && !Array.isArray(json)) {
          parsed = json as Record<string, unknown>
        }
      } catch {
        parsed = null
      }
      if (res.status < 200 || res.status >= 300 || !parsed) {
        const safeSnippet = scrubVaultProxyText(rawText, liveScrub, input.loginIdentifier || null, input.baseVaultSecrets).slice(0, 200)
        throw new Error(`OAuth2 token exchange failed (HTTP ${res.status}): ${safeSnippet || 'invalid token response'}`)
      }
      const tokenPath = oauth2.tokenField?.trim() || 'access_token'
      const rawToken = readNestedOAuthField(parsed, tokenPath)
      if (typeof rawToken !== 'string' || !rawToken.trim()) {
        const providerErr =
          typeof parsed.error_description === 'string'
            ? parsed.error_description
            : typeof parsed.msg === 'string'
              ? parsed.msg
              : typeof parsed.error === 'string'
                ? parsed.error
                : `missing "${tokenPath}" field`
        const safeMsg = scrubVaultProxyText(providerErr, liveScrub, input.loginIdentifier || null, input.baseVaultSecrets).slice(0, 180)
        throw new Error(`OAuth2 token exchange did not return "${tokenPath}": ${safeMsg}`)
      }
      const accessToken = rawToken.trim()
      liveScrub.push(accessToken)
      if (accessToken.length > OAUTH2_TOKEN_MAX_CHARS || FORBIDDEN_TOKEN_CHAR_RE.test(accessToken)) {
        throw new Error('OAuth2 token endpoint returned an invalid access token containing control characters or excessive length.')
      }
      const expiresPath = oauth2.expiresInField?.trim() || 'expires_in'
      const rawExp = readNestedOAuthField(parsed, expiresPath)
      const parsedExp =
        typeof rawExp === 'number'
          ? rawExp
          : typeof rawExp === 'string' && /^\d+(?:\.\d+)?$/.test(rawExp.trim())
            ? Number.parseFloat(rawExp.trim())
            : Number.NaN
      const expiresInSec =
        Number.isFinite(parsedExp) && parsedExp >= 1
          ? Math.min(OAUTH2_MAX_EXPIRES_IN_SEC, Math.floor(parsedExp))
          : OAUTH2_DEFAULT_EXPIRES_IN_SEC
      const rawRotated =
        input.proxy.authScheme === 'oauth2_refresh_token' && typeof parsed.refresh_token === 'string'
          ? parsed.refresh_token.trim()
          : ''
      const rotatedRefresh =
        rawRotated.length > 0 && rawRotated.length <= OAUTH2_TOKEN_MAX_CHARS && !FORBIDDEN_CTRL_RE.test(rawRotated)
          ? rawRotated
          : undefined
      const effectiveRotatedRefresh = rotatedRefresh ?? cachedRotatedRefresh ?? undefined
      if (effectiveRotatedRefresh) {
        liveScrub.push(effectiveRotatedRefresh)
      }
      let rotatedPersisted = false
      if (rotatedRefresh && !input.bypassCache && input.onPersistRotatedRefreshToken) {
        rotatedPersisted = await input
          .onPersistRotatedRefreshToken(rotatedRefresh, activeRefreshToken)
          .then((res) => res !== false)
          .catch(() => false)
      }
      if (!input.bypassCache) {
        const targetCacheKey =
          rotatedPersisted && rotatedRefresh
            ? computeVaultOAuthCacheKey({ ...input, secondarySecret: rotatedRefresh })
            : cacheKey
        if (targetCacheKey !== cacheKey) {
          deleteSealedVaultOAuthCache(cacheKey)
        }
        writeSealedVaultOAuthCache({
          cacheKey: targetCacheKey,
          entryId: input.entryId,
          payload: {
            accessToken,
            ...(effectiveRotatedRefresh ? { rotatedRefreshToken: effectiveRotatedRefresh } : {})
          },
          nowMs: now,
          expiresInSec,
          expectedGeneration: startGeneration
        })
      }
      return {
        accessToken,
        expiresInSec,
        fromCache: false,
        extraSecretsToScrub: [accessToken, ...(effectiveRotatedRefresh ? [effectiveRotatedRefresh] : [])]
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new Error(scrubVaultProxyText(msg, liveScrub, input.loginIdentifier || null, input.baseVaultSecrets))
    } finally {
      clearTimeout(timer)
      if (input.bypassCache) {
        input.signal.removeEventListener('abort', onDirectAbort)
      }
    }
  }

  const promise = runExchange().finally(() => {
    clearInFlightVaultOAuthExchange(cacheKey, promise)
  })
  if (!input.bypassCache) {
    setInFlightVaultOAuthExchange(cacheKey, input.entryId, promise)
    return raceWithAbort(promise, input.signal)
  }
  return promise
}
