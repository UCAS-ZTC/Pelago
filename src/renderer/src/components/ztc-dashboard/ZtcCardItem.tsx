// Single Hark-style live dashboard card item using shadcn Card primitives (zero restyle violations).
import { useState } from 'react'
import { Columns2, Pin, PinOff, Trash2 } from 'lucide-react'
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

export function ZtcCardItem({
  card,
  ownerLabel,
  compact = false,
  target,
  onSelectDrillDown,
  onChanged
}: {
  card: ZtcCardRecord
  ownerLabel: string
  compact?: boolean
  target?: ZtcCardsRuntimeTarget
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
          await updateZtcCardMeta(
            {
              cardId: card.cardId,
              ownerBotId: card.ownerBotId,
              pinned: !card.pinned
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

  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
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
                  disabled={busy}
                  onClick={() => void remove()}
                >
                  {t('ztc.cards.remove', 'Remove')}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setConfirmRemove(false)}
                >
                  {t('ztc.cards.cancel', 'Cancel')}
                </Button>
              </>
            ) : (
              <>
                {!compact ? (
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void cycleSpan()}
                    title={t('ztc.cards.cycleWidthTitle', 'Card width: {{span}} (click to cycle)', {
                      span: String(card.span)
                    })}
                    aria-label={t('ztc.cards.cycleWidth', 'Cycle card width')}
                  >
                    <Columns2 className="size-3.5" />
                  </Button>
                ) : null}
                <Button
                  size="icon-xs"
                  variant="ghost"
                  disabled={busy}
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
                  disabled={busy}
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
        </div>
      </CardContent>
    </Card>
  )
}
