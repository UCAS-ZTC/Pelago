// Desktop-owner connectivity probe for Controlled Credential Vault Proxy (R2-1, zero plaintext returned).
import {
  isOAuth2VaultAuthScheme,
  normalizeVaultProxyConfig
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import type {
  PelagoVaultTestConnectivityInput,
  PelagoVaultTestConnectivityResult
} from '../../shared/ztc-bots/pelago-credential-vault-schema'
import {
  getHostPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../bots/pelago-vault/pelago-credential-vault-store'
import { classifyReadOnlyGraphqlRequest } from './pelago-direct-vault-graphql'
import {
  guardedVaultHttpRequest,
  type GuardedVaultHttpInput
} from './pelago-direct-vault-http-client'
import { acquireVaultOAuthAccessToken } from './pelago-direct-vault-oauth'
import { collectInternalControlLoopbackPorts } from './pelago-direct-vault-precheck'
import { scrubVaultProxyText } from './pelago-direct-vault-scrubber'
import { isServiceMainCall } from './pelago-direct-vault-standing'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-vault-secrets'

const TEST_TIMEOUT_MS = 10_000
const TEST_SNIPPET_MAX_CHARS = 240

/** Runs an owner-only, read-only connectivity test with full SSRF pinning & 6-encoding zero-plaintext scrubbing. */
export async function runVaultConnectivityTest(
  params: PelagoVaultTestConnectivityInput,
  options: {
    vaultStore?: PelagoCredentialVaultStore
    baseSecrets?: readonly string[]
    transportOptions?: Pick<GuardedVaultHttpInput, 'customTransport' | 'resolveDns' | 'timeoutMs'>
  } = {}
): Promise<PelagoVaultTestConnectivityResult> {
  const startedAt = Date.now()
  const store = options.vaultStore ?? getHostPelagoCredentialVaultStore()
  const saved = params.entryId
    ? await store.readEntryForOwnerConnectivityTest(params.entryId)
    : null
  if (params.entryId && !saved) {
    return {
      ok: false,
      status: null,
      latencyMs: Date.now() - startedAt,
      error: `Vault entry not found: ${params.entryId}`
    }
  }

  let proxy: ReturnType<typeof normalizeVaultProxyConfig>
  try {
    proxy = normalizeVaultProxyConfig({ ...params.proxy, enabled: true }, saved?.entry.proxy ?? null)
  } catch (err) {
    return {
      ok: false,
      status: null,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : 'Invalid proxy configuration.'
    }
  }
  if (!proxy?.enabled) {
    return {
      ok: false,
      status: null,
      latencyMs: Date.now() - startedAt,
      error: 'Controlled execution proxy must be enabled to run connectivity test.'
    }
  }

  const resolveSecret = (incoming: string | null | undefined, prior: string | null): string => {
    if (incoming === undefined) {
      return prior?.trim() ?? ''
    }
    if (incoming === null) {
      return ''
    }
    return incoming.trim()
  }
  const primarySecret = resolveSecret(params.secretValue, saved?.secretValue ?? null)
  const secondarySecret = resolveSecret(params.secondarySecret, saved?.secondarySecret ?? null)
  const loginIdentifier = (params.loginIdentifier ?? saved?.entry.loginIdentifier ?? '').trim()

  const activeSecret =
    proxy.authScheme === 'dual_header' || proxy.authScheme === 'oauth2_refresh_token'
      ? primarySecret
      : proxy.secretSlot === 'secondarySecret'
        ? secondarySecret
        : primarySecret

  if (proxy.authScheme === 'dual_header' && (!primarySecret || !secondarySecret)) {
    return {
      ok: false,
      status: null,
      latencyMs: Date.now() - startedAt,
      error: 'Both primary and secondary secret fields are required for dual-header mode.'
    }
  }
  if (proxy.authScheme === 'oauth2_refresh_token' && !secondarySecret) {
    return {
      ok: false,
      status: null,
      latencyMs: Date.now() - startedAt,
      error: 'Refresh Token (secondary secret field) is required for OAuth2 refresh-token mode.'
    }
  }
  if (
    proxy.authScheme !== 'dual_header' &&
    proxy.authScheme !== 'oauth2_refresh_token' &&
    !activeSecret
  ) {
    return {
      ok: false,
      status: null,
      latencyMs: Date.now() - startedAt,
      error: 'Selected secret field is empty. Enter a secret before testing connectivity.'
    }
  }

  const baseSecrets =
    options.baseSecrets ?? (await collectActiveModelFabricVaultSecrets().catch(() => []))
  const allEntrySecrets = [
    ...new Set([
      ...(saved?.allEntrySecrets ?? []),
      ...(primarySecret ? [primarySecret] : []),
      ...(secondarySecret ? [secondarySecret] : [])
    ])
  ]
  const scrub = (text: string, extra: readonly string[] = []) =>
    scrubVaultProxyText(
      text,
      [...allEntrySecrets, ...extra],
      loginIdentifier || null,
      baseSecrets
    )

  const trimmedTestUrl = params.testUrl?.trim() ?? ''
  const isOAuth = isOAuth2VaultAuthScheme(proxy.authScheme)
  const method = params.method ?? 'GET'
  let canonicalGraphqlBody: string | undefined
  let isReadOnlyGraphqlPost = false
  if (method === 'POST') {
    const gql = classifyReadOnlyGraphqlRequest({
      rawUrl: trimmedTestUrl,
      method: 'POST',
      bodyText: params.body,
      headers: params.headers
    })
    isReadOnlyGraphqlPost = gql.isReadOnlyQuery
    const call = { method, rawUrl: trimmedTestUrl, bodyText: params.body, hasMultipart: false }
    if (!gql.isReadOnlyQuery && !isServiceMainCall(proxy, call)) {
      return {
        ok: false,
        status: null,
        latencyMs: Date.now() - startedAt,
        error: 'Connectivity test only allows GET, HEAD, read-only GraphQL query POST probes to a GraphQL endpoint, or a POST to the service address itself.'
      }
    }
    canonicalGraphqlBody = gql.canonicalBody
  }
  const safeHostOf = (raw: string): string => {
    try { return new URL(raw).host.toLowerCase() } catch { return 'unknown' }
  }

  const timeoutMs = Math.max(
    1_000,
    Math.min(15_000, options.transportOptions?.timeoutMs ?? TEST_TIMEOUT_MS)
  )

  // Allow OAuth2 token-exchange-only test when no separate API probe URL was supplied.
  if (!trimmedTestUrl) {
    if (!isOAuth) {
      return {
        ok: false,
        status: null,
        latencyMs: Date.now() - startedAt,
        error: 'Enter a read-only Probe URL matching Bound Allowed Hosts to test connectivity.'
      }
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('OAuth2 token probe timed out.')), timeoutMs)
    timer.unref?.()
    try {
      const acquired = await acquireVaultOAuthAccessToken({
        entryId: params.entryId ?? 'draft-test',
        entryUpdatedAt: saved?.entry.updatedAt,
        proxy,
        loginIdentifier,
        secretValue: activeSecret,
        secondarySecret: secondarySecret || null,
        allEntrySecrets,
        baseVaultSecrets: baseSecrets,
        forbiddenLoopbackPorts: collectInternalControlLoopbackPorts(),
        bypassCache: true,
        timeoutMs,
        signal: controller.signal,
        resolveDns: options.transportOptions?.resolveDns,
        customTransport: options.transportOptions?.customTransport
      })
      const tokenHost = safeHostOf(proxy.oauth2?.tokenUrl ?? '')
      if (saved) {
        await store
          .recordProxyAudit('proxy_tested', saved.entry.id, saved.entry.label, `host=${tokenHost} oauth2_token_ok=true`)
          .catch(() => undefined)
      }
      return {
        ok: true,
        status: 200,
        latencyMs: Date.now() - startedAt,
        tokenExchangeOk: true,
        tokenExpiresInSec: acquired.expiresInSec,
        contentType: 'application/json',
        snippet: null,
        error: null
      }
    } catch (err) {
      const safeErr = scrub(err instanceof Error ? err.message : String(err))
      if (saved) {
        await store
          .recordProxyAudit('proxy_tested', saved.entry.id, saved.entry.label, `host=${safeHostOf(proxy.oauth2?.tokenUrl ?? '')} oauth2_token_ok=false`)
          .catch(() => undefined)
      }
      return {
        ok: false,
        status: null,
        latencyMs: Date.now() - startedAt,
        tokenExchangeOk: false,
        error: safeErr.slice(0, 300)
      }
    } finally {
      clearTimeout(timer)
    }
  }

  try {
    const res = await guardedVaultHttpRequest({
      entryId: params.entryId ?? 'draft-test',
      entryUpdatedAt: saved?.entry.updatedAt,
      rawUrl: trimmedTestUrl,
      method,
      callerHeaders: params.headers,
      bodyText: method === 'POST' ? (canonicalGraphqlBody ?? params.body) : undefined,
      isReadOnlyGraphqlPost,
      proxy,
      secretValue: activeSecret,
      secondarySecret: secondarySecret || null,
      loginIdentifier,
      allEntrySecrets,
      baseVaultSecrets: baseSecrets,
      forbiddenLoopbackPorts: collectInternalControlLoopbackPorts(),
      bypassOAuthCache: true,
      allowBinaryDownload: false,
      timeoutMs,
      resolveDns: options.transportOptions?.resolveDns,
      customTransport: options.transportOptions?.customTransport
    })
    const snippetRaw = res.bodyText.replace(/\s+/g, ' ').trim().slice(0, TEST_SNIPPET_MAX_CHARS)
    const safeSnippet = snippetRaw ? scrub(snippetRaw, res.extraScrubSecrets) : null
    const ok = res.status >= 200 && res.status < 300
    if (saved) {
      await store
        .recordProxyAudit(
          'proxy_tested',
          saved.entry.id,
          saved.entry.label,
          `method=${method} host=${res.host} status=${res.status}`
        )
        .catch(() => undefined)
    }
    return {
      ok,
      status: res.status,
      latencyMs: Date.now() - startedAt,
      ...(isOAuth
        ? {
            tokenExchangeOk: res.oauthTokenAcquired === true,
            tokenExpiresInSec: res.oauthExpiresInSec ?? null
          }
        : {}),
      contentType: res.contentType || null,
      redirectCount: res.redirectCount,
      snippet: safeSnippet,
      error: ok ? null : `HTTP ${res.status}${safeSnippet ? `: ${safeSnippet}` : ''}`
    }
  } catch (err) {
    const safeErr = scrub(err instanceof Error ? err.message : String(err))
    if (saved) {
      await store
        .recordProxyAudit('proxy_tested', saved.entry.id, saved.entry.label, `method=${method} host=${safeHostOf(trimmedTestUrl)} status=error`)
        .catch(() => undefined)
    }
    return {
      ok: false,
      status: null,
      latencyMs: Date.now() - startedAt,
      ...(isOAuth ? { tokenExchangeOk: false } : {}),
      error: safeErr.slice(0, 300)
    }
  }
}
