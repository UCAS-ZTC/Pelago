// Single Hark-style live dashboard card item using shadcn Card primitives (zero restyle violations).
import { useState } from 'react'
import { GripVertical } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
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
import { PelagoVerificationBadge } from '../pelago-evidence/PelagoEvidenceDrawer'
import { ZtcCardBlocks } from './ZtcCardBlocks'
import { ZtcCardActionButtons } from './ZtcCardDrillDownView'
import { ZtcCardHeaderActions } from './ZtcCardHeaderActions'
import { DEFAULT_PELAGO_CARD_SORT_ORDER, pelagoCardKey } from './pelago-card-ordering'
import { readerCardTags } from './pelago-dashboard-card-filter'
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

function extractCardReadAloudText(card: ZtcCardRecord): string {
  const parts: string[] = [card.title]
  if (card.subtitle) {
    parts.push(card.subtitle)
  }
  for (const block of card.blocks) {
    if (block.type === 'markdown' && block.content) {
      parts.push(block.content)
    } else if (block.type === 'metrics' && Array.isArray(block.items)) {
      parts.push(block.items.map((item) => `${item.label}: ${item.value}`).join(', '))
    }
  }
  return parts.join('\n').trim()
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
        'h-full rounded-xl transition-shadow',
        reorder?.isDropTarget && 'ring-2 ring-ring'
      )}
    >
      <Card size="sm" className="relative flex h-full flex-col overflow-hidden">
        {card.pinned ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-primary/70" aria-hidden />
        ) : null}
        <CardHeader>
          <div className="flex min-w-0 items-start justify-between gap-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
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
              <CardTitle className="min-w-0 max-w-full">
                <span className="block break-words leading-snug">{card.title}</span>
              </CardTitle>
              {card.tags.includes('playbook-sample') ? (
                <Badge variant="secondary">
                  {t('pelago.home.sampleCardBadge', 'Sample card')}
                </Badge>
              ) : null}
              {card.evidence ? (
                <PelagoVerificationBadge
                  verdict={card.evidence.verdict ?? 'unverified'}
                  label={
                    card.evidence.label ??
                    (card.evidence.verdict === 'verified'
                      ? t('pelago.evidence.cardProvenance', 'Source verified')
                      : t('pelago.evidence.cardEvidenceLinked', 'Evidence'))
                  }
                  onClick={() =>
                    onSelectDrillDown({
                      title: card.title,
                      subtitle: card.subtitle ?? undefined,
                      evidence: card.evidence ?? undefined
                    })
                  }
                />
              ) : null}
            </div>
            <ZtcCardHeaderActions
              pinned={card.pinned}
              span={card.span}
              compact={compact}
              confirmRemove={confirmRemove}
              actionBlocked={actionBlocked}
              showReorderControls={showReorderControls}
              reorder={reorder}
              reorderBlocked={reorderBlocked}
              reorderTitle={reorderTitle}
              readAloudText={extractCardReadAloudText(card)}
              onCycleSpan={() => void cycleSpan()}
              onTogglePin={() => void togglePin()}
              onRemove={() => void remove()}
              onCancelRemove={() => setConfirmRemove(false)}
            />
          </div>
          {card.subtitle ? (
            <CardDescription className="min-w-0">
              <span className="block break-words">{card.subtitle}</span>
            </CardDescription>
          ) : null}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 pt-0.5">
            <Badge variant="referenceLabel" className="max-w-full">
              <span className="truncate">
                {card.ownerBotId === ZTC_CARD_SHARED_OWNER_ID
                  ? t('ztc.cards.shared', 'Shared')
                  : ownerLabel}
              </span>
            </Badge>
            {readerCardTags(card.tags).map((tag) => (
              <Badge key={tag} variant="referenceLabel" className="max-w-full">
                <span className="truncate">#{tag}</span>
              </Badge>
            ))}
            <span className="ml-auto text-3xs text-muted-foreground tabular-nums">
              {formatRelativeCardTime(card.updatedAt, t)}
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
                <ZtcCardActionButtons
                  card={card}
                  actions={card.actions}
                  target={target}
                  onActionCompleted={onChanged}
                />
              </div>
            ) : null}
            {footerSlot}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
