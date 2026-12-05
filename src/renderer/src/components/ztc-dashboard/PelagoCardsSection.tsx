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

function cardGridSpanClass(span: ZtcCardRecord['span']): string {
  return span === 'full' ? 'col-span-full' : span === 2 ? 'md:col-span-2' : ''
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
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-xs">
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

            <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-xs">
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

            <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-xs">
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
    </>
  )
}
