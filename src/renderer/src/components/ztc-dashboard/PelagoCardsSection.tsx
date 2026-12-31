// Live Cards grid with pinned/regular zones, zone-local custom ordering, digest footer, and legacy demo cleanup.
import { useState } from 'react'
import { LayoutDashboard, Loader2, Pin, RotateCcw, Trash2 } from 'lucide-react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  isPelagoDigestCardId,
  type PelagoDigestPeriod
} from '../../../../shared/ztc-bots/pelago-operating-digest'
import type { PelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import type { PelagoOperatingDigestMode } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  type ZtcCardRecord
} from '../../../../shared/ztc-cards/ztc-card-types'
import { PelagoDigestCardFooter } from './PelagoDigestControls'
import {
  DashboardSectionBoundary,
  PelagoCardErrorFallback
} from './PelagoDashboardErrorFallbacks'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import { ZtcCardItem } from './ZtcCardItem'
import { pelagoCardKey } from './pelago-card-ordering'
import { cardGridSpanClass, resolveAdaptiveCardsGridClass } from './pelago-cards-grid-layout'
import { PELAGO_CARD_DRAG_MIME, usePelagoCardReorder } from './use-pelago-card-reorder'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

const LazyZtcLiveOverviewGrid = lazyWithRetry(
  () =>
    import('./ZtcLiveSummaryBlocks').then((module) => ({
      default: module.ZtcLiveOverviewGrid
    })),
  { reloadKey: 'pelago-cards-live-overview' }
)

/** Every task given leaves a card; all of them at once made a page of many screens. */
const CARDS_AT_ONCE = 6

export const LEGACY_DEMO_CARD_ID = 'ztc-demo-command-metrics'
export const PLAYBOOK_SAMPLE_CARD_TAG = 'playbook-sample'

export function PelagoCardsSection({
  hostId,
  target,
  offline = false,
  hasChief = false,
  chiefPaused = false,
  chiefName = null,
  rawTerminology,
  digestBusy = false,
  digestUnavailable = false,
  filtersActive = false,
  botNameById,
  ownerFilter,
  showOverview,
  cards,
  filteredCards,
  error,
  removingDemo,
  companionSlotActive = false,
  onRefreshCards,
  onRemoveDemoCards,
  onResetFilters,
  onRegenerateDigest,
  onAskChiefDigest,
  onScheduleDigestRoutine,
  onSelectDrillDown
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline?: boolean
  hasChief?: boolean
  chiefPaused?: boolean
  chiefName?: string | null
  rawTerminology?: PelagoOrgTerminology | null
  digestBusy?: boolean
  digestUnavailable?: boolean
  filtersActive?: boolean
  botNameById: ReadonlyMap<string, string>
  ownerFilter: string
  showOverview: boolean
  cards: readonly ZtcCardRecord[]
  filteredCards: readonly ZtcCardRecord[]
  error: string | null
  removingDemo: boolean
  companionSlotActive?: boolean
  onRefreshCards: () => Promise<void>
  onRemoveDemoCards: () => void
  onResetFilters?: () => void
  onRegenerateDigest?: (
    period: PelagoDigestPeriod,
    pinned: boolean,
    explicitPin?: boolean,
    modeOverride?: PelagoOperatingDigestMode
  ) => void
  onAskChiefDigest?: (period: PelagoDigestPeriod) => void
  onScheduleDigestRoutine?: (period: PelagoDigestPeriod) => void
  onSelectDrillDown: (active: ActiveDrillDown) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [shownCards, setShownCards] = useState(CARDS_AT_ONCE)
  const {
    orderedFilteredCards,
    pinnedCards,
    regularCards,
    hasCustomOrder,
    reordering,
    dragState,
    dropTarget,
    setDragState,
    setDropTarget,
    handleZoneMove,
    handleZoneDropByKey,
    handleResetOrder
  } = usePelagoCardReorder({
    hostId,
    target,
    offline,
    filtersActive,
    cards,
    filteredCards,
    onRefreshCards
  })
  const hasLegacyDemoCard = cards.some(
    (card) =>
      card.cardId === LEGACY_DEMO_CARD_ID && !card.tags.includes(PLAYBOOK_SAMPLE_CARD_TAG)
  )

  const disabledReason = offline
    ? t('pelago.cards.reorderOffline', 'Host is offline')
    : filtersActive
      ? t('pelago.cards.reorderFiltered', 'Clear search or filters to reorder cards')
      : undefined

  const canAcceptZoneDrop = (
    event: React.DragEvent,
    zone: 'pinned' | 'regular',
    cardKey: string
  ): boolean =>
    Array.from(event.dataTransfer.types).includes(PELAGO_CARD_DRAG_MIME) &&
    dragState?.zone === zone &&
    dragState.key !== cardKey &&
    !filtersActive &&
    !reordering &&
    !offline

  const renderZoneGrid = (zone: 'pinned' | 'regular', zoneCards: readonly ZtcCardRecord[]) => {
    const showReorder = zoneCards.length > 1
    return (
      <div
        data-pelago-cards-zone={zone}
        className={resolveAdaptiveCardsGridClass(zoneCards, companionSlotActive)}
      >
        {(zone === 'regular' ? zoneCards.slice(0, shownCards) : zoneCards).map((card, index) => {
          const cardKey = pelagoCardKey(card)
          const digestPeriod =
            card.ownerBotId === ZTC_CARD_SHARED_OWNER_ID ? isPelagoDigestCardId(card.cardId) : null
          const cardDigestMode: PelagoOperatingDigestMode | undefined = digestPeriod
            ? card.tags.includes('ai-briefing')
              ? 'ai'
              : 'zero_token'
            : undefined
          const footerSlot =
            digestPeriod && onRegenerateDigest && onAskChiefDigest && onScheduleDigestRoutine ? (
              <PelagoDigestCardFooter
                period={digestPeriod} busy={digestBusy} hasChief={hasChief}
                chiefPaused={chiefPaused} chiefName={chiefName} hostId={hostId}
                rawTerminology={rawTerminology} offline={offline || digestUnavailable}
                cardMode={cardDigestMode}
                onRegenerate={() =>
                  onRegenerateDigest(digestPeriod, card.pinned, false, cardDigestMode)
                }
                onRegenerateWithMode={(mode) =>
                  onRegenerateDigest(digestPeriod, card.pinned, false, mode)
                }
                onAskChief={() => onAskChiefDigest(digestPeriod)}
                onScheduleRoutine={() => onScheduleDigestRoutine(digestPeriod)}
              />
            ) : undefined
          const reorderProps = showReorder
            ? {
                canMoveEarlier: index > 0,
                canMoveLater: index < zoneCards.length - 1,
                busy: reordering,
                disabled: filtersActive || offline,
                disabledReason,
                isDropTarget:
                  dropTarget?.zone === zone && dropTarget.key === cardKey &&
                  dragState?.zone === zone && dragState.key !== cardKey,
                onMoveEarlier: () => handleZoneMove(zoneCards, index, index - 1),
                onMoveLater: () => handleZoneMove(zoneCards, index, index + 1),
                onDragStart: () => { setDragState({ zone, key: cardKey }); setDropTarget(null) },
                onDragOver: (event: React.DragEvent) => {
                  if (!canAcceptZoneDrop(event, zone, cardKey)) { return }
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  if (dropTarget?.zone !== zone || dropTarget.key !== cardKey) {
                    setDropTarget({ zone, key: cardKey })
                  }
                },
                onDragLeave: (event: React.DragEvent) => {
                  const next = event.relatedTarget
                  if (next instanceof Node && event.currentTarget.contains(next)) { return }
                  if (dropTarget?.zone === zone && dropTarget.key === cardKey) { setDropTarget(null) }
                },
                onDrop: (event: React.DragEvent) => {
                  if (canAcceptZoneDrop(event, zone, cardKey) && dragState) {
                    event.preventDefault()
                    handleZoneDropByKey(zoneCards, dragState.key, cardKey)
                  }
                  setDragState(null)
                  setDropTarget(null)
                },
                onDragEnd: () => { setDragState(null); setDropTarget(null) }
              }
            : undefined

          return (
            <div key={cardKey} className={cn('min-w-0 h-full', cardGridSpanClass(card, index, zoneCards))}>
              <RecoverableRenderErrorBoundary
                boundaryId={`pelago.card.${card.ownerBotId}.${card.cardId}`}
                surface="page"
                compact
                resetKey={`${card.ownerBotId}:${card.cardId}:${card.version}`}
                fallback={({ reset }) => (
                  <PelagoCardErrorFallback
                    card={card} offline={offline} target={target}
                    onRetry={reset} onRemoved={() => void onRefreshCards()}
                  />
                )}
              >
                <ZtcCardItem
                  card={card}
                  ownerLabel={botNameById.get(card.ownerBotId) ?? card.ownerBotId}
                  offline={offline}
                  target={target}
                  footerSlot={footerSlot}
                  reorder={reorderProps}
                  onSelectDrillDown={(drillDown) => onSelectDrillDown({ card, drillDown })}
                  onChanged={() => void onRefreshCards()}
                />
              </RecoverableRenderErrorBoundary>
            </div>
          )
        })}
      </div>
    )
  }

  if (!error && cards.length === 0 && !showOverview) {
    return null
  }

  const resetOrderButton =
    hasCustomOrder && !filtersActive ? (
      <Button
        type="button"
        size="xs"
        variant="ghost"
        disabled={reordering || offline}
        onClick={handleResetOrder}
      >
        {reordering ? (
          <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
        ) : (
          <RotateCcw className="size-3" aria-hidden />
        )}
        <span>{t('pelago.cards.resetOrder', 'Reset order')}</span>
      </Button>
    ) : null

  return (
    <>
      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <span>{error}</span>
          <Button size="xs" variant="outline" onClick={() => void onRefreshCards()}>
            {t('ztc.commandCenter.retry', 'Retry')}
          </Button>
        </div>
      ) : null}

      {hasLegacyDemoCard ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <span>
            {t(
              'pelago.home.legacyDemoNotice',
              'Showing a sample demo card (sample metrics, not live usage).'
            )}
          </span>
          <Button size="xs" variant="outline" disabled={removingDemo} onClick={onRemoveDemoCards}>
            <Trash2 className="size-3" aria-hidden />
            <span>{t('pelago.home.removeLegacyDemo', 'Remove sample card')}</span>
          </Button>
        </div>
      ) : null}

      {cards.length > 0 && orderedFilteredCards.length === 0 ? (
        <div className="pelago-empty-stage flex flex-col items-center justify-center gap-3 rounded-xl border border-border/75 px-6 py-12 text-center">
          <div className="flex size-11 items-center justify-center rounded-xl border border-border/75 bg-card text-muted-foreground shadow-xs">
            <LayoutDashboard className="size-5" aria-hidden />
          </div>
          <div className="space-y-1">
            <div className="text-sm font-semibold text-foreground">
              {t('ztc.commandCenter.emptyFilteredTitle', 'No cards match your filter')}
            </div>
            <p className="mx-auto max-w-[40ch] text-xs text-muted-foreground">
              {t(
                'pelago.cards.emptyFilteredDesc',
                'Clear active search, employee, or tag filters to view all briefing cards.'
              )}
            </p>
          </div>
          {onResetFilters ? (
            <Button type="button" size="sm" variant="outline" className="mt-0.5" onClick={onResetFilters}>
              <RotateCcw className="size-3.5" aria-hidden />
              <span>{t('pelago.cards.clearFilters', 'Clear filters')}</span>
            </Button>
          ) : null}
        </div>
      ) : orderedFilteredCards.length > 0 ? (
        <div className="flex flex-col gap-3.5">
          {pinnedCards.length > 0 ? (
            <section
              data-pelago-pinned-section=""
              aria-label={t('pelago.cards.pinnedSectionAria', 'Pinned cards')}
              className="flex flex-col gap-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <Pin className="size-3" aria-hidden />
                  <span>
                    {t('pelago.cards.pinnedHeading', 'Pinned ({{count}})', {
                      count: pinnedCards.length
                    })}
                  </span>
                </span>
                {resetOrderButton}
              </div>
              {renderZoneGrid('pinned', pinnedCards)}
            </section>
          ) : null}

          {regularCards.length > 0 ? (
            <section
              aria-label={t('pelago.cards.regularSectionAria', 'Briefing cards')}
              className="flex flex-col gap-2"
            >
              {pinnedCards.length > 0 || resetOrderButton ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {t('pelago.cards.regularHeading', 'Cards ({{count}})', {
                      count: regularCards.length
                    })}
                  </span>
                  {pinnedCards.length === 0 ? resetOrderButton : null}
                </div>
              ) : null}
              {renderZoneGrid('regular', regularCards)}
              {regularCards.length > shownCards ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="self-center"
                  data-pelago-cards-show-more=""
                  onClick={() => setShownCards(shownCards + CARDS_AT_ONCE)}
                >
                  {t('pelago.cards.showMore', 'Show more ({{count}} left)', {
                    count: regularCards.length - shownCards
                  })}
                </Button>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}

      {showOverview ? (
        <DashboardSectionBoundary
          boundaryId="pelago.cards.live-overview"
          resetKey={`${hostId}:${ownerFilter}`}
          compact
        >
          <LazyZtcLiveOverviewGrid
            key={hostId}
            hostId={hostId}
            target={target}
            botId={
              ownerFilter !== 'all' && ownerFilter !== ZTC_CARD_SHARED_OWNER_ID
                ? ownerFilter
                : undefined
            }
            onSelectTaskDrillDown={(drillDown) =>
              onSelectDrillDown({
                card: {
                  cardId: 'live-tasks',
                  ownerBotId: ZTC_CARD_SHARED_OWNER_ID,
                  title: t('ztc.commandCenter.liveTasksTitle', 'Live Bot Tasks')
                },
                drillDown
              })
            }
          />
        </DashboardSectionBoundary>
      ) : null}
    </>
  )
}
