// Prime-fold Live Cards & Starter Actions section for Pelago Home.
import { Compass, Crown, LayoutDashboard, Sparkles, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  type ZtcCardRecord
} from '../../../../shared/ztc-cards/ztc-card-types'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import { ZtcCardItem } from './ZtcCardItem'
import { ZtcLiveOverviewGrid } from './ZtcLiveSummaryBlocks'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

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
  for (let i = 0; i < cards.length - 1; i++) {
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
  botNameById,
  ownerFilter,
  showOverview,
  cards,
  filteredCards,
  error,
  seedingDemo,
  companionSlotActive = false,
  onNavigateSection,
  onRefreshCards,
  onSeedDemo,
  onSelectDrillDown
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  botNameById: ReadonlyMap<string, string>
  ownerFilter: string
  showOverview: boolean
  cards: readonly ZtcCardRecord[]
  filteredCards: readonly ZtcCardRecord[]
  error: string | null
  seedingDemo: boolean
  companionSlotActive?: boolean
  onNavigateSection: (section: ZtcDashboardSection) => void
  onRefreshCards: () => Promise<void>
  onSeedDemo: () => void
  onSelectDrillDown: (active: ActiveDrillDown) => void
}): React.JSX.Element {
  const t = useTranslate()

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

      {filteredCards.length === 0 ? (
        cards.length === 0 ? (
          <div className="grid grid-cols-1 gap-3.5 @[52rem]/rail-page:grid-cols-3">
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-5 shadow-xs">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Sparkles className="size-4 text-primary" />
                  <span>{t('ztc.home.starter.demoTitle', 'Try an Interactive Live Card')}</span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t(
                    'ztc.home.starter.demoDesc',
                    'Load a sample SVG chart & KPI card to experience click-to-drill-down reports right here.'
                  )}
                </p>
              </div>
              <Button size="sm" disabled={seedingDemo} onClick={onSeedDemo} className="w-fit">
                <Sparkles className="size-3.5" />
                <span>
                  {t('ztc.commandCenter.loadInteractiveDemo', 'Load Interactive Demo Card')}
                </span>
              </Button>
            </div>

            <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-5 shadow-xs">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Crown className="size-4 text-ztc-chart-3" />
                  <span>{t('ztc.home.starter.orgTitle', 'Set Up Chief & Bot Hierarchy')}</span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t(
                    'ztc.home.starter.orgDesc',
                    'Assign a Chief of Staff, pick governance boundary Mode A/B/C, and enable zero-token supervision.'
                  )}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onNavigateSection('org')}
                className="w-fit"
              >
                <Crown className="size-3.5" />
                <span>{t('ztc.home.starter.orgBtn', 'Open Team & Org')}</span>
              </Button>
            </div>

            <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-5 shadow-xs">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Compass className="size-4 text-ztc-chart-2" />
                  <span>
                    {t('ztc.home.starter.playbooksTitle', '1-Click Automation Playbooks')}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t(
                    'ztc.home.starter.playbooksDesc',
                    'Install ready-made return-value routing, failure escalation, and shared memory workflows.'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" variant="outline" onClick={() => onNavigateSection('guide')}>
                  <Compass className="size-3.5" />
                  <span>{t('ztc.commandCenter.goToGuide', 'Explore 7 Playbooks')}</span>
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onNavigateSection('events')}>
                  <Zap className="size-3.5" />
                  <span>{t('ztc.home.starter.eventsBtn', 'Events')}</span>
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border py-10 text-center">
            <LayoutDashboard className="size-7 text-muted-foreground/60" />
            <div className="text-sm font-medium text-foreground">
              {t('ztc.commandCenter.emptyFilteredTitle', 'No cards match your filter')}
            </div>
          </div>
        )
      ) : (
        <div className={resolveAdaptiveCardsGridClass(filteredCards, companionSlotActive)}>
          {filteredCards.map((card, index) => (
            <div
              key={`${card.ownerBotId}:${card.cardId}`}
              className={cardGridSpanClass(card, index, filteredCards)}
            >
              <ZtcCardItem
                card={card}
                ownerLabel={botNameById.get(card.ownerBotId) ?? card.ownerBotId}
                target={target}
                onSelectDrillDown={(drillDown) => onSelectDrillDown({ card, drillDown })}
                onChanged={() => void onRefreshCards()}
              />
            </div>
          ))}
        </div>
      )}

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
