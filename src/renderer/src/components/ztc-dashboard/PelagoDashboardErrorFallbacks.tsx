// Shared Suspense skeleton, dashboard section error boundary, and per-card fallback UI for ZtcDashboardPage & PelagoCardsSection.
import { Suspense, useState } from 'react'
import { AlertTriangle, Loader2, RotateCw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import { pelagoCardKey } from './pelago-card-ordering'
import { removeZtcCard, type ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function DashboardSectionSkeleton({
  compact = false
}: {
  compact?: boolean
}): React.JSX.Element {
  return (
    <div
      data-pelago-dashboard-skeleton=""
      aria-busy="true"
      className={
        compact
          ? 'flex min-h-32 flex-1 items-center justify-center rounded-xl border border-border/60 bg-card/40 p-6 text-xs text-muted-foreground'
          : 'flex min-h-[40vh] flex-1 items-center justify-center rounded-xl border border-border/60 bg-card/40 p-8 text-xs text-muted-foreground'
      }
    >
      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
    </div>
  )
}

export function DashboardSectionBoundary({
  boundaryId,
  resetKey,
  compact = false,
  fallback,
  children
}: {
  boundaryId: string
  resetKey: string
  compact?: boolean
  fallback?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <RecoverableRenderErrorBoundary
      boundaryId={boundaryId}
      surface="page"
      compact={compact}
      resetKey={resetKey}
    >
      <Suspense fallback={fallback ?? <DashboardSectionSkeleton compact={compact} />}>
        {children}
      </Suspense>
    </RecoverableRenderErrorBoundary>
  )
}

export function PelagoCardErrorFallback({
  card,
  offline,
  target,
  onRetry,
  onRemoved
}: {
  card: ZtcCardRecord
  offline: boolean
  target: ZtcCardsRuntimeTarget
  onRetry: () => void
  onRemoved: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [removing, setRemoving] = useState(false)
  const cardKey = pelagoCardKey(card)

  const handleRemove = async (): Promise<void> => {
    if (removing || offline) {
      return
    }
    setRemoving(true)
    await runWithFinally(
      async () => {
        try {
          await removeZtcCard({ cardId: card.cardId, ownerBotId: card.ownerBotId }, target)
          onRemoved()
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.cards.removeFailed', 'Failed to remove card.')
          )
        }
      },
      () => setRemoving(false)
    )
  }

  return (
    <article
      data-pelago-card-error-fallback={cardKey}
      role="alert"
      className="flex h-full min-h-36 flex-col items-center justify-center gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-5 text-center"
    >
      <div className="flex size-8 items-center justify-center rounded-full border border-destructive/25 bg-destructive/10 text-destructive">
        <AlertTriangle className="size-4" aria-hidden />
      </div>
      <div className="space-y-1">
        <div className="text-xs font-semibold text-foreground">
          {t('pelago.cards.renderErrorTitle', 'Card render error')}
        </div>
        <p className="max-w-[34ch] truncate text-3xs text-muted-foreground">
          {card.title || card.cardId}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <Button type="button" size="xs" variant="outline" onClick={onRetry}>
          <RotateCw className="size-3" aria-hidden />
          <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={offline || removing}
          onClick={() => void handleRemove()}
        >
          {removing ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Trash2 className="size-3" aria-hidden />
          )}
          <span>{t('pelago.cards.removeCard', 'Remove card')}</span>
        </Button>
      </div>
    </article>
  )
}
