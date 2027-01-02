// The newest entries of the record of saved keys (shows real load errors instead of a false empty state).
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoCredentialVaultAuditEntry } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { formatVaultAuditDetail, vaultAuditActionLabel } from './pelago-credential-vault-client'

export function PelagoCredentialVaultAuditCard({
  audits,
  loading,
  error,
  onRetry
}: {
  audits: readonly PelagoCredentialVaultAuditEntry[]
  loading: boolean
  error: string | null
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2">
      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-2xs text-destructive"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <AlertCircle className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{error}</span>
          </span>
          <Button type="button" size="xs" variant="outline" disabled={loading} onClick={onRetry}>
            <RefreshCw className="size-3" aria-hidden />
            <span>{t('pelago.common.retry', 'Retry')}</span>
          </Button>
        </div>
      ) : loading && audits.length === 0 ? (
        <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          <span>{t('pelago.vault.auditLoading', 'Loading activity…')}</span>
        </div>
      ) : audits.length === 0 ? (
        <p className="text-2xs text-muted-foreground">
          {t('pelago.vault.auditEmpty', 'No activity recorded yet.')}
        </p>
      ) : (
        <div className="scrollbar-sleek max-h-[60dvh] divide-y divide-border/70 overflow-y-auto text-[13px]">
          {audits.map((row) => {
            const detailText = row.detail ? formatVaultAuditDetail(row.detail, t) : null
            return (
              <div
                key={row.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2"
              >
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
                  <Badge variant="outline">{vaultAuditActionLabel(row.action, t)}</Badge>
                  <span className="min-w-0 max-w-full truncate font-medium text-foreground" title={row.entryLabel}>
                    {row.entryLabel}
                  </span>
                  {detailText ? (
                    <span className="min-w-0 max-w-full truncate text-muted-foreground" title={detailText}>
                      {detailText}
                    </span>
                  ) : null}
                </div>
                <span className="shrink-0 font-mono text-3xs text-muted-foreground">
                  {new Date(row.timestamp).toLocaleString(getIntlLocale())}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
