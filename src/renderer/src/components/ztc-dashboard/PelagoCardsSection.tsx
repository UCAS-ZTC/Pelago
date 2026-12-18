// Live Cards grid with pinned/regular zones, zone-local custom ordering, digest footer, and legacy demo cleanup.
import { LayoutDashboard, Pin, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  isPelagoDigestCardId,
  type PelagoDigestPeriod
} from '../../../../shared/ztc-bots/pelago-operating-digest'
import type { PelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  type ZtcCardRecord
} from '../../../../shared/ztc-cards/ztc-card-types'
import { PelagoDigestCardFooter } from './PelagoDigestControls'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import { ZtcCardItem } from './ZtcCardItem'
import { ZtcLiveOverviewGrid } from './ZtcLiveSummaryBlocks'
import { pelagoCardKey } from './pelago-card-ordering'
import { PELAGO_CARD_DRAG_MIME, usePelagoCardReorder } from './use-pelago-card-reorder'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export const LEGACY_DEMO_CARD_ID = 'ztc-demo-command-metrics'
export const PLAYBOOK_SAMPLE_CARD_TAG = 'playbook-sample'

function resolveAdaptiveCardsGridClass(
  cards: readonly ZtcCardRecord[],
  companionSlotActive: boolean
): string {
  if (cards.length <= 1) {
    return 'grid grid-cols-1 gap-3.5'
  }
  if (cards.length === 2) {
    const stackTwo =
      cards.some((c) => c.span === 'full') ||
      (companionSlotActive && cards.some((c) => c.span === 2))
    return stackTwo
      ? 'grid grid-cols-1 gap-3.5'
      : 'grid grid-cols-1 gap-3.5 @[46rem]/rail-page:grid-cols-2'
  }
  return 'grid grid-flow-dense grid-cols-1 gap-3.5 @[46rem]/rail-page:grid-cols-2 @[78rem]/rail-page:grid-cols-3'
}

/** Simulates grid-flow-dense remainder before the final card so trailing orphans fill dead tracks. */
function trailingCardSpanForCols(cards: readonly ZtcCardRecord[], cols: 2 | 3): 1 | 2 | 3 {
  let filled = 0
  for (let i = 0; i < cards.length - 1; i += 1) {
    const span = cards[i]!.span
    const width = span === 'full' ? cols : Math.min(cols, span)
    filled = width === cols ? 0 : (filled + width) % cols
  }
  const rem = cols - filled
  return rem === 3 ? 3 : rem === 2 ? 2 : 1
}

function cardGridSpanClass(
  card: ZtcCardRecord,
  index: number,
  cards: readonly ZtcCardRecord[]
): string {
  if (cards.length <= 1 || card.span === 'full') {
    return 'col-span-full'
  }
  if (cards.length === 2) {
    return ''
  }
  if (index === cards.length - 1) {
    const s2 = trailingCardSpanForCols(cards, 2)
    const s3 = trailingCardSpanForCols(cards, 3)
    const c2 = s2 === 2 ? '@[46rem]/rail-page:col-span-2' : ''
    const c3 =
      s3 === 3
        ? '@[78rem]/rail-page:col-span-3'
        : s3 === 2
          ? '@[78rem]/rail-page:col-span-2'
          : s2 === 2
            ? '@[78rem]/rail-page:col-span-1'
            : ''
    return [c2, c3].filter(Boolean).join(' ')
  }
  return card.span === 2 ? '@[46rem]/rail-page:col-span-2' : ''
}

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
  onRegenerateDigest?: (period: PelagoDigestPeriod, pinned: boolean) => void
  onAskChiefDigest?: (period: PelagoDigestPeriod) => void
  onScheduleDigestRoutine?: (period: PelagoDigestPeriod) => void
  onSelectDrillDown: (active: ActiveDrillDown) => void
}): React.JSX.Element | null {
  const t = useTranslate()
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

  const renderZoneGrid = (zone: 'pinned' | 'regular', zoneCards: readonly ZtcCardRecord[]) => {
    const showReorder = zoneCards.length > 1
    return (
      <div
        data-pelago-cards-zone={zone}
        className={resolveAdaptiveCardsGridClass(zoneCards, companionSlotActive)}
      >
        {zoneCards.map((card, index) => {
          const cardKey = pelagoCardKey(card)
          const digestPeriod =
            card.ownerBotId === ZTC_CARD_SHARED_OWNER_ID ? isPelagoDigestCardId(card.cardId) : null
          const footerSlot =
            digestPeriod && onRegenerateDigest && onAskChiefDigest && onScheduleDigestRoutine ? (
              <PelagoDigestCardFooter
                period={digestPeriod}
                busy={digestBusy}
                hasChief={hasChief}
                chiefPaused={chiefPaused}
                chiefName={chiefName}
                hostId={hostId}
                rawTerminology={rawTerminology}
                offline={offline || digestUnavailable}
                onRegenerate={() => onRegenerateDigest(digestPeriod, card.pinned)}
                onAskChief={() => onAskChiefDigest(digestPeriod)}
                onScheduleRoutine={() => onScheduleDigestRoutine(digestPeriod)}
              />
            ) : undefined

          return (
            <div key={cardKey} className={cardGridSpanClass(card, index, zoneCards)}>
              <ZtcCardItem
                card={card}
                ownerLabel={botNameById.get(card.ownerBotId) ?? card.ownerBotId}
                offline={offline}
                target={target}
                footerSlot={footerSlot}
                reorder={
                  showReorder
                    ? {
                        canMoveEarlier: index > 0,
                        canMoveLater: index < zoneCards.length - 1,
                        busy: reordering,
                        disabled: filtersActive || offline,
                        disabledReason,
                        isDropTarget:
                          dropTarget?.zone === zone &&
                          dropTarget.key === cardKey &&
                          dragState?.zone === zone &&
                          dragState.key !== cardKey,
                        onMoveEarlier: () => handleZoneMove(zoneCards, index, index - 1),
                        onMoveLater: () => handleZoneMove(zoneCards, index, index + 1),
                        onDragStart: () => {
                          setDragState({ zone, key: cardKey })
                          setDropTarget(null)
                        },
                        onDragOver: (event) => {
                          const hasMime = Array.from(event.dataTransfer.types).includes(
                            PELAGO_CARD_DRAG_MIME
                          )
                          if (
                            !hasMime ||
                            dragState?.zone !== zone ||
                            dragState.key === cardKey ||
                            filtersActive ||
                            reordering ||
                            offline
                          ) {
                            return
                          }
                          event.preventDefault()
                          event.dataTransfer.dropEffect = 'move'
                          if (dropTarget?.zone !== zone || dropTarget.key !== cardKey) {
                            setDropTarget({ zone, key: cardKey })
                          }
                        },
                        onDragLeave: (event) => {
                          const next = event.relatedTarget
                          if (next instanceof Node && event.currentTarget.contains(next)) {
                            return
                          }
                          if (dropTarget?.zone === zone && dropTarget.key === cardKey) {
                            setDropTarget(null)
                          }
                        },
                        onDrop: (event) => {
                          const hasMime = Array.from(event.dataTransfer.types).includes(
                            PELAGO_CARD_DRAG_MIME
                          )
                          if (
                            hasMime &&
                            dragState?.zone === zone &&
                            dragState.key !== cardKey &&
                            !filtersActive &&
                            !reordering &&
                            !offline
                          ) {
                            event.preventDefault()
                            handleZoneDropByKey(zoneCards, dragState.key, cardKey)
                          }
                          setDragState(null)
                          setDropTarget(null)
                        },
                        onDragEnd: () => {
                          setDragState(null)
                          setDropTarget(null)
                        }
                      }
                    : undefined
                }
                onSelectDrillDown={(drillDown) => onSelectDrillDown({ card, drillDown })}
                onChanged={() => void onRefreshCards()}
              />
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
        <RotateCcw className="size-3" aria-hidden />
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
        <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border py-10 text-center">
          <LayoutDashboard className="size-7 text-muted-foreground/60" />
          <div className="text-sm font-medium text-foreground">
            {t('ztc.commandCenter.emptyFilteredTitle', 'No cards match your filter')}
          </div>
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
            </section>
          ) : null}
        </div>
      ) : null}

      {showOverview ? (
        <ZtcLiveOverviewGrid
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
      ) : null}
    </>
  )
}
