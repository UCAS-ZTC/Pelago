// Recently blocked/unpaired senders ring buffer UI with one-click Approve & Dismiss actions.
import { Check, ShieldAlert, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { BlockedSenderEntry } from '../../../../shared/im-bridge/im-bridge-extended-schemas'

export function PelagoImBlockedSendersList({
  entries,
  disabled = false,
  onApprove,
  onDismiss
}: {
  entries: readonly BlockedSenderEntry[]
  disabled?: boolean
  onApprove: (entry: BlockedSenderEntry) => void
  onDismiss: (entry: BlockedSenderEntry) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (entries.length === 0) {
    return null
  }
  return (
    <div
      data-pelago-blocked-senders=""
      className="flex flex-col gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <ShieldAlert
            className="size-3.5 shrink-0 text-[var(--status-warning-foreground)]"
            aria-hidden
          />
          <span>
            {t('pelago.imBridge.blocked.title', 'Recently blocked senders ({{count}})', {
              count: entries.length
            })}
          </span>
        </div>
        <Badge variant="outline">
          {t('pelago.imBridge.blocked.ringCap', 'Last 10')}
        </Badge>
      </div>
      <div className="flex flex-col gap-1.5">
        {entries.map((entry) => (
          <div
            key={`${entry.channel}:${entry.kind}:${entry.id}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-card px-2.5 py-1.5 text-2xs"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="secondary">
                  {entry.kind === 'group'
                    ? t('pelago.imBridge.blocked.kindGroup', 'Group')
                    : t('pelago.imBridge.blocked.kindUser', 'User')}
                </Badge>
                <span className="truncate font-mono text-foreground">
                  {entry.displayName ? `${entry.displayName} (${entry.id})` : entry.id}
                </span>
              </div>
              {entry.preview ? (
                <p className="mt-0.5 truncate text-3xs text-muted-foreground">{entry.preview}</p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={() => onApprove(entry)}
              >
                <Check className="size-3" aria-hidden />
                <span>{t('pelago.imBridge.blocked.approve', 'Approve')}</span>
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={disabled}
                aria-label={t('pelago.imBridge.blocked.dismiss', 'Dismiss')}
                onClick={() => onDismiss(entry)}
              >
                <X className="size-3" aria-hidden />
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
