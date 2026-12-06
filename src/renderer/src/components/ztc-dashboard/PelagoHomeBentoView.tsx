// Adaptive 12-column @container Bento layout for Pelago Home: hero 8+4 row, companion Org Pulse + FinOps, full-bleed cards.
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import { PelagoDepartmentEfficiencyCard } from '../pelago-org/PelagoDepartmentEfficiencyCard'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { PelagoAskChiefBar } from './PelagoAskChiefBar'
import { PelagoCardsSection } from './PelagoCardsSection'
import { PelagoHomeBentoSideStack } from './PelagoHomeBentoSideStack'
import { PelagoNeedsYouInbox } from './PelagoNeedsYouInbox'
import { PelagoQuickStartStrip } from './PelagoQuickStartStrip'
import { PelagoSystemStatusStrip } from './PelagoSystemStatusStrip'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function PelagoHomeBentoView({
  hostId,
  target,
  offline,
  bots,
  botNameById,
  chiefBot,
  orgState,
  pendingApprovalCount,
  activeRuleCount,
  recentEventCount,
  inboxRefreshSeq,
  ownerFilter,
  showOverview,
  cards,
  filteredCards,
  error,
  seedingDemo,
  onNavigateSection,
  onOpenModelRegistry,
  onRefreshOrg,
  onRefreshCards,
  onSeedDemo,
  onOpenWelcome,
  onOpenChiefSetup,
  onSelectDrillDown
}: {
  hostId: ExecutionHostId
  target: ZtcCardsRuntimeTarget
  offline: boolean
  bots: readonly Bot[]
  botNameById: ReadonlyMap<string, string>
  chiefBot: Bot | null
  orgState: PelagoOrgStateSnapshot | null
  pendingApprovalCount: number
  activeRuleCount: number
  recentEventCount: number
  inboxRefreshSeq: number
  ownerFilter: string
  showOverview: boolean
  cards: readonly ZtcCardRecord[]
  filteredCards: readonly ZtcCardRecord[]
  error: string | null
  seedingDemo: boolean
  onNavigateSection: (section: ZtcDashboardSection) => void
  onOpenModelRegistry: () => void
  onRefreshOrg: () => Promise<void>
  onRefreshCards: () => Promise<void>
  onSeedDemo: () => void
  onOpenWelcome: () => void
  onOpenChiefSetup: () => void
  onSelectDrillDown: (active: ActiveDrillDown) => void
}): React.JSX.Element {
  const pairSideStackWithCards = filteredCards.length > 0 && filteredCards.length <= 2
  const showEfficiency =
    Boolean(orgState) &&
    (Boolean(orgState?.delegations.some((d) => d.status !== 'canceled')) ||
      (showOverview && (orgState?.departments?.length ?? 0) > 0))

  const cardsSection = (
    <PelagoCardsSection
      hostId={hostId}
      target={target}
      botNameById={botNameById}
      ownerFilter={ownerFilter}
      showOverview={showOverview}
      cards={cards}
      filteredCards={filteredCards}
      error={error}
      seedingDemo={seedingDemo}
      companionSlotActive={pairSideStackWithCards}
      onNavigateSection={onNavigateSection}
      onRefreshCards={onRefreshCards}
      onSeedDemo={onSeedDemo}
      onSelectDrillDown={onSelectDrillDown}
    />
  )

  return (
    <div data-pelago-home-bento="" className="flex flex-col gap-4">
      <div className="grid grid-cols-1 items-start gap-3.5 @[68rem]/rail-page:grid-cols-12">
        <div className="min-w-0 @[68rem]/rail-page:col-span-8">
          <PelagoAskChiefBar
            key={`chief:${hostId}`}
            hostId={hostId}
            chiefBot={chiefBot}
            target={target}
            onNavigateSection={onNavigateSection}
            onDispatched={onRefreshOrg}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-3 @[68rem]/rail-page:col-span-4">
          <PelagoNeedsYouInbox
            key={`inbox:${hostId}`}
            hostId={hostId}
            bots={bots}
            orgState={orgState}
            target={target}
            refreshSeq={inboxRefreshSeq}
            bentoCompanion
            onNavigateSection={onNavigateSection}
            onRefreshOrg={onRefreshOrg}
          />
          <PelagoSystemStatusStrip
            key={`status:${hostId}`}
            hostId={hostId}
            target={target}
            variant="tiles"
            botCount={bots.length}
            chiefName={chiefBot?.name ?? null}
            pendingApprovalCount={pendingApprovalCount}
            activeRuleCount={activeRuleCount}
            recentEventCount={recentEventCount}
            onNavigateSection={onNavigateSection}
            onOpenWelcome={onOpenWelcome}
          />
        </div>
      </div>

      <PelagoQuickStartStrip
        hostId={hostId}
        hasChief={chiefBot !== null}
        hasCards={cards.length > 0}
        hasActiveRule={activeRuleCount > 0}
        seedingDemo={seedingDemo}
        onOpenChiefSetup={onOpenChiefSetup}
        onSeedDemoCard={onSeedDemo}
        onNavigateSection={onNavigateSection}
      />

      {showEfficiency && orgState ? (
        <PelagoDepartmentEfficiencyCard
          hostId={hostId}
          departments={orgState.departments ?? []}
          bots={bots}
          delegations={orgState.delegations}
          onOpenOrgChart={() => onNavigateSection('org')}
        />
      ) : null}

      {pairSideStackWithCards ? (
        <div className="grid grid-cols-1 items-start gap-4 @[68rem]/rail-page:grid-cols-12">
          <div className="flex min-w-0 flex-col gap-3.5 @[68rem]/rail-page:col-span-8">
            {cardsSection}
          </div>
          <div className="min-w-0 @[68rem]/rail-page:col-span-4">
            <PelagoHomeBentoSideStack
              hostId={hostId}
              target={target}
              offline={offline}
              bots={bots}
              chiefBot={chiefBot}
              orgState={orgState}
              refreshSeq={inboxRefreshSeq}
              layout="stack"
              onOpenOrg={onNavigateSection}
              onOpenModelRegistry={onOpenModelRegistry}
            />
          </div>
        </div>
      ) : (
        <>
          {cardsSection}
          <PelagoHomeBentoSideStack
            hostId={hostId}
            target={target}
            offline={offline}
            bots={bots}
            chiefBot={chiefBot}
            orgState={orgState}
            refreshSeq={inboxRefreshSeq}
            layout="row"
            onOpenOrg={onNavigateSection}
            onOpenModelRegistry={onOpenModelRegistry}
          />
        </>
      )}
    </div>
  )
}
