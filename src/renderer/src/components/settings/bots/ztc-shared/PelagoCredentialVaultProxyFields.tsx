// Controlled Execution Proxy form controls for Pelago Credential Vault (P3-2 & R2-1).
import { AlertTriangle } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import {
  formatVaultRef,
  isOAuth2VaultAuthScheme,
  PELAGO_VAULT_MAX_ALLOWED_HOSTS,
  type PelagoVaultAuthScheme,
  type PelagoVaultSecretSlot
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import { PelagoCredentialVaultOAuthFields } from './PelagoCredentialVaultOAuthFields'
import {
  validateAndBuildVaultProxyPayload,
  type VaultProxyFormState
} from './pelago-credential-vault-proxy-state'

export {
  applyPresetToVaultProxyState,
  initialVaultProxyFormState,
  validateAndBuildVaultProxyPayload,
  type VaultProxyFormState
} from './pelago-credential-vault-proxy-state'
export {
  defaultVaultEntryRefSlot,
  PelagoCredentialVaultProxyStrip
} from './PelagoCredentialVaultProxyStrip'

export function PelagoCredentialVaultProxyFields({
  state,
  hasEffectivePrimary,
  hasEffectiveSecondary,
  onChange,
  testSection
}: {
  state: VaultProxyFormState
  hasEffectivePrimary: boolean
  hasEffectiveSecondary: boolean
  onChange: (patch: Partial<VaultProxyFormState>) => void
  testSection?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const check = validateAndBuildVaultProxyPayload(state, {
    hasPrimary: hasEffectivePrimary,
    hasSecondary: hasEffectiveSecondary
  })
  const trimmedAlias = check.alias ?? ''
  const isOAuth = isOAuth2VaultAuthScheme(state.authScheme)
  const isDual = state.authScheme === 'dual_header'
  const showSlotPicker = !isDual && state.authScheme !== 'oauth2_refresh_token'
  const tokenUrlError = check.oauthTokenUrlInvalid
    ? t(
        'pelago.vault.oauthTokenUrlInvalidError',
        'OAuth2 Token Endpoint must be a valid HTTPS URL whose host is included in Bound Allowed Hosts.'
      )
    : null

  const previewSlot =
    state.authScheme === 'oauth2_refresh_token' ||
    state.secretSlot === 'secondarySecret' ||
    (!hasEffectivePrimary && hasEffectiveSecondary)
      ? 'secondary'
      : 'secret'
  const handleSchemeChange = (nextScheme: PelagoVaultAuthScheme) => {
    const keepPrimaryHeader =
      (state.authScheme === 'header' || state.authScheme === 'dual_header') &&
      (nextScheme === 'header' || nextScheme === 'dual_header')
    onChange({
      authScheme: nextScheme,
      headerName: keepPrimaryHeader ? state.headerName : '',
      headerPrefix: keepPrimaryHeader ? state.headerPrefix : '',
      secondaryHeaderName: nextScheme === 'dual_header' ? state.secondaryHeaderName : '',
      secondaryHeaderPrefix: nextScheme === 'dual_header' ? state.secondaryHeaderPrefix : ''
    })
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-border/70 bg-muted/20 p-3">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <Label htmlFor="vault-alias">
            {t('pelago.vault.aliasLabel', 'Reference Alias (optional, for Proxy & MCP)')}
          </Label>
          {trimmedAlias && !check.aliasInvalid ? (
            <Badge variant="outline" className="max-w-full">
              <span className="truncate font-mono text-3xs">
                {formatVaultRef(trimmedAlias, previewSlot)}
              </span>
            </Badge>
          ) : null}
        </div>
        <Input
          id="vault-alias"
          variant="code"
          density="compact"
          maxLength={48}
          aria-invalid={check.aliasInvalid}
          value={state.alias}
          onChange={(e) => onChange({ alias: e.target.value })}
          placeholder={t('pelago.vault.aliasPlaceholder', 'e.g. github_api or linear_token')}
        />
        {check.aliasInvalid ? (
          <p className="text-3xs text-destructive">
            {t('pelago.vault.aliasInvalid', 'Use lowercase letters, digits, underscores, or hyphens (start with a letter or digit).')}
          </p>
        ) : (
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.vault.aliasHint',
              'Use {{ref}} in Host MCP env/headers or let authorized employees call bound APIs via the proxy alias — plaintext is injected locally and never shown to AI.',
              { ref: formatVaultRef(trimmedAlias && !check.aliasInvalid ? trimmedAlias : 'my_api') }
            )}
          </p>
        )}
      </div>

      <div className="flex items-start justify-between gap-3 border-t border-border/60 pt-2.5">
        <div className="min-w-0">
          <Label htmlFor="vault-proxy-enabled">
            {t('pelago.vault.proxyEnableLabel', 'Enable Controlled Execution Proxy (Zero-Plaintext HTTP & Host MCP)')}
          </Label>
          <p className="mt-0.5 text-3xs text-muted-foreground">
            {t(
              'pelago.vault.proxyEnableDesc',
              'Allows authorized employees to invoke bound external HTTP APIs and Host MCP servers with local host-side credential injection — plaintext secrets are never exposed to AI models or transcripts.'
            )}
          </p>
        </div>
        <Switch
          id="vault-proxy-enabled"
          size="compact"
          checked={state.proxyEnabled}
          onCheckedChange={(checked) => onChange({ proxyEnabled: checked })}
        />
      </div>

      {state.proxyEnabled ? (
        <div className="flex flex-col gap-2.5 border-t border-border/50 pt-2.5">
          {check.missingSelectedSecret ? (
            <p role="alert" className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-3xs text-destructive">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">
                {isDual
                  ? t('pelago.vault.proxyDualEmptyWarn', 'Dual-header mode requires both Primary and Secondary secret values above.')
                  : state.authScheme === 'oauth2_refresh_token'
                    ? t('pelago.vault.proxyRefreshEmptyWarn', 'OAuth2 refresh-token mode requires a Refresh Token in the Secondary Secret field above.')
                    : t('pelago.vault.proxyEmptySlotWarn', 'The selected secret field is currently empty. Fill in the secret above or switch the Injected Secret Field.')}
              </span>
            </p>
          ) : null}

          <div className="flex flex-col gap-1">
            <Label htmlFor="vault-allowed-hosts">
              {t('pelago.vault.allowedHostsLabel', 'Bound Allowed Hosts (required)')}
            </Label>
            <Input
              id="vault-allowed-hosts"
              variant="code"
              density="compact"
              maxLength={512}
              aria-invalid={check.hasInvalidHosts || check.hostsOverflow || check.missingProxyHosts}
              value={state.allowedHostsText}
              onChange={(e) => onChange({ allowedHostsText: e.target.value })}
              placeholder={t('pelago.vault.allowedHostsPlaceholder', 'e.g. api.github.com, *.linear.app')}
            />
            {check.hasInvalidHosts ? (
              <p className="flex items-start gap-1 text-3xs text-destructive">
                <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
                <span className="min-w-0 break-all">
                  {t('pelago.vault.allowedHostsInvalid', 'Invalid host rule(s): {{hosts}}', {
                    hosts: check.parsedHosts.invalid.join(', ')
                  })}
                </span>
              </p>
            ) : check.hostsOverflow ? (
              <p className="text-3xs text-destructive">
                {t('pelago.vault.allowedHostsOverflow', 'At most {{max}} allowed hosts can be configured.', {
                  max: PELAGO_VAULT_MAX_ALLOWED_HOSTS
                })}
              </p>
            ) : (
              <p className="text-3xs text-muted-foreground">
                {t(
                  'pelago.vault.allowedHostsHint',
                  'Comma-separated exact domains, *.suffix wildcards, or explicit host:port (required for local/loopback targets when private hosts are enabled). Safe redirects are followed only within this allowlist.'
                )}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor="vault-auth-scheme">
                {t('pelago.vault.authSchemeLabel', 'Injection Mode')}
              </Label>
              <Select
                value={state.authScheme}
                onValueChange={(v) => handleSchemeChange(v as PelagoVaultAuthScheme)}
              >
                <SelectTrigger id="vault-auth-scheme" className="w-full" size="sm" density="compact">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="bearer">{t('pelago.vault.schemeBearer', 'Authorization: Bearer')}</SelectItem>
                  <SelectItem value="header">{t('pelago.vault.schemeHeader', 'Custom HTTP Header')}</SelectItem>
                  <SelectItem value="dual_header">{t('pelago.vault.schemeDualHeader', 'Dual-Secret Custom Headers')}</SelectItem>
                  <SelectItem value="oauth2_client_credentials">{t('pelago.vault.schemeOAuthClient', 'OAuth2 Client Credentials (Auto-Refresh)')}</SelectItem>
                  <SelectItem value="oauth2_refresh_token">{t('pelago.vault.schemeOAuthRefresh', 'OAuth2 Refresh Token (Auto-Refresh)')}</SelectItem>
                  <SelectItem value="basic">{t('pelago.vault.schemeBasic', 'HTTP Basic (Account + Secret)')}</SelectItem>
                  <SelectItem value="query">{t('pelago.vault.schemeQuery', 'URL Query Parameter')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {showSlotPicker ? (
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor="vault-secret-slot">
                  {t('pelago.vault.secretSlotLabel', 'Injected Secret Field')}
                </Label>
                <Select
                  value={state.secretSlot}
                  onValueChange={(v) => onChange({ secretSlot: v as PelagoVaultSecretSlot })}
                >
                  <SelectTrigger id="vault-secret-slot" className="w-full" size="sm" density="compact">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="secretValue">{t('pelago.vault.slotPrimary', 'Primary API Key / Secret')}</SelectItem>
                    <SelectItem value="secondarySecret">{t('pelago.vault.slotSecondary', 'Secondary Token / Secret')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>

          {state.authScheme === 'header' || state.authScheme === 'query' || isDual ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor="vault-header-name">
                  {state.authScheme === 'query'
                    ? t('pelago.vault.customQueryLabel', 'Query Parameter Name')
                    : isDual
                      ? t('pelago.vault.primaryHeaderLabel', 'Primary Header Name')
                      : t('pelago.vault.customHeaderLabel', 'Header Name')}
                </Label>
                <Input
                  id="vault-header-name"
                  variant="code"
                  density="compact"
                  maxLength={64}
                  aria-invalid={check.missingProxyHeader || check.invalidProxyHeader}
                  value={state.headerName}
                  onChange={(e) => onChange({ headerName: e.target.value })}
                  placeholder={state.authScheme === 'query' ? 'api_key' : 'X-API-Key'}
                />
                {check.missingProxyHeader ? (
                  <p className="text-3xs text-destructive">
                    {t('pelago.vault.proxyHeaderRequired', 'Specify the header or query parameter name for this injection mode.')}
                  </p>
                ) : check.invalidProxyHeader ? (
                  <p className="text-3xs text-destructive">
                    {state.authScheme === 'query'
                      ? t('pelago.vault.invalidQueryParamError', 'Invalid query parameter name (use letters, digits, dots, hyphens, or underscores).')
                      : t('pelago.vault.invalidHeaderNameError', 'Invalid or forbidden custom HTTP header name (use letters, digits, hyphens, or underscores; Host/Cookie are forbidden).')}
                  </p>
                ) : null}
              </div>
              {state.authScheme !== 'query' ? (
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor="vault-header-prefix">
                    {t('pelago.vault.headerPrefixLabel', 'Value Prefix (optional)')}
                  </Label>
                  <Input
                    id="vault-header-prefix"
                    variant="code"
                    density="compact"
                    maxLength={48}
                    aria-invalid={check.invalidPrimaryPrefix}
                    value={state.headerPrefix}
                    onChange={(e) => onChange({ headerPrefix: e.target.value })}
                    placeholder="Token "
                  />
                  {check.invalidPrimaryPrefix ? (
                    <p className="text-3xs text-destructive">
                      {t('pelago.vault.invalidHeaderPrefixError', 'Header prefix must be at most 48 characters with no control characters.')}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {isDual ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor="vault-secondary-header-name">
                  {t('pelago.vault.secondaryHeaderLabel', 'Secondary Header Name')}
                </Label>
                <Input
                  id="vault-secondary-header-name"
                  variant="code"
                  density="compact"
                  maxLength={64}
                  aria-invalid={check.missingSecondaryHeader || check.invalidSecondaryHeader}
                  value={state.secondaryHeaderName}
                  onChange={(e) => onChange({ secondaryHeaderName: e.target.value })}
                  placeholder="X-API-Secret"
                />
                {check.missingSecondaryHeader ? (
                  <p className="text-3xs text-destructive">
                    {t('pelago.vault.proxyHeaderRequired', 'Specify the header or query parameter name for this injection mode.')}
                  </p>
                ) : check.invalidSecondaryHeader ? (
                  <p className="text-3xs text-destructive">
                    {state.secondaryHeaderName.trim().toLowerCase() === state.headerName.trim().toLowerCase()
                      ? t('pelago.vault.distinctHeadersError', 'Primary and secondary header names must be different.')
                      : t('pelago.vault.invalidHeaderNameError', 'Invalid or forbidden custom HTTP header name (use letters, digits, hyphens, or underscores; Host/Cookie are forbidden).')}
                  </p>
                ) : null}
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor="vault-secondary-header-prefix">
                  {t('pelago.vault.secondaryHeaderPrefixLabel', 'Secondary Prefix (optional)')}
                </Label>
                <Input
                  id="vault-secondary-header-prefix"
                  variant="code"
                  density="compact"
                  maxLength={48}
                  aria-invalid={check.invalidSecondaryPrefix}
                  value={state.secondaryHeaderPrefix}
                  onChange={(e) => onChange({ secondaryHeaderPrefix: e.target.value })}
                  placeholder=""
                />
                {check.invalidSecondaryPrefix ? (
                  <p className="text-3xs text-destructive">
                    {t('pelago.vault.invalidHeaderPrefixError', 'Header prefix must be at most 48 characters with no control characters.')}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          {isOAuth ? (
            <PelagoCredentialVaultOAuthFields
              state={state}
              tokenUrlError={tokenUrlError}
              invalidHeaderName={check.invalidProxyHeader}
              invalidHeaderPrefix={check.invalidPrimaryPrefix}
              invalidTokenField={check.invalidOAuthTokenField}
              invalidExpiresField={check.invalidOAuthExpiresField}
              invalidClientIdField={check.invalidOAuthClientIdField}
              invalidClientSecretField={check.invalidOAuthClientSecretField}
              onChange={onChange}
            />
          ) : null}

          <div className="flex flex-col gap-2 pt-0.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="vault-allow-writes">
                {t('pelago.vault.allowWriteMethods', 'Allow write methods (POST / PUT / PATCH / DELETE)')}
              </Label>
              <Switch
                id="vault-allow-writes"
                size="compact"
                checked={state.allowWriteMethods}
                onCheckedChange={(checked) => onChange({ allowWriteMethods: checked })}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="vault-allow-graphql-ro">
                {t('pelago.vault.allowReadOnlyGraphql', 'Allow read-only GraphQL queries (POST query)')}
              </Label>
              <Switch
                id="vault-allow-graphql-ro"
                size="compact"
                checked={state.allowReadOnlyGraphql}
                onCheckedChange={(checked) => onChange({ allowReadOnlyGraphql: checked })}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="vault-allow-private">
                {t('pelago.vault.allowPrivateNetwork', 'Allow private / LAN / localhost hosts')}
              </Label>
              <Switch
                id="vault-allow-private"
                size="compact"
                checked={state.allowPrivateNetwork}
                onCheckedChange={(checked) => onChange({ allowPrivateNetwork: checked })}
              />
            </div>
          </div>

          {testSection}
        </div>
      ) : null}
    </div>
  )
}
