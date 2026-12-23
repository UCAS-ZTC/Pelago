// Extended protocol schemas & validators for Pelago Vault Proxy (dual-header, OAuth2, GraphQL, R2-1).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PELAGO_VAULT_AUTH_SCHEMES = [
  'bearer',
  'header',
  'basic',
  'query',
  'dual_header',
  'oauth2_client_credentials',
  'oauth2_refresh_token'
] as const
export type PelagoVaultAuthScheme = (typeof PELAGO_VAULT_AUTH_SCHEMES)[number]

export const PELAGO_VAULT_OAUTH2_CLIENT_AUTH_METHODS = ['basic', 'body', 'json'] as const
export type PelagoVaultOAuth2ClientAuthMethod =
  (typeof PELAGO_VAULT_OAUTH2_CLIENT_AUTH_METHODS)[number]

const CONTROL_CHAR_RE = /[\p{Cc}]/u
const SAFE_OAUTH_FIELD_PATH_RE = /^[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+){0,3}$/
const FORBIDDEN_PROTO_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])

export type PelagoVaultOAuth2Config = {
  tokenUrl: string
  clientAuthMethod: PelagoVaultOAuth2ClientAuthMethod
  scope?: string | null
  tokenField?: string | null
  clientIdField?: string | null
  clientSecretField?: string | null
  expiresInField?: string | null
}

export type PelagoVaultOAuth2Input = {
  tokenUrl?: string | null
  clientAuthMethod?: PelagoVaultOAuth2ClientAuthMethod
  scope?: string | null
  tokenField?: string | null
  clientIdField?: string | null
  clientSecretField?: string | null
  expiresInField?: string | null
}

export function isOAuth2VaultAuthScheme(scheme: PelagoVaultAuthScheme): boolean {
  return scheme === 'oauth2_client_credentials' || scheme === 'oauth2_refresh_token'
}

export function isDualSecretVaultAuthScheme(scheme: PelagoVaultAuthScheme): boolean {
  return scheme === 'dual_header' || scheme === 'oauth2_refresh_token'
}

/** Validates an optional header value prefix such as `"Bearer "`, `"Token "`, or `"ApiKey "`. */
export function isValidVaultHeaderPrefix(raw: string): boolean {
  if (raw.length > 48) {
    return false
  }
  return /^[\x20-\x7e]*$/.test(raw)
}

/** Validates an OAuth2 JSON field name or dot-path (e.g. `access_token`, `tenant_access_token`, `data.token`). */
export function isValidVaultOAuthFieldPath(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 64 || !SAFE_OAUTH_FIELD_PATH_RE.test(trimmed)) {
    return false
  }
  return !trimmed.split('.').some((seg) => FORBIDDEN_PROTO_SEGMENTS.has(seg))
}

/** Validates an OAuth2 single body field key (e.g. `app_id`, `client_id`, `app_secret`). */
export function isValidVaultOAuthBodyField(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 48 || !/^[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    return false
  }
  return !FORBIDDEN_PROTO_SEGMENTS.has(trimmed)
}

export function normalizeVaultHeaderPrefix(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) {
    return null
  }
  // Preserve a single trailing space for schemes like "Token " or "Bearer ", while rejecting pure whitespace.
  if (raw.trim().length === 0) {
    return null
  }
  if (!isValidVaultHeaderPrefix(raw)) {
    throw new Error('Header prefix contains invalid control characters or exceeds 48 characters.')
  }
  return raw
}

export function normalizeVaultOAuth2Config(
  input: PelagoVaultOAuth2Input | null | undefined,
  prev: PelagoVaultOAuth2Config | null | undefined,
  options: {
    allowedHosts: readonly string[]
    allowPrivateNetwork: boolean
    matchesAllowedHost: (url: URL, hosts: readonly string[], allowPrivate: boolean) => boolean
  }
): PelagoVaultOAuth2Config {
  const rawTokenUrl =
    input?.tokenUrl !== undefined ? (input.tokenUrl ?? '').trim() : (prev?.tokenUrl ?? '').trim()
  if (!rawTokenUrl || rawTokenUrl.length > 512 || CONTROL_CHAR_RE.test(rawTokenUrl)) {
    throw new Error('OAuth2 authentication requires a valid Token Endpoint URL.')
  }
  let parsedUrl: URL
  try {
    parsedUrl = new URL(rawTokenUrl)
  } catch {
    throw new Error('OAuth2 Token Endpoint URL must be a valid http:// or https:// URL.')
  }
  if (
    (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') ||
    parsedUrl.username ||
    parsedUrl.password
  ) {
    throw new Error(
      'OAuth2 Token Endpoint URL must use https:// (or http:// for private opt-in) without embedded credentials.'
    )
  }
  if (!options.matchesAllowedHost(parsedUrl, options.allowedHosts, options.allowPrivateNetwork)) {
    throw new Error(
      `OAuth2 Token Endpoint host "${parsedUrl.host}" must be included in Bound Allowed Hosts.`
    )
  }

  const clientAuthMethod =
    input?.clientAuthMethod ?? prev?.clientAuthMethod ?? 'basic'
  if (!(PELAGO_VAULT_OAUTH2_CLIENT_AUTH_METHODS as readonly string[]).includes(clientAuthMethod)) {
    throw new Error(`Unsupported OAuth2 client auth method "${String(clientAuthMethod)}".`)
  }

  const normOptStr = (
    incoming: string | null | undefined,
    prior: string | null | undefined,
    maxLen: number
  ): string | null => {
    const val = incoming !== undefined ? incoming : prior
    const trimmed = val?.trim() ?? ''
    if (!trimmed) {
      return null
    }
    if (trimmed.length > maxLen || CONTROL_CHAR_RE.test(trimmed)) {
      throw new Error('OAuth2 configuration contains invalid control characters or exceeds max length.')
    }
    return trimmed
  }

  const scope = normOptStr(input?.scope, prev?.scope, 256)
  const tokenField = normOptStr(input?.tokenField, prev?.tokenField, 64)
  const clientIdField = normOptStr(input?.clientIdField, prev?.clientIdField, 48)
  const clientSecretField = normOptStr(input?.clientSecretField, prev?.clientSecretField, 48)
  const expiresInField = normOptStr(input?.expiresInField, prev?.expiresInField, 64)

  if (tokenField && !isValidVaultOAuthFieldPath(tokenField)) {
    throw new Error(`Invalid OAuth2 token response field path: "${tokenField}".`)
  }
  if (expiresInField && !isValidVaultOAuthFieldPath(expiresInField)) {
    throw new Error(`Invalid OAuth2 expires_in response field path: "${expiresInField}".`)
  }
  if (clientIdField && !isValidVaultOAuthBodyField(clientIdField)) {
    throw new Error(`Invalid OAuth2 client ID body field: "${clientIdField}".`)
  }
  if (clientSecretField && !isValidVaultOAuthBodyField(clientSecretField)) {
    throw new Error(`Invalid OAuth2 client secret body field: "${clientSecretField}".`)
  }

  return {
    tokenUrl: parsedUrl.toString(),
    clientAuthMethod,
    ...(scope ? { scope } : {}),
    ...(tokenField ? { tokenField } : {}),
    ...(clientIdField ? { clientIdField } : {}),
    ...(clientSecretField ? { clientSecretField } : {}),
    ...(expiresInField ? { expiresInField } : {})
  }
}

export const PelagoVaultOAuth2ConfigSchema = lazyZodSchema(() =>
  z.strictObject({
    tokenUrl: z.string().trim().min(1).max(512),
    clientAuthMethod: z.enum(PELAGO_VAULT_OAUTH2_CLIENT_AUTH_METHODS).optional(),
    scope: z.string().trim().max(256).nullable().optional(),
    tokenField: z.string().trim().max(64).nullable().optional(),
    clientIdField: z.string().trim().max(48).nullable().optional(),
    clientSecretField: z.string().trim().max(48).nullable().optional(),
    expiresInField: z.string().trim().max(64).nullable().optional()
  })
)
