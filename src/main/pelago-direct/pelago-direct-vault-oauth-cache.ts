// OS-encrypted in-memory cache, single-flight tracking & generation-guarded invalidation for OAuth2 Vault Proxy (R2-1).
import { createHash } from 'node:crypto'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import type { PelagoVaultProxyConfig } from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import { checkStrongVaultSealing } from '../bots/pelago-vault/pelago-credential-vault-io'
import { subscribePelagoVaultChanges } from '../bots/pelago-vault/pelago-credential-vault-store'

export type DecryptedOAuthCachePayload = {
  accessToken: string
  rotatedRefreshToken?: string
}

export type SealedOAuthCacheRecord = {
  entryId: string
  sealedPayload: Buffer
  expiresAt: number
  refreshBeforeAt: number
  expiresInSec: number
}

const SEALED_TOKEN_CACHE = new Map<string, SealedOAuthCacheRecord>()
const IN_FLIGHT_EXCHANGES = new Map<string, { entryId: string; promise: Promise<unknown> }>()
let vaultSubscriptionInstalled = false
let cacheGeneration = 0

export function getVaultOAuthCacheGeneration(): number {
  return cacheGeneration
}

export function ensureVaultOAuthInvalidationHook(): void {
  if (vaultSubscriptionInstalled) {
    return
  }
  vaultSubscriptionInstalled = true
  subscribePelagoVaultChanges((_reason, entryId) => {
    invalidateVaultOAuthTokenCache(entryId)
  })
}

export function invalidateVaultOAuthTokenCache(entryId?: string): void {
  cacheGeneration += 1
  if (!entryId) {
    SEALED_TOKEN_CACHE.clear()
    IN_FLIGHT_EXCHANGES.clear()
    return
  }
  for (const [key, rec] of SEALED_TOKEN_CACHE.entries()) {
    if (rec.entryId === entryId) {
      SEALED_TOKEN_CACHE.delete(key)
    }
  }
  for (const [key, inflight] of IN_FLIGHT_EXCHANGES.entries()) {
    if (inflight.entryId === entryId) {
      IN_FLIGHT_EXCHANGES.delete(key)
    }
  }
}

export function getInFlightVaultOAuthExchange<T>(cacheKey: string): Promise<T> | null {
  const found = IN_FLIGHT_EXCHANGES.get(cacheKey)
  return found ? (found.promise as Promise<T>) : null
}

export function setInFlightVaultOAuthExchange<T>(
  cacheKey: string,
  entryId: string,
  promise: Promise<T>
): void {
  IN_FLIGHT_EXCHANGES.set(cacheKey, { entryId, promise })
}

export function clearInFlightVaultOAuthExchange(cacheKey: string, promise: Promise<unknown>): void {
  const current = IN_FLIGHT_EXCHANGES.get(cacheKey)
  if (current?.promise === promise) {
    IN_FLIGHT_EXCHANGES.delete(cacheKey)
  }
}

export function computeVaultOAuthCacheKey(input: {
  entryId: string
  entryUpdatedAt?: number
  proxy: PelagoVaultProxyConfig
  loginIdentifier: string
  secretValue: string
  secondarySecret?: string | null
}): string {
  const hash = createHash('sha256')
    .update(
      JSON.stringify([
        input.entryId,
        input.entryUpdatedAt ?? 0,
        input.proxy.authScheme,
        input.proxy.oauth2 ?? null,
        input.loginIdentifier,
        input.secretValue,
        input.secondarySecret ?? ''
      ])
    )
    .digest('hex')
    .slice(0, 24)
  return `${input.entryId}:${hash}`
}

export function readSealedVaultOAuthCache(
  cacheKey: string
): { record: SealedOAuthCacheRecord; payload: DecryptedOAuthCachePayload } | null {
  const record = SEALED_TOKEN_CACHE.get(cacheKey)
  if (!record) {
    return null
  }
  try {
    if (!checkStrongVaultSealing().available) {
      SEALED_TOKEN_CACHE.delete(cacheKey)
      return null
    }
    const store = getSecretStore()
    const parsed = JSON.parse(store.decryptString(record.sealedPayload)) as Partial<DecryptedOAuthCachePayload>
    if (typeof parsed.accessToken !== 'string' || !parsed.accessToken) {
      SEALED_TOKEN_CACHE.delete(cacheKey)
      return null
    }
    return {
      record,
      payload: {
        accessToken: parsed.accessToken,
        ...(typeof parsed.rotatedRefreshToken === 'string' && parsed.rotatedRefreshToken
          ? { rotatedRefreshToken: parsed.rotatedRefreshToken }
          : {})
      }
    }
  } catch {
    SEALED_TOKEN_CACHE.delete(cacheKey)
    return null
  }
}

export function deleteSealedVaultOAuthCache(cacheKey: string): void {
  SEALED_TOKEN_CACHE.delete(cacheKey)
}

export function writeSealedVaultOAuthCache(input: {
  cacheKey: string
  entryId: string
  payload: DecryptedOAuthCachePayload
  nowMs: number
  expiresInSec: number
  expectedGeneration: number
}): void {
  // Refuse to write back if the vault entry was edited, revoked, or deleted while token exchange was in flight.
  if (cacheGeneration !== input.expectedGeneration) {
    return
  }
  try {
    if (!checkStrongVaultSealing().available) {
      return
    }
    const store = getSecretStore()
    const sealedPayload = store.encryptString(JSON.stringify(input.payload))
    const ttlMs = input.expiresInSec * 1000
    const refreshMarginMs = Math.min(60_000, Math.max(500, Math.floor(ttlMs * 0.2)))
    SEALED_TOKEN_CACHE.set(input.cacheKey, {
      entryId: input.entryId,
      sealedPayload,
      expiresAt: input.nowMs + ttlMs,
      refreshBeforeAt: input.nowMs + Math.max(250, ttlMs - refreshMarginMs),
      expiresInSec: input.expiresInSec
    })
  } catch {
    // Skip caching if sealing temporarily fails.
  }
}

export const FORBIDDEN_OAUTH_PATH_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const FORBIDDEN_OAUTH_CTRL_RE = /\p{Cc}/u

export function readNestedOAuthField(obj: unknown, dotPath: string): unknown {
  let cur: unknown = obj
  for (const seg of dotPath.split('.')) {
    if (!seg || FORBIDDEN_OAUTH_PATH_KEYS.has(seg) || !cur || typeof cur !== 'object' || Array.isArray(cur)) {
      return undefined
    }
    if (!Object.hasOwn(cur, seg)) {
      return undefined
    }
    cur = (cur as Record<string, unknown>)[seg]
  }
  return cur
}

export function buildVaultOAuthTokenExchangeRequest(input: {
  proxy: PelagoVaultProxyConfig
  loginIdentifier: string
  secretValue: string
  refreshToken: string | null
}): { headers: Record<string, string>; body: Uint8Array } {
  const oauth2 = input.proxy.oauth2!
  const isRefresh = input.proxy.authScheme === 'oauth2_refresh_token'
  const clientId = input.loginIdentifier.trim()
  const clientSecret = input.secretValue.trim()
  const clientIdField = oauth2.clientIdField?.trim() || 'client_id'
  const clientSecretField = oauth2.clientSecretField?.trim() || 'client_secret'
  if (FORBIDDEN_OAUTH_PATH_KEYS.has(clientIdField) || FORBIDDEN_OAUTH_PATH_KEYS.has(clientSecretField)) {
    throw new Error('OAuth2 client body field names cannot use reserved prototype keys.')
  }
  const headers: Record<string, string> = {
    accept: 'application/json',
    'accept-encoding': 'gzip, deflate, br'
  }
  if (oauth2.clientAuthMethod === 'json') {
    const payload = Object.create(null) as Record<string, string>
    const customFields = Boolean(oauth2.clientIdField || oauth2.clientSecretField)
    if (isRefresh) {
      payload.grant_type = 'refresh_token'
      payload.refresh_token = input.refreshToken ?? ''
    } else if (!customFields) {
      payload.grant_type = 'client_credentials'
    }
    if (clientId) { payload[clientIdField] = clientId }
    if (clientSecret) { payload[clientSecretField] = clientSecret }
    if (oauth2.scope) { payload.scope = oauth2.scope }
    headers['content-type'] = 'application/json; charset=utf-8'
    return { headers, body: Buffer.from(JSON.stringify(payload), 'utf8') }
  }
  const form = new URLSearchParams()
  form.set('grant_type', isRefresh ? 'refresh_token' : 'client_credentials')
  if (isRefresh && input.refreshToken) { form.set('refresh_token', input.refreshToken) }
  if (oauth2.scope) { form.set('scope', oauth2.scope) }
  if (oauth2.clientAuthMethod === 'basic') {
    if (FORBIDDEN_OAUTH_CTRL_RE.test(clientId) || FORBIDDEN_OAUTH_CTRL_RE.test(clientSecret)) {
      throw new Error('OAuth2 client credentials contain control characters forbidden in HTTP headers.')
    }
    if (clientSecret) {
      headers.authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')}`
    } else if (clientId) {
      form.set(clientIdField, clientId)
    }
  } else {
    if (clientId) { form.set(clientIdField, clientId) }
    if (clientSecret) { form.set(clientSecretField, clientSecret) }
  }
  headers['content-type'] = 'application/x-www-form-urlencoded; charset=utf-8'
  return { headers, body: Buffer.from(form.toString(), 'utf8') }
}
