// Entry-card reference copy strip & protocol status badge for Pelago Credential Vault (P3-2 & R2-1).
import { Copy, Shield, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import {
  formatVaultRef,
  type PelagoVaultAuthScheme
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoCredentialVaultSummary } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'

export function vaultAuthSchemeShortLabel(
  scheme: PelagoVaultAuthScheme,
  t: ReturnType<typeof useTranslate>
): string {
  switch (scheme) {
    case 'bearer':
      return t('pelago.vault.schemeBearerShort', 'Bearer')
    case 'header':
      return t('pelago.vault.schemeHeaderShort', 'Header')
    case 'dual_header':
      return t('pelago.vault.schemeDualHeaderShort', 'Dual Key')
    case 'oauth2_client_credentials':
      return t('pelago.vault.schemeOAuthClientShort', 'OAuth2')
    case 'oauth2_refresh_token':
      return t('pelago.vault.schemeOAuthRefreshShort', 'OAuth2 Refresh')
    case 'basic':
      return t('pelago.vault.schemeBasicShort', 'Basic')
    case 'query':
      return t('pelago.vault.schemeQueryShort', 'Query')
  }
}

export function defaultVaultEntryRefSlot(entry: PelagoCredentialVaultSummary): 'secret' | 'secondary' {
  return entry.proxy?.authScheme === 'oauth2_refresh_token' ||
    entry.proxy?.secretSlot === 'secondarySecret' ||
    (!entry.hasSecret && entry.hasSecondarySecret)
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
      .then(() =>
        toast.success(
          t('pelago.vault.refCopied', 'Copied reference {{ref}} (no plaintext secret).', {
            ref: refToken
          })
        )
      )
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
                scheme: vaultAuthSchemeShortLabel(proxy.authScheme, t),
                mode: proxy.allowWriteMethods || (proxy.mainCall && proxy.mainCall.method !== 'GET')
                  ? t('pelago.vault.proxyReadWrite', 'Read/Write')
                  : t('pelago.vault.proxyReadOnly', 'Read-only')
              })}
            </span>
          </Badge>
          {entry.standingCalls?.length ? (
            <Badge
              variant="outline"
              title={entry.standingCalls.map(({ method, address }) => `${method} ${address}`).join('\n')}
            >
              {t('pelago.vault.noAskBadge', 'Runs without asking: {{count}}', { count: entry.standingCalls.length })}
            </Badge>
          ) : null}
          {proxy.allowReadOnlyGraphql ? (
            <Badge variant="outline">
              <span>{t('pelago.vault.graphqlBadge', 'GraphQL RO')}</span>
            </Badge>
          ) : null}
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
          <span>{t('pelago.vault.proxyOffHint', 'Saved only · Proxy off')}</span>
        </span>
      )}
    </div>
  )
}
