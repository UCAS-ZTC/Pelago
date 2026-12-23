// Form state & validation helpers for Controlled Execution Proxy in Pelago Credential Vault (P3-2 & R2-1).
import {
  isOAuth2VaultAuthScheme,
  isValidVaultAuthHeaderName,
  isValidVaultHeaderPrefix,
  isValidVaultOAuthBodyField,
  isValidVaultOAuthFieldPath,
  isValidVaultQueryParamName,
  matchesVaultAllowedHost,
  parseVaultAllowedHostsWithInvalid,
  PELAGO_VAULT_ALIAS_PATTERN,
  type PelagoVaultAuthScheme,
  type PelagoVaultOAuth2ClientAuthMethod,
  type PelagoVaultSecretSlot
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoCredentialVaultSummary } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { VaultServicePreset } from './pelago-credential-vault-presets'

export type VaultProxyFormState = {
  alias: string
  proxyEnabled: boolean
  allowedHostsText: string
  authScheme: PelagoVaultAuthScheme
  headerName: string
  headerPrefix: string
  secondaryHeaderName: string
  secondaryHeaderPrefix: string
  secretSlot: PelagoVaultSecretSlot
  allowWriteMethods: boolean
  allowReadOnlyGraphql: boolean
  allowPrivateNetwork: boolean
  oauth2TokenUrl: string
  oauth2ClientAuthMethod: PelagoVaultOAuth2ClientAuthMethod
  oauth2Scope: string
  oauth2TokenField: string
  oauth2ClientIdField: string
  oauth2ClientSecretField: string
  oauth2ExpiresInField: string
}

export function initialVaultProxyFormState(
  editing: PelagoCredentialVaultSummary | null
): VaultProxyFormState {
  const p = editing?.proxy
  return {
    alias: editing?.alias ?? '',
    proxyEnabled: p?.enabled ?? false,
    allowedHostsText: p?.allowedHosts.join(', ') ?? '',
    authScheme: (p?.authScheme ?? 'bearer') as PelagoVaultAuthScheme,
    headerName: p?.headerName ?? '',
    headerPrefix: p?.headerPrefix ?? '',
    secondaryHeaderName: p?.secondaryHeaderName ?? '',
    secondaryHeaderPrefix: p?.secondaryHeaderPrefix ?? '',
    secretSlot: (p?.secretSlot ??
      (!editing?.hasSecret && editing?.hasSecondarySecret ? 'secondarySecret' : 'secretValue')) as PelagoVaultSecretSlot,
    allowWriteMethods: p?.allowWriteMethods ?? false,
    allowReadOnlyGraphql: p?.allowReadOnlyGraphql ?? false,
    allowPrivateNetwork: p?.allowPrivateNetwork ?? false,
    oauth2TokenUrl: p?.oauth2?.tokenUrl ?? '',
    oauth2ClientAuthMethod: p?.oauth2?.clientAuthMethod ?? 'basic',
    oauth2Scope: p?.oauth2?.scope ?? '',
    oauth2TokenField: p?.oauth2?.tokenField ?? '',
    oauth2ClientIdField: p?.oauth2?.clientIdField ?? '',
    oauth2ClientSecretField: p?.oauth2?.clientSecretField ?? '',
    oauth2ExpiresInField: p?.oauth2?.expiresInField ?? ''
  }
}

export function applyPresetToVaultProxyState(
  prev: VaultProxyFormState,
  preset: VaultServicePreset
): VaultProxyFormState {
  return {
    ...prev,
    alias: preset.alias,
    proxyEnabled: true,
    allowedHostsText: preset.allowedHostsText,
    authScheme: preset.authScheme,
    headerName: preset.headerName,
    headerPrefix: preset.headerPrefix,
    secondaryHeaderName: preset.secondaryHeaderName,
    secondaryHeaderPrefix: preset.secondaryHeaderPrefix,
    secretSlot: preset.secretSlot,
    allowWriteMethods: false,
    allowReadOnlyGraphql: preset.allowReadOnlyGraphql,
    allowPrivateNetwork: false,
    oauth2TokenUrl: preset.oauth2TokenUrl,
    oauth2ClientAuthMethod: preset.oauth2ClientAuthMethod,
    oauth2Scope: preset.oauth2Scope,
    oauth2TokenField: preset.oauth2TokenField,
    oauth2ClientIdField: preset.oauth2ClientIdField,
    oauth2ClientSecretField: preset.oauth2ClientSecretField,
    oauth2ExpiresInField: preset.oauth2ExpiresInField
  }
}

export function validateAndBuildVaultProxyPayload(
  state: VaultProxyFormState,
  secretPresence: { hasPrimary: boolean; hasSecondary: boolean } = { hasPrimary: true, hasSecondary: true }
) {
  const trimmedAlias = state.alias.trim().toLowerCase()
  const aliasInvalid = trimmedAlias.length > 0 && !PELAGO_VAULT_ALIAS_PATTERN.test(trimmedAlias)
  const parsedHosts = parseVaultAllowedHostsWithInvalid(state.allowedHostsText, {
    allowPrivateNetwork: state.allowPrivateNetwork
  })
  const hasInvalidHosts = state.proxyEnabled && parsedHosts.invalid.length > 0
  const hostsOverflow = state.proxyEnabled && parsedHosts.overflowed > 0
  const missingProxyHosts = state.proxyEnabled && parsedHosts.valid.length === 0
  const trimmedHeader = state.headerName.trim()
  const trimmedSecHeader = state.secondaryHeaderName.trim()
  const isOAuth = isOAuth2VaultAuthScheme(state.authScheme)
  const isDual = state.authScheme === 'dual_header'
  const needsHeader = state.authScheme === 'header' || state.authScheme === 'query' || isDual
  const keepHeader = needsHeader || isOAuth
  const keepPrefix = state.authScheme === 'header' || isDual || isOAuth
  const missingProxyHeader = state.proxyEnabled && needsHeader && !trimmedHeader
  const invalidProxyHeader =
    state.proxyEnabled &&
    keepHeader &&
    trimmedHeader.length > 0 &&
    ((state.authScheme === 'query' && !isValidVaultQueryParamName(trimmedHeader)) ||
      (state.authScheme !== 'query' && !isValidVaultAuthHeaderName(trimmedHeader)))
  const missingSecondaryHeader = state.proxyEnabled && isDual && !trimmedSecHeader
  const invalidSecondaryHeader =
    state.proxyEnabled &&
    isDual &&
    trimmedSecHeader.length > 0 &&
    (!isValidVaultAuthHeaderName(trimmedSecHeader) ||
      trimmedSecHeader.toLowerCase() === trimmedHeader.toLowerCase())
  const invalidPrimaryPrefix =
    state.proxyEnabled &&
    keepPrefix &&
    state.headerPrefix.length > 0 &&
    !isValidVaultHeaderPrefix(state.headerPrefix)
  const invalidSecondaryPrefix =
    state.proxyEnabled &&
    isDual &&
    state.secondaryHeaderPrefix.length > 0 &&
    !isValidVaultHeaderPrefix(state.secondaryHeaderPrefix)
  const invalidHeaderPrefix = invalidPrimaryPrefix || invalidSecondaryPrefix

  const trimmedTokenUrl = state.oauth2TokenUrl.trim()
  const oauthTokenUrlInvalid = (() => {
    if (!state.proxyEnabled || !isOAuth) { return false }
    if (!trimmedTokenUrl) { return true }
    try {
      const parsed = new URL(trimmedTokenUrl)
      if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password) {
        return true
      }
      return parsedHosts.valid.length > 0 && !matchesVaultAllowedHost(parsed, parsedHosts.valid, state.allowPrivateNetwork)
    } catch {
      return true
    }
  })()
  const invalidOAuthTokenField =
    state.proxyEnabled && isOAuth && state.oauth2TokenField.trim().length > 0 && !isValidVaultOAuthFieldPath(state.oauth2TokenField)
  const invalidOAuthExpiresField =
    state.proxyEnabled && isOAuth && state.oauth2ExpiresInField.trim().length > 0 && !isValidVaultOAuthFieldPath(state.oauth2ExpiresInField)
  const invalidOAuthClientIdField =
    state.proxyEnabled && isOAuth && state.oauth2ClientIdField.trim().length > 0 && !isValidVaultOAuthBodyField(state.oauth2ClientIdField)
  const invalidOAuthClientSecretField =
    state.proxyEnabled && isOAuth && state.oauth2ClientSecretField.trim().length > 0 && !isValidVaultOAuthBodyField(state.oauth2ClientSecretField)
  const oauthFieldsInvalid =
    invalidOAuthTokenField || invalidOAuthExpiresField || invalidOAuthClientIdField || invalidOAuthClientSecretField

  const missingSelectedSecret =
    state.proxyEnabled &&
    (isDual
      ? !secretPresence.hasPrimary || !secretPresence.hasSecondary
      : state.authScheme === 'oauth2_refresh_token'
        ? !secretPresence.hasSecondary
        : (state.secretSlot === 'secretValue' && !secretPresence.hasPrimary) ||
          (state.secretSlot === 'secondarySecret' && !secretPresence.hasSecondary))

  const proxyValid =
    !state.proxyEnabled ||
    (!hasInvalidHosts &&
      !hostsOverflow &&
      !missingProxyHosts &&
      !missingProxyHeader &&
      !invalidProxyHeader &&
      !missingSecondaryHeader &&
      !invalidSecondaryHeader &&
      !invalidHeaderPrefix &&
      !oauthTokenUrlInvalid &&
      !oauthFieldsInvalid &&
      !missingSelectedSecret)

  return {
    aliasInvalid, hasInvalidHosts, hostsOverflow, missingProxyHosts, missingProxyHeader,
    invalidProxyHeader, missingSecondaryHeader, invalidSecondaryHeader,
    invalidPrimaryPrefix, invalidSecondaryPrefix, invalidHeaderPrefix,
    oauthTokenUrlInvalid, invalidOAuthTokenField, invalidOAuthExpiresField,
    invalidOAuthClientIdField, invalidOAuthClientSecretField, oauthFieldsInvalid,
    missingSelectedSecret, proxyValid, parsedHosts,
    alias: trimmedAlias || null,
    proxy: state.proxyEnabled
      ? {
          enabled: true,
          allowedHosts: parsedHosts.valid,
          authScheme: state.authScheme,
          headerName: keepHeader ? trimmedHeader || null : null,
          ...(keepPrefix && state.headerPrefix.trim() ? { headerPrefix: state.headerPrefix } : {}),
          ...(isDual ? { secondaryHeaderName: trimmedSecHeader || null } : {}),
          ...(isDual && state.secondaryHeaderPrefix.trim()
            ? { secondaryHeaderPrefix: state.secondaryHeaderPrefix }
            : {}),
          secretSlot: state.secretSlot,
          allowWriteMethods: state.allowWriteMethods,
          allowReadOnlyGraphql: state.allowReadOnlyGraphql,
          allowPrivateNetwork: state.allowPrivateNetwork,
          ...(isOAuth
            ? {
                oauth2: {
                  tokenUrl: trimmedTokenUrl,
                  clientAuthMethod: state.oauth2ClientAuthMethod,
                  ...(state.oauth2Scope.trim() ? { scope: state.oauth2Scope.trim() } : {}),
                  ...(state.oauth2TokenField.trim() ? { tokenField: state.oauth2TokenField.trim() } : {}),
                  ...(state.oauth2ClientIdField.trim() ? { clientIdField: state.oauth2ClientIdField.trim() } : {}),
                  ...(state.oauth2ClientSecretField.trim()
                    ? { clientSecretField: state.oauth2ClientSecretField.trim() }
                    : {}),
                  ...(state.oauth2ExpiresInField.trim()
                    ? { expiresInField: state.oauth2ExpiresInField.trim() }
                    : {})
                }
              }
            : {})
        }
      : null
  }
}
