// Three-state adaptive Briefing view for Pelago Home: empty (0 bots), serene idle (greeting + Ask Chief), and active Bento.
import { useLiveAccessRequests } from '@/components/activity/inbox/use-live-access-requests'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import { usePelagoTopBarMounted } from '@/pelago-shell/pelago-topbar-context'
import {
  PelagoBriefingEmptyState,
  PelagoBriefingHeader
} from '@/pelago-shell/PelagoBriefingEmptyAndHeader'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { PelagoDepartmentEfficiencyCard } from '../pelago-org/PelagoDepartmentEfficiencyCard'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { ACTIVE_DELEGATION_STATUSES } from '../pelago-org/pelago-org-pyramid-metrics'
import { useHostBotNeedsYouMap } from '../pelago-org/pelago-team-sidebar-sorting'
import { PelagoAskChiefBar } from './PelagoAskChiefBar'
import { PelagoCardsSection } from './PelagoCardsSection'
import { PelagoBriefingDigestMenu } from './PelagoDigestControls'
import { PelagoHomeBentoSideStack } from './PelagoHomeBentoSideStack'
import { PelagoNeedsYouInbox } from './PelagoNeedsYouInbox'
import { PelagoSystemStatusStrip } from './PelagoSystemStatusStrip'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import { usePelagoDigestRunner } from './use-pelago-digest-runner'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

const ATTENTION_DELEGATION_STATUSES = new Set(['failed', 'escalated', 'stalled', 'submitted'])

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
  eventRules,
  eventsError = null,
  filtersActive = false,
  inboxRefreshSeq,
  ownerFilter,
  showOverview,
  cards,
  filteredCards,
  error,
  removingDemo,
  initialLoading = false,
  refreshBusy,
  onNavigateSection,
  onOpenModelRegistry,
  onOpenTemplates,
  onOpenFolder,
  onToggleOverview,
  onRefreshAll,
  onRefreshOrg,
  onRefreshCards,
  onRemoveDemoCards,
  onResetFilters,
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
  eventRules: readonly ZtcEventRule[]
  eventsError?: string | null
  filtersActive?: boolean
  inboxRefreshSeq: number
  ownerFilter: string
  showOverview: boolean
  cards: readonly ZtcCardRecord[]
  filteredCards: readonly ZtcCardRecord[]
  error: string | null
  removingDemo: boolean
  initialLoading?: boolean
  refreshBusy: boolean
  onNavigateSection: (section: ZtcDashboardSection) => void
  onOpenModelRegistry: () => void
  onOpenTemplates: () => void
  onOpenFolder: () => void
  onToggleOverview: () => void
  onRefreshAll: () => void
  onRefreshOrg: () => Promise<void>
  onRefreshCards: () => Promise<void>
  onRemoveDemoCards: () => void
  onResetFilters?: () => void
  onSelectDrillDown: (active: ActiveDrillDown) => void
}): React.JSX.Element {
  const isCompanyDesk = usePelagoTopBarMounted()
  const dashboard = useLiveDashboardSnapshot()
  const accessRequests = useLiveAccessRequests()
  const needsYouByBotId = useHostBotNeedsYouMap(bots)
  const {
    digestBusy,
    digestUnavailable,
    handleGenerateDigest,
    handleAskChiefDigest,
    handleScheduleDigestRoutine
  } = usePelagoDigestRunner({
    hostId,
    target,
    offline,
    orgReady: orgState !== null,
    eventsError,
    cards,
    bots,
    chiefBot,
    delegations: orgState?.delegations ?? [],
    pendingProposalCount: pendingApprovalCount,
    rules: eventRules,
    onRefreshCards
  })
  const digestMenu = (
    <PelagoBriefingDigestMenu
      busy={digestBusy}
      offline={digestUnavailable}
      onGenerate={handleGenerateDigest}
    />
  )
  const delegations = orgState?.delegations ?? []
  const activeDelegations = delegations.filter((d) =>
    ACTIVE_DELEGATION_STATUSES.has(d.status)
  ).length
  const attentionDelegationCount = delegations.filter((d) =>
    ATTENTION_DELEGATION_STATUSES.has(d.status)
  ).length
  const hostAccessRequestCount = accessRequests.filter((request) => request.hostId === hostId).length
  let botNeedsYouCount = 0
  for (const count of needsYouByBotId.values()) {
    botNeedsYouCount += count
  }
  const blockedCodingAgentCount = dashboard.cards.filter(
    (card) =>
      card.bucket === 'attention' && (card.executionHostId ?? LOCAL_EXECUTION_HOST_ID) === hostId
  ).length
  const pendingProposalCount = Math.max(
    pendingApprovalCount,
    orgState?.pendingProposals?.length ?? 0
  )
  const totalNeedsYouCount =
    pendingProposalCount +
    attentionDelegationCount +
    hostAccessRequestCount +
    botNeedsYouCount +
    blockedCodingAgentCount
  const hasNeedsYouInboxItems = totalNeedsYouCount > 0
  const hasOrgActivity = pendingApprovalCount > 0 || activeDelegations > 0 || hasNeedsYouInboxItems

  if (initialLoading && cards.length === 0 && !hasOrgActivity && !error) {
    return <div data-pelago-home-bento="loading" className="min-h-[40vh]" aria-busy="true" />
  }

  const isZeroState =
    !initialLoading &&
    bots.length === 0 &&
    cards.length === 0 &&
    !hasOrgActivity &&
    !showOverview &&
    !error
  if (isZeroState) {
    return (
      <PelagoBriefingEmptyState
        onHireEmployee={onOpenTemplates}
        onOpenBlueprints={() => onNavigateSection('guide')}
        onOpenFolder={onOpenFolder}
        onOpenOrg={() => onNavigateSection('org')}
        onOpenSharedBrain={() => onNavigateSection('shared')}
        onOpenPipelines={() => onNavigateSection('pipelines')}
        onOpenModelRegistry={onOpenModelRegistry}
      />
    )
  }

  const isSereneIdle =
    isCompanyDesk &&
    !initialLoading &&
    bots.length > 0 &&
    cards.length === 0 &&
    !hasOrgActivity &&
    !showOverview &&
    !error

  if (isSereneIdle) {
    return (
      <div
        data-pelago-home-bento="quiet"
        className="mx-auto flex w-full max-w-5xl flex-col gap-6 pt-[min(10vh,72px)] pb-10"
      >
        <PelagoBriefingHeader
          hostId={hostId}
          rawTerminology={orgState?.orgTerminology}
          botCount={bots.length}
          pendingApprovalCount={0}
          activeDelegationCount={0}
          showOverview={showOverview}
          refreshBusy={refreshBusy}
          centered
          digestSlot={digestMenu}
          onToggleOverview={onToggleOverview}
          onRefresh={onRefreshAll}
        />
        <PelagoAskChiefBar
          key={`chief:${hostId}`}
          hostId={hostId}
          chiefBot={chiefBot}
          target={target}
          onNavigateSection={onNavigateSection}
          onDispatched={onRefreshOrg}
        />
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
      </div>
    )
  }

  const pairSideStackWithCards =
    bots.length > 0 && filteredCards.length > 0 && filteredCards.length <= 2
  const hasAnyActivity =
    bots.length > 0 ||
    cards.length > 0 ||
    hasOrgActivity ||
    activeRuleCount > 0 ||
    recentEventCount > 0
  const showEfficiency =
    Boolean(orgState) &&
    (Boolean(orgState?.delegations.some((d) => d.status !== 'canceled')) ||
      (showOverview && (orgState?.departments?.length ?? 0) > 0))

  const cardsSection = (
    <PelagoCardsSection
      hostId={hostId}
      target={target}
      offline={offline}
      hasChief={chiefBot !== null}
      chiefPaused={Boolean(chiefBot?.paused)}
      chiefName={chiefBot?.name ?? null}
      rawTerminology={orgState?.orgTerminology}
      digestBusy={digestBusy}
      digestUnavailable={digestUnavailable}
      filtersActive={filtersActive}
      botNameById={botNameById}
      ownerFilter={ownerFilter}
      showOverview={showOverview}
      cards={cards}
      filteredCards={filteredCards}
      error={error}
      removingDemo={removingDemo}
      companionSlotActive={pairSideStackWithCards}
      onRefreshCards={onRefreshCards}
      onRemoveDemoCards={onRemoveDemoCards}
      onResetFilters={onResetFilters}
      onRegenerateDigest={handleGenerateDigest}
      onAskChiefDigest={handleAskChiefDigest}
      onScheduleDigestRoutine={handleScheduleDigestRoutine}
      onSelectDrillDown={onSelectDrillDown}
    />
  )

  return (
    <div
      data-pelago-home-bento="active"
      className="mx-auto flex w-full max-w-[min(108rem,100%)] flex-col gap-4"
    >
      {isCompanyDesk ? (
        <PelagoBriefingHeader
          hostId={hostId}
          rawTerminology={orgState?.orgTerminology}
          botCount={bots.length}
          pendingApprovalCount={totalNeedsYouCount}
          activeDelegationCount={activeDelegations}
          showOverview={showOverview}
          refreshBusy={refreshBusy}
          digestSlot={digestMenu}
          onToggleOverview={onToggleOverview}
          onRefresh={onRefreshAll}
        />
      ) : (
        <div className="flex justify-end">{digestMenu}</div>
      )}

      <div className="grid grid-cols-1 items-stretch gap-3.5 @[68rem]/rail-page:grid-cols-12">
        <div
          className={
            hasAnyActivity ? 'min-w-0 @[68rem]/rail-page:col-span-8' : 'col-span-full min-w-0'
          }
        >
          <PelagoAskChiefBar
            key={`chief:${hostId}`}
            hostId={hostId}
            chiefBot={chiefBot}
            target={target}
            onNavigateSection={onNavigateSection}
            onDispatched={onRefreshOrg}
          />
        </div>
        {hasAnyActivity ? (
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
            />
          </div>
        ) : null}
      </div>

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
          {bots.length > 0 ? (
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
          ) : null}
        </>
      )}
    </div>
  )
}
