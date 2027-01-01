// Dialog displaying a generated Daily Briefing card when opened from the "Yesterday to Today" results list.
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcCardRecord, ZtcDrillDown } from '../../../../shared/ztc-cards/ztc-card-types'
import { ZtcCardItem } from './ZtcCardItem'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function PelagoBriefingDigestDialog({
  card,
  ownerLabel,
  offline,
  target,
  onSelectDrillDown,
  onChanged,
  onClose
}: {
  card: ZtcCardRecord | null
  ownerLabel: string
  offline: boolean
  target: ZtcCardsRuntimeTarget
  onSelectDrillDown: (drillDown: ZtcDrillDown) => void
  onChanged: () => void
  onClose: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!card) {
    return null
  }
  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent
        size="list"
        data-pelago-briefing-digest-dialog={card.cardId}
        className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden sm:max-w-2xl"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{card.title}</DialogTitle>
          <DialogDescription>
            {card.subtitle ?? t('pelago.briefing.results.digestDialogSubtitle', 'Daily briefing')}
          </DialogDescription>
        </DialogHeader>
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
          <ZtcCardItem
            card={card}
            ownerLabel={ownerLabel}
            offline={offline}
            target={target}
            onSelectDrillDown={(drillDown) => {
              onClose()
              onSelectDrillDown(drillDown)
            }}
            onChanged={onChanged}
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
