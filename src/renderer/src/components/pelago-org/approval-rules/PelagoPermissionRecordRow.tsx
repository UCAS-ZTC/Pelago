// One line of the permission record: five columns, or two lines where there is no room for them.
import { Loader2, Users } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { Button } from '@/components/ui/button'
import { formatUiRelativeTime } from '@/i18n/relative-time-format'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import type { PelagoStandingPermission } from '../../../../../shared/ztc-bots/pelago-standing-permission'
import { describeStandingPermission } from '../pelago-standing-offer'

export const RECORD_COLUMNS =
  '@[46rem]/records:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.3fr)_7rem_4.5rem]'

function Cell({
  label,
  className,
  children
}: {
  label: string
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div role="cell" className={cn('min-w-0 break-words', className)}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  )
}

export function PelagoPermissionRecordRow({
  item,
  bot,
  readAt,
  busy,
  onRevoke
}: {
  item: PelagoStandingPermission
  /** The employee it is for, when they are still on the list. */
  bot: Bot | null
  readAt: number
  busy: boolean
  onRevoke: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const { who, what, content, scope } = describeStandingPermission(item, t)

  const usage = ((): string | null => {
    // Calls of a saved service and work on a server are not counted, so nothing is said about them.
    if (item.what.kind === 'service' || item.what.kind === 'server') {
      return null
    }
    if (item.lastUsedAt !== null) {
      return t('pelago.standing.usedLast', 'Last used {{when}} · {{count}} times', {
        when: formatUiRelativeTime(item.lastUsedAt - readAt, locale),
        count: item.uses
      })
    }
    return item.uses > 0
      ? t('pelago.standing.usedCountOnly', 'Used {{count}} times', { count: item.uses })
      : t('pelago.standing.unused', 'Not used yet')
  })()

  return (
    <div
      role="row"
      data-pelago-standing-row={item.id}
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-b border-border py-3 last:border-b-0 @[46rem]/records:min-h-16',
        RECORD_COLUMNS
      )}
    >
      <Cell
        label={t('pelago.standing.column.content', 'Permission')}
        className="text-sm text-foreground"
      >
        <div>{content}</div>
        {usage ? (
          <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">{usage}</div>
        ) : null}
      </Cell>
      <div
        role="presentation"
        className="col-span-2 row-start-2 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 @[46rem]/records:contents"
      >
        <Cell
          label={t('pelago.standing.column.who', 'Employee')}
          className="flex items-center gap-2 text-sm text-foreground"
        >
          {bot ? (
            <BotAvatar bot={bot} className="size-6 shrink-0 rounded-full text-2xs" />
          ) : item.bot === null ? (
            <Users className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          ) : null}
          <span className="min-w-0 break-words">{who}</span>
        </Cell>
        <Cell
          label={t('pelago.standing.column.scope', 'Scope')}
          className="text-xs text-muted-foreground [overflow-wrap:anywhere]"
        >
          {scope}
        </Cell>
        <Cell
          label={t('pelago.standing.column.date', 'Date')}
          className="text-xs text-muted-foreground tabular-nums"
        >
          {item.createdAt === null ? (
            t('pelago.standing.dateUnknown', 'Not recorded')
          ) : (
            <time
              dateTime={new Date(item.createdAt).toISOString()}
              title={new Date(item.createdAt).toLocaleString(locale)}
            >
              {new Date(item.createdAt).toLocaleDateString(locale, {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
              })}
            </time>
          )}
        </Cell>
      </div>
      <div
        role="cell"
        className="col-start-2 row-start-1 flex justify-end @[46rem]/records:col-auto @[46rem]/records:row-auto"
      >
        <Button
          type="button"
          size="xs"
          variant="link"
          disabled={busy}
          aria-label={t('pelago.standing.revokeAria', 'Take back: {{who}} — {{what}}', {
            who,
            what
          })}
          onClick={onRevoke}
        >
          {busy ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : null}
          <span>{t('pelago.standing.revoke', 'Take back')}</span>
        </Button>
      </div>
    </div>
  )
}
