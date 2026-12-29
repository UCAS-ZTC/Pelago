// Status & error alert banners extracted from PelagoCredentialVaultTab.
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoVaultListResponse } from './pelago-credential-vault-client'
import { formatPelagoVaultUnavailableReason } from './pelago-credential-vault-errors'

export function PelagoCredentialVaultAlerts({
  isRemoteHost,
  vaultState,
  isStronglyEncrypted,
  error,
  orgError,
  onRetry
}: {
  isRemoteHost: boolean
  vaultState: PelagoVaultListResponse | null
  isStronglyEncrypted: boolean
  error: string | null
  orgError: string | null
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {isRemoteHost ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-border bg-muted/30 p-3.5 text-xs text-muted-foreground"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <div>
            <p className="font-medium text-foreground">
              {t('pelago.vault.localOnlyTitle', 'Passwords and keys can only be managed on this computer')}
            </p>
            <p className="mt-0.5 text-2xs">
              {t(
                'pelago.vault.localOnlyDesc',
                'For security, saved passwords and keys are never synced or read across remote computers. Switch back to this desktop computer to manage them.'
              )}
            </p>
          </div>
        </div>
      ) : null}

      {!isRemoteHost && vaultState && !isStronglyEncrypted ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3.5 text-xs text-destructive"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div>
            <p className="font-medium">
              {t('pelago.vault.unavailableTitle', 'OS encryption is unavailable — Vault locked')}
            </p>
            <p className="mt-0.5 text-2xs opacity-90">
              {formatPelagoVaultUnavailableReason(vaultState, t)}
            </p>
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"
        >
          <span className="min-w-0 break-words">{error}</span>
          <Button type="button" size="xs" variant="outline" onClick={onRetry}>
            <RefreshCw className="size-3" aria-hidden />
            <span>{t('pelago.common.retry', 'Retry')}</span>
          </Button>
        </div>
      ) : null}

      {orgError && isStronglyEncrypted ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-status-warning-border bg-status-warning-background px-3 py-2 text-2xs text-foreground"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{orgError}</span>
          </span>
          <Button type="button" size="xs" variant="outline" onClick={onRetry}>
            <RefreshCw className="size-3" aria-hidden />
            <span>{t('pelago.common.retry', 'Retry')}</span>
          </Button>
        </div>
      ) : null}
    </>
  )
}
