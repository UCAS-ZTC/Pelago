// Cards & Pulse tab content rendered inside the Pelago Command Center.
import { Compass, LayoutDashboard, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  type ZtcCardRecord
} from '../../../../shared/ztc-cards/ztc-card-types'
import type { ZtcEventEnvelope, ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { PelagoSystemPulseCard } from './PelagoSystemPulseCard'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import { ZtcCardItem } from './ZtcCardItem'
import { ZtcLiveOverviewGrid } from './ZtcLiveSummaryBlocks'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

function cardGridSpanClass(span: ZtcCardRecord['span']): string {
  return span === 'full' ? 'col-span-full' : span === 2 ? 'md:col-span-2' : ''
}

export function PelagoCardsSection({
  hostId,
  target,
  botCount,
  botNameById,
  ownerFilter,
  showOverview,
  cards,
  filteredCards,
  error,
  seedingDemo,
  rules,
  events,
  onNavigateSection,
  onRefreshCards,
  onRefreshEvents,
  onSeedDemo,
  onSelectDrillDown
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  botCount: number
  botNameById: ReadonlyMap<string, string>
  ownerFilter: string
  showOverview: boolean
  cards: readonly ZtcCardRecord[]
  filteredCards: readonly ZtcCardRecord[]
  error: string | null
  seedingDemo: boolean
  rules: readonly ZtcEventRule[]
  events: readonly ZtcEventEnvelope[]
  onNavigateSection: (section: ZtcDashboardSection) => void
  onRefreshCards: () => Promise<void>
  onRefreshEvents: () => Promise<void>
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

      <PelagoSystemPulseCard
        target={target}
        botCount={botCount}
        rules={rules}
        events={events}
        onNavigateSection={onNavigateSection}
        onEventsChanged={onRefreshEvents}
        onSelectDrillDown={(drillDown) =>
          onSelectDrillDown({
            card: {
              cardId: 'pelago-system-pulse',
              ownerBotId: ZTC_CARD_SHARED_OWNER_ID,
              title: t('ztc.commandCenter.pulse.title', 'Live Host Pulse')
            },
            drillDown
          })
        }
      />

      {showOverview ? (
        <ZtcLiveOverviewGrid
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

      {filteredCards.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border py-10 text-center">
          <LayoutDashboard className="size-8 text-muted-foreground/60" />
          <div className="flex flex-col gap-1">
            <div className="text-sm font-medium text-foreground">
              {cards.length === 0
                ? t('ztc.commandCenter.emptyTitle', 'No live bot cards yet')
                : t('ztc.commandCenter.emptyFilteredTitle', 'No cards match your filter')}
            </div>
            <div className="max-w-md text-xs text-muted-foreground">
              {t(
                'ztc.commandCenter.emptyDesc',
                'Load the interactive demo below or ask any bot to publish a live chart, metric, or table card.'
              )}
            </div>
          </div>
          {cards.length === 0 ? (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button size="sm" disabled={seedingDemo} onClick={onSeedDemo}>
                <Sparkles className="size-3.5" />
                <span>
                  {t('ztc.commandCenter.loadInteractiveDemo', 'Load Interactive Demo Card')}
                </span>
              </Button>
              <Button size="sm" variant="outline" onClick={() => onNavigateSection('guide')}>
                <Compass className="size-3.5" />
                <span>{t('ztc.commandCenter.goToGuide', 'Explore 6 Playbooks')}</span>
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filteredCards.map((card) => (
            <div key={`${card.ownerBotId}:${card.cardId}`} className={cardGridSpanClass(card.span)}>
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
    </>
  )
}
