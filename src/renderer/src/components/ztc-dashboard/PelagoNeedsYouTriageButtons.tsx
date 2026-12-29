// "Later" and "read" for an inbox entry that asks for no decision.
import { Check, Clock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoNeedsYouItem } from './use-pelago-needs-you-inbox'

export function PelagoNeedsYouTriageButtons({
  item,
  busy,
  onSnoozeItem,
  onSettleItem
}: {
  item: PelagoNeedsYouItem
  busy: boolean
  onSnoozeItem?: (item: PelagoNeedsYouItem) => void
  onSettleItem?: (item: PelagoNeedsYouItem) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {item.tier === 'items' && onSnoozeItem ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          data-pelago-triage-snooze={item.id}
          aria-label={t('pelago.triage.snoozeAria', 'Snooze {{title}} for 2 hours', {
            title: item.title
          })}
          title={t('pelago.triage.snoozeShort', 'Snooze 2h')}
          onClick={() => onSnoozeItem(item)}
        >
          <Clock className="size-3" aria-hidden />
        </Button>
      ) : null}
      {item.tier === 'items' && onSettleItem ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          data-pelago-triage-settle={item.id}
          aria-label={t('pelago.triage.settleOneAria', 'Mark {{title}} as read', {
            title: item.title
          })}
          title={t('pelago.triage.settleShort', 'Mark read')}
          onClick={() => onSettleItem(item)}
        >
          <Check className="size-3" aria-hidden />
        </Button>
      ) : null}
    </>
  )
}
