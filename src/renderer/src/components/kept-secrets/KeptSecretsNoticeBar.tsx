// Compact notice strip shown above any input box when passwords were kept or could not be kept.
import { AlertCircle, KeyRound, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { KeptSecretsNotice } from '@/lib/kept-secrets/kept-secrets-notice'

export function KeptSecretsNoticeBar({
  notice,
  className
}: {
  notice: KeptSecretsNotice | null
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!notice) {
    return null
  }
  const isError = notice.kind === 'error'
  const Icon = isError ? AlertCircle : KeyRound
  const dismissLabel = t('components.native-chat.notices.dismiss', 'Dismiss')
  return (
    <div
      role={isError ? 'alert' : 'status'}
      data-kept-secrets-notice={notice.kind}
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs text-card-foreground',
        isError ? 'border-destructive/30 bg-destructive/5' : 'border-border bg-card',
        className
      )}
    >
      <Icon
        aria-hidden
        className={cn('size-3.5 shrink-0', isError ? 'text-destructive' : 'text-muted-foreground')}
      />
      <p
        className={cn(
          'min-w-40 flex-1 select-text leading-5 [overflow-wrap:anywhere]',
          isError ? 'text-foreground' : 'text-muted-foreground'
        )}
      >
        {notice.text}
      </p>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <Button type="button" variant="outline" size="xs" onClick={notice.action.onClick}>
          {notice.action.label}
        </Button>
        {notice.otherAction ? (
          <Button type="button" variant="outline" size="xs" onClick={notice.otherAction.onClick}>
            {notice.otherAction.label}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={dismissLabel}
          title={dismissLabel}
          onClick={notice.onDismiss}
        >
          <X />
        </Button>
      </div>
    </div>
  )
}
