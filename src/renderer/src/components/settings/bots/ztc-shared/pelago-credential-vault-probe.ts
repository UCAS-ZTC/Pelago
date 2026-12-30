// Probe inference & localized form validation helpers for PelagoCredentialVaultForm (R2-1).
import type { Translate } from '@/i18n/use-translate'
import {
  isOAuth2VaultAuthScheme,
  isPrivateOrLoopbackHostname
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoCredentialVaultSummary } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { PELAGO_VAULT_SERVICE_PRESETS } from './pelago-credential-vault-presets'
import type {
  validateAndBuildVaultProxyPayload,
  VaultProxyFormState
} from './pelago-credential-vault-proxy-state'
import type { VaultProbeConfig } from './PelagoCredentialVaultTestSection'

const GRAPHQL_PROBE_PATH_RE = /(?:^|\/)(?:graphql|gql)(?:\/v\d+)?\/?$/i

/** Infers a working initial read-only connectivity probe when editing an existing saved vault entry. */
export function inferInitialProbeConfig(editing: PelagoCredentialVaultSummary | null): VaultProbeConfig {
  if (!editing) {
    return { probeUrl: '', probeMethod: 'GET' }
  }
  const proxy = editing.proxy
  const hosts = proxy?.allowedHosts ?? []
  if (proxy?.enabled) {
    for (const preset of PELAGO_VAULT_SERVICE_PRESETS) {
      if (!preset.probeUrl) {
        continue
      }
      const presetHost = preset.allowedHostsText.split(',')[0]?.trim().toLowerCase() ?? ''
      if (presetHost && presetHost !== 'api.example.com' && hosts.includes(presetHost)) {
        if (preset.id === 'feishu_oauth2' && !isOAuth2VaultAuthScheme(proxy.authScheme)) {
          continue
        }
        return {
          probeUrl: preset.probeUrl,
          probeMethod: preset.probeMethod,
          ...(preset.probeHeaders ? { probeHeaders: preset.probeHeaders } : {}),
          ...(preset.probeBody ? { probeBody: preset.probeBody } : {})
        }
      }
    }
    if (proxy.allowReadOnlyGraphql && editing.url) {
      try {
        if (GRAPHQL_PROBE_PATH_RE.test(new URL(editing.url).pathname)) {
          return {
            probeUrl: editing.url,
            probeMethod: 'POST',
            probeHeaders: { 'Content-Type': 'application/json' },
            probeBody: JSON.stringify({ query: 'query { __typename }' })
          }
        }
      } catch {
        // Fall through to GET probe.
      }
    }
  }
  if (editing.url) {
    return { probeUrl: editing.url, probeMethod: 'GET' }
  }
  if (proxy?.enabled && !isOAuth2VaultAuthScheme(proxy.authScheme)) {
    const concreteHost = hosts.find((h) => !h.startsWith('*.'))
    if (concreteHost) {
      const bareHost = concreteHost.startsWith('[')
        ? concreteHost.slice(0, concreteHost.indexOf(']') + 1)
        : concreteHost.split(':')[0] ?? concreteHost
      const scheme = isPrivateOrLoopbackHostname(bareHost) ? 'http' : 'https'
      return { probeUrl: `${scheme}://${concreteHost}`, probeMethod: 'GET' }
    }
  }
  return { probeUrl: '', probeMethod: 'GET' }
}

/** A GraphQL address is asked with a small query; every other one is only read. */
export function probeForUrl(
  before: VaultProbeConfig,
  probeUrl: string,
  allowReadOnlyGraphql: boolean
): VaultProbeConfig {
  return allowReadOnlyGraphql && /(?:^|\/)(?:graphql|gql)(?:\/v\d+)?\/?(?:[?#]|$)/i.test(probeUrl.trim())
    ? {
        ...before,
        probeUrl,
        probeMethod: 'POST',
        probeHeaders: { 'content-type': 'application/json', ...before.probeHeaders },
        probeBody: before.probeBody?.trim() || '{"query":"{ __typename }"}'
      }
    : { probeUrl, probeMethod: 'GET' }
}

/** Returns the first localized validation error blocking PelagoCredentialVaultForm submit, or null when valid. */
export function resolveVaultFormValidationError(input: {
  label: string
  loginIdentifier: string
  missingAclTarget: boolean
  paymentBlocked: boolean
  urlInvalid: boolean
  /** The service address is no full address on an allowed website. */
  addressInvalid: boolean
  howToUseHoldsKey: boolean
  proxyState: VaultProxyFormState
  proxyCheck: ReturnType<typeof validateAndBuildVaultProxyPayload>
  t: Translate
}): string | null {
  const { t, proxyCheck, proxyState } = input
  if (!input.label.trim()) {
    return t('pelago.vault.nameRequired', 'Give it a name.')
  }
  if (
    proxyState.proxyEnabled &&
    (proxyState.authScheme === 'basic' || isOAuth2VaultAuthScheme(proxyState.authScheme)) &&
    !input.loginIdentifier.trim()
  ) {
    return t('pelago.vault.accountRequired', 'This way of sending the key also needs the account or App ID, under More settings.')
  }
  if (input.addressInvalid) {
    return t('pelago.vault.addressRequired', 'Check the address of the service: a full https:// address on an allowed website.')
  }
  if (input.howToUseHoldsKey) {
    return t('pelago.vault.howToUse.holdsKey', 'The key stands in the text for employees. Take it out; Pelago adds it by itself.')
  }
  if (input.missingAclTarget) {
    return t('pelago.vault.selectAclTarget', 'Select at least one department or employee, or switch back to Private.')
  }
  if (input.paymentBlocked) {
    return t('pelago.vault.paymentBlocked', 'Bank cards, payment PINs, and crypto seed phrases are not allowed here. Please use a dedicated password manager.')
  }
  if (input.urlInvalid) {
    return t('pelago.vault.invalidUrlError', 'Service URL must start with http:// or https:// without embedded credentials.')
  }
  if (proxyCheck.aliasInvalid) {
    return t('pelago.vault.aliasInvalid', 'Use lowercase letters, digits, underscores, or hyphens (start with a letter or digit).')
  }
  if (proxyCheck.missingProxyHosts || proxyCheck.hasInvalidHosts || proxyCheck.hostsOverflow) {
    return t('pelago.vault.proxyHostsRequired', 'Enter at least one allowed website domain before enabling safe forwarding.')
  }
  if (
    proxyCheck.missingProxyHeader ||
    proxyCheck.invalidProxyHeader ||
    proxyCheck.missingSecondaryHeader ||
    proxyCheck.invalidSecondaryHeader
  ) {
    return t('pelago.vault.proxyHeaderRequired', 'Specify the header or query parameter name for this injection mode.')
  }
  if (proxyCheck.invalidHeaderPrefix) {
    return t('pelago.vault.invalidHeaderPrefixError', 'Header prefix must be at most 48 characters with no control characters.')
  }
  if (proxyCheck.oauthTokenUrlInvalid) {
    return t('pelago.vault.oauthTokenUrlInvalidError', 'OAuth2 Token URL must be an HTTPS address whose domain is listed under Allowed Website Domains.')
  }
  if (proxyCheck.oauthFieldsInvalid) {
    return t('pelago.vault.oauthFieldsInvalidError', 'Use letters, digits, underscores, or dots (e.g. access_token or data.token).')
  }
  if (proxyCheck.missingSelectedSecret) {
    return proxyState.authScheme === 'dual_header'
      ? t('pelago.vault.proxyDualEmptyWarn', 'Dual-header mode requires both Primary and Secondary secret values above.')
      : proxyState.authScheme === 'oauth2_refresh_token'
        ? t('pelago.vault.proxyRefreshEmptyWarn', 'OAuth2 refresh-token mode requires a Refresh Token in the Secondary Secret field above.')
        : t('pelago.vault.proxyEmptySlotWarn', 'The selected secret field is empty. Fill in the secret above or switch which field to send.')
  }
  return null
}
