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

/** Returns the first localized validation error blocking PelagoCredentialVaultForm submit, or null when valid. */
export function resolveVaultFormValidationError(input: {
  label: string
  serviceName: string
  loginIdentifier: string
  missingAclTarget: boolean
  paymentBlocked: boolean
  urlInvalid: boolean
  proxyState: VaultProxyFormState
  proxyCheck: ReturnType<typeof validateAndBuildVaultProxyPayload>
  t: Translate
}): string | null {
  const { t, proxyCheck, proxyState } = input
  if (!input.label.trim() || !input.serviceName.trim() || !input.loginIdentifier.trim()) {
    return t('pelago.vault.requiredFields', 'Fill in Entry Name, Service, and Account ID.')
  }
  if (input.missingAclTarget) {
    return t('pelago.vault.selectAclTarget', 'Select at least one department or employee, or switch visibility to Founder Private Only.')
  }
  if (input.paymentBlocked) {
    return t('pelago.vault.paymentBlocked', 'Payment cards, bank passwords, and crypto seed phrases are not permitted in Pelago Vault.')
  }
  if (input.urlInvalid) {
    return t('pelago.vault.invalidUrlError', 'Service URL must start with http:// or https:// without embedded credentials.')
  }
  if (proxyCheck.aliasInvalid) {
    return t('pelago.vault.aliasInvalid', 'Use lowercase letters, digits, underscores, or hyphens (start with a letter or digit).')
  }
  if (proxyCheck.missingProxyHosts || proxyCheck.hasInvalidHosts || proxyCheck.hostsOverflow) {
    return t('pelago.vault.proxyHostsRequired', 'Enter at least one valid allowed host before enabling Controlled Execution Proxy.')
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
    return t('pelago.vault.oauthTokenUrlInvalidError', 'OAuth2 Token Endpoint must be a valid HTTPS URL whose host is included in Bound Allowed Hosts.')
  }
  if (proxyCheck.oauthFieldsInvalid) {
    return t('pelago.vault.oauthFieldsInvalidError', 'Use letters, digits, underscores, or dots (e.g. access_token or data.token).')
  }
  if (proxyCheck.missingSelectedSecret) {
    return proxyState.authScheme === 'dual_header'
      ? t('pelago.vault.proxyDualEmptyWarn', 'Dual-header mode requires both Primary and Secondary secret values above.')
      : proxyState.authScheme === 'oauth2_refresh_token'
        ? t('pelago.vault.proxyRefreshEmptyWarn', 'OAuth2 refresh-token mode requires a Refresh Token in the Secondary Secret field above.')
        : t('pelago.vault.proxyEmptySlotWarn', 'The selected secret field is currently empty. Fill in the secret above or switch the Injected Secret Field.')
  }
  return null
}
