// Controlled Execution Proxy form controls & Entry Card reference strip for Pelago Credential Vault (P3-2).
import { AlertTriangle, Copy, Shield, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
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
  isValidVaultAuthHeaderName,
  isValidVaultQueryParamName,
  parseVaultAllowedHostsWithInvalid,
  PELAGO_VAULT_ALIAS_PATTERN,
  PELAGO_VAULT_MAX_ALLOWED_HOSTS,
  type PelagoVaultAuthScheme,
  type PelagoVaultSecretSlot
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoCredentialVaultSummary } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'

export type VaultProxyFormState = {
  alias: string
  proxyEnabled: boolean
  allowedHostsText: string
  authScheme: PelagoVaultAuthScheme
  headerName: string
  secretSlot: PelagoVaultSecretSlot
  allowWriteMethods: boolean
  allowPrivateNetwork: boolean
}

export function initialVaultProxyFormState(
  editing: PelagoCredentialVaultSummary | null
): VaultProxyFormState {
  return {
    alias: editing?.alias ?? '',
    proxyEnabled: editing?.proxy?.enabled ?? false,
    allowedHostsText: editing?.proxy?.allowedHosts.join(', ') ?? '',
    authScheme: (editing?.proxy?.authScheme ?? 'bearer') as PelagoVaultAuthScheme,
    headerName: editing?.proxy?.headerName ?? '',
    secretSlot: (editing?.proxy?.secretSlot ??
      (!editing?.hasSecret && editing?.hasSecondarySecret ? 'secondarySecret' : 'secretValue')) as PelagoVaultSecretSlot,
    allowWriteMethods: editing?.proxy?.allowWriteMethods ?? false,
    allowPrivateNetwork: editing?.proxy?.allowPrivateNetwork ?? false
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
  const missingProxyHeader =
    state.proxyEnabled &&
    (state.authScheme === 'header' || state.authScheme === 'query') &&
    !trimmedHeader
  const invalidProxyHeader =
    state.proxyEnabled &&
    trimmedHeader.length > 0 &&
    ((state.authScheme === 'header' && !isValidVaultAuthHeaderName(trimmedHeader)) ||
      (state.authScheme === 'query' && !isValidVaultQueryParamName(trimmedHeader)))
  const missingSelectedSecret =
    state.proxyEnabled &&
    ((state.secretSlot === 'secretValue' && !secretPresence.hasPrimary) ||
      (state.secretSlot === 'secondarySecret' && !secretPresence.hasSecondary))

  return {
    aliasInvalid,
    hasInvalidHosts,
    hostsOverflow,
    missingProxyHosts,
    missingProxyHeader,
    invalidProxyHeader,
    missingSelectedSecret,
    parsedHosts,
    alias: trimmedAlias || null,
    // Return `null` cleanly when disabled so no ghost `allowedHosts` / `allowPrivateNetwork` persists.
    proxy: state.proxyEnabled
      ? {
          enabled: true,
          allowedHosts: parsedHosts.valid,
          authScheme: state.authScheme,
          headerName:
            state.authScheme === 'header' || state.authScheme === 'query' ? trimmedHeader || null : null,
          secretSlot: state.secretSlot,
          allowWriteMethods: state.allowWriteMethods,
          allowPrivateNetwork: state.allowPrivateNetwork
        }
      : null
  }
}

export function PelagoCredentialVaultProxyFields({
  state,
  hasEffectivePrimary,
  hasEffectiveSecondary,
  onChange
}: {
  state: VaultProxyFormState
  hasEffectivePrimary: boolean
  hasEffectiveSecondary: boolean
  onChange: (patch: Partial<VaultProxyFormState>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const check = validateAndBuildVaultProxyPayload(state, {
    hasPrimary: hasEffectivePrimary,
    hasSecondary: hasEffectiveSecondary
  })
  const trimmedAlias = check.alias ?? ''
  const needsHeaderName = state.authScheme === 'header' || state.authScheme === 'query'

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
                {formatVaultRef(trimmedAlias, state.secretSlot === 'secondarySecret' ? 'secondary' : 'secret')}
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
            {t(
              'pelago.vault.aliasInvalid',
              'Use lowercase letters, digits, underscores, or hyphens (start with a letter or digit).'
            )}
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
            {t('pelago.vault.proxyEnableLabel', 'Controlled Execution Proxy (Zero-Plaintext HTTP & MCP)')}
          </Label>
          <p className="mt-0.5 text-3xs text-muted-foreground">
            {t(
              'pelago.vault.proxyEnableDesc',
              'Allow authorized employees to call bound API hosts (and Host MCP servers) via host-level credential injection without ever seeing the token.'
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
            <p className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-3xs text-destructive">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">
                {t(
                  'pelago.vault.proxyEmptySlotWarn',
                  'The selected secret field is currently empty. Fill in the secret above or switch the Injected Secret Field.'
                )}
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
                  'Comma-separated HTTPS hostnames (local/loopback hosts require an explicit :port when private hosts are enabled). Redirects are always blocked.'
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
                onValueChange={(v) => onChange({ authScheme: v as PelagoVaultAuthScheme })}
              >
                <SelectTrigger id="vault-auth-scheme" className="w-full" size="sm" density="compact">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="bearer">{t('pelago.vault.schemeBearer', 'Authorization: Bearer')}</SelectItem>
                  <SelectItem value="header">{t('pelago.vault.schemeHeader', 'Custom HTTP Header')}</SelectItem>
                  <SelectItem value="basic">{t('pelago.vault.schemeBasic', 'HTTP Basic (Account + Secret)')}</SelectItem>
                  <SelectItem value="query">{t('pelago.vault.schemeQuery', 'URL Query Parameter')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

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
                  <SelectItem value="secretValue">{t('pelago.vault.slotPrimary', 'Primary Password / Key')}</SelectItem>
                  <SelectItem value="secondarySecret">{t('pelago.vault.slotSecondary', 'Secondary Token / API Key')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {needsHeaderName ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor="vault-header-name">
                {state.authScheme === 'header'
                  ? t('pelago.vault.customHeaderLabel', 'Header Name')
                  : t('pelago.vault.customQueryLabel', 'Query Parameter Name')}
              </Label>
              <Input
                id="vault-header-name"
                variant="code"
                density="compact"
                maxLength={64}
                aria-invalid={check.missingProxyHeader || check.invalidProxyHeader}
                value={state.headerName}
                onChange={(e) => onChange({ headerName: e.target.value })}
                placeholder={state.authScheme === 'header' ? 'X-API-Key' : 'api_key'}
              />
              {check.invalidProxyHeader ? (
                <p className="text-3xs text-destructive">
                  {state.authScheme === 'header'
                    ? t('pelago.vault.invalidHeaderNameError', 'Invalid or forbidden custom HTTP header name.')
                    : t('pelago.vault.invalidQueryParamError', 'Invalid query parameter name.')}
                </p>
              ) : null}
            </div>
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
        </div>
      ) : null}
    </div>
  )
}

function schemeShortLabel(scheme: PelagoVaultAuthScheme, t: ReturnType<typeof useTranslate>): string {
  switch (scheme) {
    case 'bearer': return t('pelago.vault.schemeBearerShort', 'Bearer')
    case 'header': return t('pelago.vault.schemeHeaderShort', 'Header')
    case 'basic': return t('pelago.vault.schemeBasicShort', 'Basic')
    case 'query': return t('pelago.vault.schemeQueryShort', 'Query')
  }
}

export function defaultVaultEntryRefSlot(entry: PelagoCredentialVaultSummary): 'secret' | 'secondary' {
  return entry.proxy?.secretSlot === 'secondarySecret' || (!entry.hasSecret && entry.hasSecondarySecret)
    ? 'secondary'
    : 'secret'
}

export function PelagoCredentialVaultProxyStrip({
  entry
}: {
  entry: PelagoCredentialVaultSummary
}): React.JSX.Element {
  const t = useTranslate()
  const refToken = formatVaultRef(entry.alias ?? entry.id, defaultVaultEntryRefSlot(entry))
  const proxy = entry.proxy

  const handleCopyRef = () => {
    const writeText = navigator.clipboard?.writeText
    if (typeof writeText !== 'function') {
      toast.error(t('pelago.vault.copyFailed', 'Copy failed.'))
      return
    }
    void navigator.clipboard
      .writeText(refToken)
      .then(() => toast.success(t('pelago.vault.refCopied', 'Copied reference {{ref}} (no plaintext secret).', { ref: refToken })))
      .catch(() => toast.error(t('pelago.vault.copyFailed', 'Copy failed.')))
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-3xs">
      <button
        type="button"
        onClick={handleCopyRef}
        className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/70 bg-muted/30 px-2 py-0.5 font-mono text-3xs text-foreground/90 transition-colors hover:border-primary/40 hover:text-primary"
        title={t('pelago.vault.copyRefHint', 'Copy non-secret vault reference for MCP or Proxy')}
      >
        <span className="truncate">{refToken}</span>
        <Copy className="size-2.5 shrink-0 opacity-70" aria-hidden />
      </button>
      {proxy?.enabled && proxy.allowedHosts.length > 0 ? (
        <>
          <Badge variant="secondary" className="max-w-full">
            <ShieldCheck className="size-2.5 shrink-0 text-status-success" aria-hidden />
            <span className="truncate">
              {t('pelago.vault.proxyActiveBadge', 'Proxy · {{scheme}} · {{mode}}', {
                scheme: schemeShortLabel(proxy.authScheme, t),
                mode: proxy.allowWriteMethods
                  ? t('pelago.vault.proxyReadWrite', 'Read/Write')
                  : t('pelago.vault.proxyReadOnly', 'Read-only')
              })}
            </span>
          </Badge>
          <span
            className="min-w-0 max-w-full truncate font-mono text-3xs text-muted-foreground"
            title={proxy.allowedHosts.join(', ')}
          >
            {proxy.allowedHosts.slice(0, 2).join(', ')}
            {proxy.allowedHosts.length > 2 ? ` +${proxy.allowedHosts.length - 2}` : ''}
          </span>
        </>
      ) : (
        <span className="inline-flex items-center gap-1 text-3xs text-muted-foreground">
          <Shield className="size-2.5 shrink-0 opacity-70" aria-hidden />
          <span>{t('pelago.vault.proxyOffHint', 'Metadata only · Proxy & MCP off')}</span>
        </span>
      )}
    </div>
  )
}
