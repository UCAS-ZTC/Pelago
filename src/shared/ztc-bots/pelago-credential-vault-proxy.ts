// Shared schemas, alias/reference helpers, and proxy normalization for Controlled Vault Execution Proxy (P3-2 & R2-1).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  PelagoVaultMainCallSchema,
  vaultCallAddress,
  type PelagoVaultMainCall
} from './pelago-credential-vault-calls'
import {
  matchesVaultAllowedHost,
  normalizeVaultAllowedHostRule,
  PELAGO_VAULT_MAX_ALLOWED_HOSTS
} from './pelago-credential-vault-host-rules'
import {
  isOAuth2VaultAuthScheme,
  normalizeVaultHeaderPrefix,
  normalizeVaultOAuth2Config,
  PELAGO_VAULT_AUTH_SCHEMES,
  PelagoVaultOAuth2ConfigSchema,
  type PelagoVaultAuthScheme,
  type PelagoVaultOAuth2Config,
  type PelagoVaultOAuth2Input
} from './pelago-credential-vault-protocols'

export * from './pelago-credential-vault-calls'
export * from './pelago-credential-vault-host-rules'
export * from './pelago-credential-vault-protocols'

export const PELAGO_VAULT_SECRET_SLOTS = ['secretValue', 'secondarySecret'] as const
export type PelagoVaultSecretSlot = (typeof PELAGO_VAULT_SECRET_SLOTS)[number]
export const PELAGO_VAULT_HTTP_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
export type PelagoVaultHttpMethod = (typeof PELAGO_VAULT_HTTP_METHODS)[number]
export const PELAGO_VAULT_ALIAS_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/

const FORBIDDEN_INJECTION_HEADERS = new Set([
  'host', 'cookie', 'proxy-authorization', 'content-length', 'transfer-encoding', 'connection', 'upgrade',
  'te', 'trailer', 'keep-alive', 'proxy-connection', 'expect', 'x-original-url', 'x-rewrite-url',
  'x-http-method-override', 'x-method-override', 'x-http-method', 'x-forwarded-host', 'forwarded'
])
const SAFE_HEADER_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const SAFE_QUERY_PARAM_RE = /^[a-zA-Z0-9_.-]{1,64}$/
const VAULT_REF_RE = /\$\{vault:([a-zA-Z0-9][a-zA-Z0-9_-]{0,63})(?::(secret|secondary|login))?\}/g

export type PelagoVaultProxyConfig = {
  enabled: boolean
  allowedHosts: string[]
  authScheme: PelagoVaultAuthScheme
  headerName: string | null
  headerPrefix?: string | null
  secondaryHeaderName?: string | null
  secondaryHeaderPrefix?: string | null
  secretSlot: PelagoVaultSecretSlot
  allowWriteMethods: boolean
  allowReadOnlyGraphql?: boolean
  allowPrivateNetwork: boolean
  oauth2?: PelagoVaultOAuth2Config | null
  /** The service's own address. Employees may send there also while other writes are off. */
  mainCall?: PelagoVaultMainCall | null
}

export type PelagoVaultProxyInput = {
  enabled?: boolean
  allowedHosts?: readonly string[]
  authScheme?: PelagoVaultAuthScheme
  headerName?: string | null
  headerPrefix?: string | null
  secondaryHeaderName?: string | null
  secondaryHeaderPrefix?: string | null
  secretSlot?: PelagoVaultSecretSlot
  allowWriteMethods?: boolean
  allowReadOnlyGraphql?: boolean
  allowPrivateNetwork?: boolean
  oauth2?: PelagoVaultOAuth2Input | null
  mainCall?: PelagoVaultMainCall | null
}

export type ParsedVaultRefToken = {
  raw: string
  entryRef: string
  slot: 'secretValue' | 'secondarySecret' | 'loginIdentifier'
}

export const PelagoVaultAliasSchema = lazyZodSchema(() =>
  z.string().trim().toLowerCase().regex(
    PELAGO_VAULT_ALIAS_PATTERN,
    'Alias must use lowercase letters, digits, hyphens, or underscores (max 48 chars).'
  )
)

export function isValidVaultAuthHeaderName(raw: string): boolean {
  const trimmed = raw.trim()
  return SAFE_HEADER_NAME_RE.test(trimmed) && !FORBIDDEN_INJECTION_HEADERS.has(trimmed.toLowerCase())
}

export function isValidVaultQueryParamName(raw: string): boolean {
  return SAFE_QUERY_PARAM_RE.test(raw.trim())
}

/** A stored address that is no longer reachable falls out; a new one that never was is an error. */
function normalizeMainCall(
  input: PelagoVaultMainCall | null | undefined,
  prev: PelagoVaultMainCall | null | undefined,
  isReachable: (url: URL) => boolean
): PelagoVaultMainCall | null {
  const call = input === undefined ? prev : input
  if (!call) { return null }
  const address = vaultCallAddress(call.address)
  if (address && isReachable(new URL(address))) {
    return { method: call.method, address }
  }
  if (input) {
    throw new Error('The service address must be a full https:// address on an allowed host.')
  }
  return null
}

export function normalizeVaultProxyConfig(
  input: PelagoVaultProxyInput | null | undefined,
  prev?: PelagoVaultProxyConfig | null
): PelagoVaultProxyConfig | null {
  if (input === null) { return null }
  if (input === undefined) { return prev ?? null }
  const enabled = input.enabled ?? prev?.enabled ?? false
  if (!enabled) { return null }
  const allowPrivateNetwork = input.allowPrivateNetwork ?? prev?.allowPrivateNetwork ?? false
  const authScheme = input.authScheme ?? prev?.authScheme ?? 'bearer'
  const secretSlot = input.secretSlot ?? prev?.secretSlot ?? 'secretValue'
  const allowWriteMethods = input.allowWriteMethods ?? prev?.allowWriteMethods ?? false
  const allowReadOnlyGraphql = input.allowReadOnlyGraphql ?? prev?.allowReadOnlyGraphql ?? false
  const rawHeader = input.headerName !== undefined ? input.headerName : (prev?.headerName ?? null)
  const trimmedHeader = rawHeader?.trim() || null
  const rawSecondaryHeader =
    input.secondaryHeaderName !== undefined ? input.secondaryHeaderName : (prev?.secondaryHeaderName ?? null)
  const trimmedSecondaryHeader = rawSecondaryHeader?.trim() || null
  const headerPrefix = normalizeVaultHeaderPrefix(
    input.headerPrefix !== undefined ? input.headerPrefix : prev?.headerPrefix
  )
  const secondaryHeaderPrefix = normalizeVaultHeaderPrefix(
    input.secondaryHeaderPrefix !== undefined ? input.secondaryHeaderPrefix : prev?.secondaryHeaderPrefix
  )

  if (authScheme === 'header' || authScheme === 'dual_header') {
    if (!trimmedHeader || !isValidVaultAuthHeaderName(trimmedHeader)) {
      throw new Error(`Invalid custom auth header name: "${trimmedHeader ?? ''}".`)
    }
  } else if (authScheme === 'query') {
    if (!trimmedHeader || !isValidVaultQueryParamName(trimmedHeader)) {
      throw new Error(`Invalid auth query parameter name: "${trimmedHeader ?? ''}".`)
    }
  } else if (isOAuth2VaultAuthScheme(authScheme) && trimmedHeader && !isValidVaultAuthHeaderName(trimmedHeader)) {
    throw new Error(`Invalid custom auth header name: "${trimmedHeader}".`)
  }
  if (authScheme === 'dual_header') {
    if (!trimmedSecondaryHeader || !isValidVaultAuthHeaderName(trimmedSecondaryHeader)) {
      throw new Error(`Invalid secondary auth header name: "${trimmedSecondaryHeader ?? ''}".`)
    }
    if (trimmedSecondaryHeader.toLowerCase() === trimmedHeader?.toLowerCase()) {
      throw new Error('Primary and secondary auth header names must be distinct.')
    }
  }

  const rawHosts = input.allowedHosts ?? prev?.allowedHosts ?? []
  const seen = new Set<string>()
  const allowedHosts: string[] = []
  for (const entry of rawHosts) {
    const norm = normalizeVaultAllowedHostRule(entry, { allowPrivateNetwork })
    if (norm && !seen.has(norm) && allowedHosts.length < PELAGO_VAULT_MAX_ALLOWED_HOSTS) {
      seen.add(norm)
      allowedHosts.push(norm)
    }
  }
  if (allowedHosts.length === 0) {
    throw new Error('Controlled execution proxy requires at least one valid allowed host.')
  }

  const oauth2 = isOAuth2VaultAuthScheme(authScheme)
    ? normalizeVaultOAuth2Config(input.oauth2, prev?.oauth2, {
        allowedHosts,
        allowPrivateNetwork,
        matchesAllowedHost: matchesVaultAllowedHost
      })
    : null
  const mainCall = normalizeMainCall(input.mainCall, prev?.mainCall, (url) =>
    matchesVaultAllowedHost(url, allowedHosts, allowPrivateNetwork)
  )
  const keepHeader =
    authScheme === 'header' || authScheme === 'query' || authScheme === 'dual_header' || isOAuth2VaultAuthScheme(authScheme)
  const keepPrefix = authScheme === 'header' || authScheme === 'dual_header' || isOAuth2VaultAuthScheme(authScheme)
  return {
    enabled: true,
    allowedHosts,
    authScheme,
    headerName: keepHeader ? trimmedHeader : null,
    ...(keepPrefix && headerPrefix ? { headerPrefix } : {}),
    ...(authScheme === 'dual_header' ? { secondaryHeaderName: trimmedSecondaryHeader } : {}),
    ...(authScheme === 'dual_header' && secondaryHeaderPrefix ? { secondaryHeaderPrefix } : {}),
    secretSlot,
    allowWriteMethods,
    ...(allowReadOnlyGraphql ? { allowReadOnlyGraphql: true } : {}),
    allowPrivateNetwork,
    ...(oauth2 ? { oauth2 } : {}),
    ...(mainCall ? { mainCall } : {})
  }
}

export const PelagoVaultProxyConfigSchema = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().optional(),
    allowedHosts: z.array(z.string().trim().min(1).max(255)).max(PELAGO_VAULT_MAX_ALLOWED_HOSTS).optional(),
    authScheme: z.enum(PELAGO_VAULT_AUTH_SCHEMES).optional(),
    headerName: z.string().trim().max(64).nullable().optional(),
    headerPrefix: z.string().max(48).nullable().optional(),
    secondaryHeaderName: z.string().trim().max(64).nullable().optional(),
    secondaryHeaderPrefix: z.string().max(48).nullable().optional(),
    secretSlot: z.enum(PELAGO_VAULT_SECRET_SLOTS).optional(),
    allowWriteMethods: z.boolean().optional(),
    allowReadOnlyGraphql: z.boolean().optional(),
    allowPrivateNetwork: z.boolean().optional(),
    oauth2: PelagoVaultOAuth2ConfigSchema.nullable().optional(),
    mainCall: PelagoVaultMainCallSchema.nullable().optional()
  })
)

export function formatVaultRef(aliasOrId: string, slot?: 'secret' | 'secondary' | 'login'): string {
  return slot && slot !== 'secret' ? `\${vault:${aliasOrId}:${slot}}` : `\${vault:${aliasOrId}}`
}

export function parseVaultRefTokens(text: string): ParsedVaultRefToken[] {
  if (!text || !text.includes('${vault:')) { return [] }
  const out: ParsedVaultRefToken[] = []
  VAULT_REF_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = VAULT_REF_RE.exec(text)) !== null) {
    const rawSlot = m[2]
    const slot =
      rawSlot === 'secondary' ? 'secondarySecret' : rawSlot === 'login' ? 'loginIdentifier' : 'secretValue'
    out.push({ raw: m[0], entryRef: m[1]!, slot })
  }
  return out
}

export function hasVaultRefToken(text: string | undefined): boolean {
  return Boolean(text && parseVaultRefTokens(text).length > 0)
}
