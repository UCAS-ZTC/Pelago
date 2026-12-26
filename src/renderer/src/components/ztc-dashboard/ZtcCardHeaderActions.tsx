// Header action strip (reorder arrows, span cycle, pin toggle, remove confirm) for ZtcCardItem.
import { ArrowDown, ArrowUp, Columns2, Pin, PinOff, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PelagoReadAloudButton } from '@/components/speech/PelagoReadAloudButton'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ZtcCardSpan } from '../../../../shared/ztc-cards/ztc-card-types'
import type { ZtcCardReorderControl } from './ZtcCardItem'

export function ZtcCardHeaderActions({
  pinned,
  span,
  compact,
  confirmRemove,
  actionBlocked,
  showReorderControls,
  reorder,
  reorderBlocked,
  reorderTitle,
  readAloudText,
  onCycleSpan,
  onTogglePin,
  onRemove,
  onCancelRemove
}: {
  pinned: boolean
  span: ZtcCardSpan
  compact: boolean
  confirmRemove: boolean
  actionBlocked: boolean
  showReorderControls: boolean
  reorder?: ZtcCardReorderControl
  reorderBlocked: boolean
  reorderTitle: string
  readAloudText?: string
  onCycleSpan: () => void
  onTogglePin: () => void
  onRemove: () => void
  onCancelRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()

  if (confirmRemove) {
    return (
      <div className="flex shrink-0 items-center gap-0.5">
        <Button size="xs" variant="destructive" disabled={actionBlocked} onClick={onRemove}>
          {t('ztc.cards.remove', 'Remove')}
        </Button>
        <Button size="xs" variant="ghost" disabled={actionBlocked} onClick={onCancelRemove}>
          {t('ztc.cards.cancel', 'Cancel')}
        </Button>
      </div>
    )
  }

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {showReorderControls && reorder ? (
        <>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-disabled={reorderBlocked || !reorder.canMoveEarlier || undefined}
            onClick={() => {
              if (!reorderBlocked && reorder.canMoveEarlier) {
                reorder.onMoveEarlier()
              }
            }}
            title={
              reorder.disabled || reorder.busy
                ? reorderTitle
                : t('pelago.cards.moveEarlier', 'Move earlier')
            }
            aria-label={t('pelago.cards.moveEarlier', 'Move earlier')}
          >
            <ArrowUp
              className={cn('size-3', (reorderBlocked || !reorder.canMoveEarlier) && 'opacity-35')}
            />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-disabled={reorderBlocked || !reorder.canMoveLater || undefined}
            onClick={() => {
              if (!reorderBlocked && reorder.canMoveLater) {
                reorder.onMoveLater()
              }
            }}
            title={
              reorder.disabled || reorder.busy
                ? reorderTitle
                : t('pelago.cards.moveLater', 'Move later')
            }
            aria-label={t('pelago.cards.moveLater', 'Move later')}
          >
            <ArrowDown
              className={cn('size-3', (reorderBlocked || !reorder.canMoveLater) && 'opacity-35')}
            />
          </Button>
        </>
      ) : null}
      {readAloudText ? (
        <PelagoReadAloudButton text={readAloudText} disabled={actionBlocked} />
      ) : null}
      {!compact ? (
        <Button
          size="icon-xs"
          variant="ghost"
          disabled={actionBlocked}
          onClick={onCycleSpan}
          title={t('ztc.cards.cycleWidthTitle', 'Card width: {{span}} (click to cycle)', {
            span: String(span)
          })}
          aria-label={t('ztc.cards.cycleWidth', 'Cycle card width')}
        >
          <Columns2 className="size-3.5" />
        </Button>
      ) : null}
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={actionBlocked}
        onClick={onTogglePin}
        title={pinned ? t('ztc.cards.unpin', 'Unpin card') : t('ztc.cards.pin', 'Pin card')}
        aria-label={pinned ? t('ztc.cards.unpin', 'Unpin card') : t('ztc.cards.pin', 'Pin card')}
      >
        {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={actionBlocked}
        onClick={onRemove}
        title={t('ztc.cards.removeCard', 'Remove card')}
        aria-label={t('ztc.cards.removeCard', 'Remove card')}
      >
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  )
}
