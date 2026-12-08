// Single Hark-style live dashboard card item using shadcn Card primitives (zero restyle violations).
import { useState } from 'react'
import { ArrowDown, ArrowUp, Columns2, GripVertical, Pin, PinOff, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  type ZtcCardRecord,
  type ZtcCardSpan,
  type ZtcDrillDown
} from '../../../../shared/ztc-cards/ztc-card-types'
import { ZtcCardBlocks } from './ZtcCardBlocks'
import { ZtcCardActionButtons } from './ZtcCardDrillDownView'
import { DEFAULT_PELAGO_CARD_SORT_ORDER, pelagoCardKey } from './pelago-card-ordering'
import { PELAGO_CARD_DRAG_MIME } from './use-pelago-card-reorder'
import {
  cardStatusDotClass,
  formatRelativeCardTime,
  removeZtcCard,
  updateZtcCardMeta,
  type ZtcCardsRuntimeTarget
} from './ztc-cards-client'

const SPAN_CYCLE: readonly ZtcCardSpan[] = [1, 2, 'full']

function nextSpan(current: ZtcCardSpan): ZtcCardSpan {
  const idx = SPAN_CYCLE.indexOf(current)
  return SPAN_CYCLE[(idx + 1) % SPAN_CYCLE.length]!
}

export type ZtcCardReorderControl = {
  canMoveEarlier: boolean
  canMoveLater: boolean
  busy: boolean
  disabled: boolean
  disabledReason?: string
  isDropTarget: boolean
  onMoveEarlier: () => void
  onMoveLater: () => void
  onDragStart: () => void
  onDragOver: (event: React.DragEvent<HTMLDivElement>) => void
  onDragLeave: (event: React.DragEvent<HTMLDivElement>) => void
  onDrop: (event: React.DragEvent<HTMLDivElement>) => void
  onDragEnd: () => void
}

export function ZtcCardItem({
  card,
  ownerLabel,
  compact = false,
  offline = false,
  target,
  reorder,
  footerSlot,
  onSelectDrillDown,
  onChanged
}: {
  card: ZtcCardRecord
  ownerLabel: string
  compact?: boolean
  offline?: boolean
  target?: ZtcCardsRuntimeTarget
  reorder?: ZtcCardReorderControl
  footerSlot?: React.ReactNode
  onSelectDrillDown: (drillDown: ZtcDrillDown) => void
  onChanged?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)

  const togglePin = async () => {
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          // Reset sortOrder to DEFAULT when moving between pinned/regular zones so old slots never collide.
          await updateZtcCardMeta(
            {
              cardId: card.cardId,
              ownerBotId: card.ownerBotId,
              pinned: !card.pinned,
              sortOrder: DEFAULT_PELAGO_CARD_SORT_ORDER
            },
            target
          )
          onChanged?.()
        } catch (error) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.cards.pinFailed', 'Failed to update card pin state.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const cycleSpan = async () => {
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          await updateZtcCardMeta(
            {
              cardId: card.cardId,
              ownerBotId: card.ownerBotId,
              span: nextSpan(card.span)
            },
            target
          )
          onChanged?.()
        } catch (error) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.cards.resizeFailed', 'Failed to resize card.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const remove = async () => {
    if (!confirmRemove) {
      setConfirmRemove(true)
      return
    }
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          await removeZtcCard({ cardId: card.cardId, ownerBotId: card.ownerBotId }, target)
          setConfirmRemove(false)
          onChanged?.()
        } catch (error) {
          toast.error(
            error instanceof Error
              ? error.message
              : t('ztc.cards.removeFailed', 'Failed to remove card.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const reorderBlocked = Boolean(reorder && (reorder.disabled || reorder.busy || busy || offline))
  const actionBlocked = busy || offline || Boolean(reorder?.busy)

  const handleReorderKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!reorder || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return
    }
    const isEarlier = event.key === 'ArrowUp' || event.key === 'ArrowLeft'
    const isLater = event.key === 'ArrowDown' || event.key === 'ArrowRight'
    if (!isEarlier && !isLater) {
      return
    }
    // Always consume Alt+Arrow* on the focused handle so boundary hits don't trigger global navigation.
    event.preventDefault()
    event.stopPropagation()
    if (reorderBlocked) {
      return
    }
    if (isEarlier && reorder.canMoveEarlier) {
      reorder.onMoveEarlier()
    } else if (isLater && reorder.canMoveLater) {
      reorder.onMoveLater()
    }
  }

  const showReorderControls = Boolean(reorder) && !compact
  const dragEnabled = Boolean(reorder && !reorderBlocked && !confirmRemove)
  const reorderTitle = reorder?.busy
    ? t('pelago.cards.savingOrder', 'Saving card order…')
    : reorder?.disabled
      ? (reorder.disabledReason ??
        t('pelago.cards.reorderDisabled', 'Reordering is disabled while filtering'))
      : t('pelago.cards.dragHandleTitle', 'Drag to reorder (Alt+Arrows)')

  return (
    <div
      data-pelago-card-id={`${card.ownerBotId}/${card.cardId}`}
      data-pelago-card-pinned={card.pinned ? '' : undefined}
      onDragOver={reorder ? reorder.onDragOver : undefined}
      onDragLeave={reorder ? reorder.onDragLeave : undefined}
      onDrop={reorder ? reorder.onDrop : undefined}
      className={cn(
        'rounded-xl transition-shadow',
        card.pinned && 'border-t-2 border-t-border',
        reorder?.isDropTarget && 'ring-2 ring-ring'
      )}
    >
      <Card size="sm">
        <CardHeader>
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              {showReorderControls && reorder ? (
                <button
                  type="button"
                  draggable={dragEnabled}
                  aria-disabled={reorderBlocked || undefined}
                  aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
                  onDragStart={(event) => {
                    if (!dragEnabled) {
                      event.preventDefault()
                      return
                    }
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData(PELAGO_CARD_DRAG_MIME, pelagoCardKey(card))
                    reorder.onDragStart()
                  }}
                  onDragEnd={reorder.onDragEnd}
                  onKeyDown={handleReorderKeyDown}
                  aria-label={t(
                    'pelago.cards.dragHandleAria',
                    'Reorder card (drag or press Alt+Arrow keys)'
                  )}
                  title={reorderTitle}
                  className={cn(
                    '-ml-1 inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground/70 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    dragEnabled
                      ? 'cursor-grab hover:bg-accent hover:text-foreground active:cursor-grabbing'
                      : 'cursor-not-allowed opacity-40'
                  )}
                >
                  <GripVertical className="size-3.5" aria-hidden />
                </button>
              ) : null}
              <span
                className={cn('size-2 shrink-0 rounded-full', cardStatusDotClass(card.status))}
                aria-hidden
              />
              <CardTitle>{card.title}</CardTitle>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              {confirmRemove ? (
                <>
                  <Button
                    size="xs"
                    variant="destructive"
                    disabled={actionBlocked}
                    onClick={() => void remove()}
                  >
                    {t('ztc.cards.remove', 'Remove')}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={actionBlocked}
                    onClick={() => setConfirmRemove(false)}
                  >
                    {t('ztc.cards.cancel', 'Cancel')}
                  </Button>
                </>
              ) : (
                <>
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
                          className={cn(
                            'size-3',
                            (reorderBlocked || !reorder.canMoveEarlier) && 'opacity-35'
                          )}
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
                          className={cn(
                            'size-3',
                            (reorderBlocked || !reorder.canMoveLater) && 'opacity-35'
                          )}
                        />
                      </Button>
                    </>
                  ) : null}
                  {!compact ? (
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      disabled={actionBlocked}
                      onClick={() => void cycleSpan()}
                      title={t(
                        'ztc.cards.cycleWidthTitle',
                        'Card width: {{span}} (click to cycle)',
                        {
                          span: String(card.span)
                        }
                      )}
                      aria-label={t('ztc.cards.cycleWidth', 'Cycle card width')}
                    >
                      <Columns2 className="size-3.5" />
                    </Button>
                  ) : null}
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={actionBlocked}
                    onClick={() => void togglePin()}
                    title={
                      card.pinned
                        ? t('ztc.cards.unpin', 'Unpin card')
                        : t('ztc.cards.pin', 'Pin card')
                    }
                    aria-label={
                      card.pinned
                        ? t('ztc.cards.unpin', 'Unpin card')
                        : t('ztc.cards.pin', 'Pin card')
                    }
                  >
                    {card.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={actionBlocked}
                    onClick={() => void remove()}
                    title={t('ztc.cards.removeCard', 'Remove card')}
                    aria-label={t('ztc.cards.removeCard', 'Remove card')}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </>
              )}
            </div>
          </div>
          {card.subtitle ? <CardDescription>{card.subtitle}</CardDescription> : null}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Badge variant="referenceLabel">
              {card.ownerBotId === ZTC_CARD_SHARED_OWNER_ID
                ? t('ztc.cards.shared', 'Shared')
                : ownerLabel}
            </Badge>
            {card.tags.map((tag) => (
              <Badge key={tag} variant="referenceLabel">
                #{tag}
              </Badge>
            ))}
            <span className="ml-auto text-3xs text-muted-foreground tabular-nums">
              v{card.version} · {formatRelativeCardTime(card.updatedAt, t)}
            </span>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-3">
            <ZtcCardBlocks
              blocks={card.blocks}
              compact={compact}
              target={target}
              onSelectDrillDown={onSelectDrillDown}
            />
            {card.actions.length > 0 ? (
              <div className="border-t border-border/60 pt-2.5">
                <ZtcCardActionButtons card={card} actions={card.actions} target={target} />
              </div>
            ) : null}
            {footerSlot}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
