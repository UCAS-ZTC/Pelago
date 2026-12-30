// Three-state adaptive Briefing view for Pelago Home: empty (0 bots), serene idle (greeting + Ask Chief), and active Bento.
import { useState } from 'react'
import { openPelagoModelConnectDialog } from '@/components/settings/navigation/open-model-connect-dialog'
import { useLiveAccessRequests } from '@/components/activity/inbox/use-live-access-requests'
import { useLiveDashboardSnapshot } from '@/components/dashboard/snapshot/useLiveDashboardSnapshot'
import { useNow } from '@/lib/window-activity/use-now'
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
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { isQuietHeartbeatText } from '../../../../shared/ztc-bots/pelago-attention-triage'
import { delegationAsksOwner } from '../../../../shared/ztc-bots/pelago-owner-attention'
import type { ZtcCardRecord } from '../../../../shared/ztc-cards/ztc-card-types'
import type { ZtcEventEnvelope, ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { PelagoDepartmentEfficiencyCard } from '../pelago-org/PelagoDepartmentEfficiencyCard'
import type { PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { ACTIVE_DELEGATION_STATUSES } from '../pelago-org/pelago-org-pyramid-metrics'
import { useBotsWaitingForModel } from '../bots/use-bots-waiting-for-model'
import { useWorkflowDrafts } from '../pelago-workflows/pelago-workflow-drafts-store'
import { useHostBotNeedsYouMap } from '../pelago-org/pelago-team-sidebar-sorting'
import { PelagoAskChiefBar } from './PelagoAskChiefBar'
import { AutomationEmergencyStopBanner } from '../automations/emergency-stop/AutomationEmergencyStopBanner'
import { PelagoBriefingScheduleDialog } from './PelagoBriefingScheduleDialog'
import { PelagoCardsSection } from './PelagoCardsSection'
import { PelagoConnectModelStep } from './PelagoConnectModelStep'
import { PelagoBriefingDigestMenu } from './PelagoDigestControls'
import { PelagoEmployeeSuggestions } from './PelagoEmployeeSuggestions'
import { PelagoHomeBentoSideStack } from './PelagoHomeBentoSideStack'
import { PelagoHomeTeamOpsQuickInitBanner } from './PelagoHomeTeamOpsQuickInitBanner'
import { PelagoNeedsYouInbox } from './PelagoNeedsYouInbox'
import { PelagoSereneIdleHomeView } from './PelagoSereneIdleHomeView'
import { PelagoStarterPipelinesStrip } from './PelagoStarterPipelinesStrip'
import { PelagoSystemStatusStrip } from './PelagoSystemStatusStrip'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import {
  readStarterStripDismissed,
  writeStarterStripDismissed
} from './pelago-dashboard-session-storage'
import { usePelagoDigestRunner } from './use-pelago-digest-runner'
import { usePelagoStarterPipelinesRunner } from './use-pelago-starter-pipelines-runner'
import { useUnfinishedWorkNotice } from './use-unfinished-work-notice'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

const EMPTY_PIPELINES: readonly PelagoPipelineDefinition[] = []
const EMPTY_PIPELINE_RUNS: readonly PelagoPipelineRun[] = []
const NOOP_ASYNC = async (): Promise<void> => {}

export function PelagoHomeBentoView(props: {
  hostId: ExecutionHostId; target: ZtcCardsRuntimeTarget; offline: boolean
  bots: readonly Bot[]; botNameById: ReadonlyMap<string, string>; chiefBot: Bot | null
  orgState: PelagoOrgStateSnapshot | null; pendingApprovalCount: number
  activeRuleCount: number; recentEventCount: number; eventRules: readonly ZtcEventRule[]
  recentEvents?: readonly ZtcEventEnvelope[]; eventsError?: string | null
  filtersActive?: boolean; inboxRefreshSeq: number
  ownerFilter: string; showOverview: boolean; cards: readonly ZtcCardRecord[]
  filteredCards: readonly ZtcCardRecord[]; pipelines?: readonly PelagoPipelineDefinition[]
  pipelineRuns?: readonly PelagoPipelineRun[]; error: string | null; removingDemo: boolean
  initialLoading?: boolean; refreshBusy: boolean
  onNavigateSection: (section: ZtcDashboardSection) => void
  onOpenModelRegistry: () => void; onOpenTemplates: () => void; onOpenFolder: () => void
  onToggleOverview: () => void; onRefreshAll: () => void
  onRefreshOrg: () => Promise<void>; onRefreshCards: () => Promise<void>
  onRefreshPipelines?: () => Promise<void>; onRemoveDemoCards: () => void
  onResetFilters?: () => void; onSelectDrillDown: (active: ActiveDrillDown) => void
}): React.JSX.Element {
  const {
    hostId, target, offline, bots, botNameById, chiefBot, orgState, pendingApprovalCount,
    activeRuleCount, recentEventCount, recentEvents, eventRules, eventsError = null, filtersActive = false,
    inboxRefreshSeq, ownerFilter, showOverview, cards, filteredCards,
    pipelines = EMPTY_PIPELINES, pipelineRuns = EMPTY_PIPELINE_RUNS,
    error, removingDemo, initialLoading = false, refreshBusy,
    onNavigateSection, onOpenModelRegistry, onOpenTemplates, onOpenFolder, onToggleOverview,
    onRefreshAll, onRefreshOrg, onRefreshCards, onRefreshPipelines = NOOP_ASYNC,
    onRemoveDemoCards, onResetFilters, onSelectDrillDown
  } = props
  const isCompanyDesk = usePelagoTopBarMounted()
  const minute = useNow(60_000)
  const [dismissedStarterHosts, setDismissedStarterHosts] = useState<Readonly<Record<string, boolean>>>(
    {}
  )
  const dashboard = useLiveDashboardSnapshot()
  const accessRequests = useLiveAccessRequests()
  const { drafts: workflowDrafts } = useWorkflowDrafts({ hostId, target, enabled: !offline })
  const needsYouByBotId = useHostBotNeedsYouMap(bots)
  const waitingForModelCount = useBotsWaitingForModel(bots, hostId)
  const unfinishedWork = useUnfinishedWorkNotice(hostId, { events: recentEvents, rules: eventRules, runs: pipelineRuns })
  const {
    featuredPipelines,
    startingIds,
    hasActiveRun: hasActiveStarterRun,
    allFeaturedCompleted,
    handleRunOneClick,
    handleFocusRun
  } = usePelagoStarterPipelinesRunner({
    hostId,
    target,
    offline,
    pipelines,
    runs: pipelineRuns,
    onOpenPipelines: () => onNavigateSection('pipelines'),
    onRefreshCards,
    onRefreshPipelines
  })
  const {
    digestBusy,
    digestUnavailable,
    digestMode,
    savingDigestMode,
    handleSetDigestMode,
    handleGenerateDigest,
    handleAskChiefDigest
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
    digestMode: orgState?.operatingDigestMode ?? 'ai',
    onRefreshCards,
    onRefreshOrg
  })
  const [scheduleDialogOpen, setScheduleDialogOpen] = useState(false)
  const [prevScheduleHostId, setPrevScheduleHostId] = useState(hostId)
  if (prevScheduleHostId !== hostId) { setPrevScheduleHostId(hostId); setScheduleDialogOpen(false) }
  const digestMenu = (
    <PelagoBriefingDigestMenu
      busy={digestBusy} offline={digestUnavailable} digestMode={digestMode}
      digestSchedule={orgState?.operatingDigestSchedule} savingMode={savingDigestMode}
      onSetDigestMode={handleSetDigestMode} onOpenSchedule={() => setScheduleDialogOpen(true)}
      onGenerate={handleGenerateDigest}
    />
  )
  const scheduleDialog = (
    <PelagoBriefingScheduleDialog
      open={scheduleDialogOpen} target={target} initialMode={digestMode}
      initialSchedule={orgState?.operatingDigestSchedule} offline={offline}
      onClose={() => setScheduleDialogOpen(false)}
      onSaved={async () => { await Promise.all([onRefreshOrg?.(), onRefreshCards()]).catch(() => undefined) }}
    />
  )
  const delegations = orgState?.delegations ?? []
  const activeDelegations = delegations.filter((d) =>
    ACTIVE_DELEGATION_STATUSES.has(d.status)
  ).length
  const attentionDelegationCount = delegations.filter(
    (d) => delegationAsksOwner(d, minute)
  ).length
  const hostAccessRequestCount = accessRequests.filter((request) => request.hostId === hostId).length
  let botNeedsYouCount = 0
  for (const count of needsYouByBotId.values()) { botNeedsYouCount += count }
  const blockedCodingAgentCount = dashboard.cards.filter(
    (card) => card.bucket === 'attention' && (card.executionHostId ?? LOCAL_EXECUTION_HOST_ID) === hostId && !isQuietHeartbeatText(card.askSummary || card.lastAgentMessage)
  ).length
  const pendingProposalCount = Math.max(
    pendingApprovalCount,
    (orgState?.pendingProposals?.length ?? 0) + (orgState?.pendingExternalCliAsks?.length ?? 0)
  )
  const restartCheckCount = (orgState?.restartCheck?.findings.length ?? 0) > 0 ? 1 : 0
  const automationNeedsOwnerCount = orgState?.automationNeedsOwner?.length ?? 0
  const pendingDelegationQuestionCount = orgState?.pendingDelegationQuestions?.length ?? 0
  const totalNeedsYouCount =
    pendingProposalCount +
    pendingDelegationQuestionCount +
    attentionDelegationCount +
    hostAccessRequestCount +
    botNeedsYouCount +
    blockedCodingAgentCount +
    workflowDrafts.length +
    restartCheckCount +
    automationNeedsOwnerCount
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
  const handleConnectModel = () => openPelagoModelConnectDialog(target)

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
        onConnectModel={handleConnectModel}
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

  const starterStripDismissed =
    dismissedStarterHosts[hostId] ?? readStarterStripDismissed(hostId)
  const showStarterStripInActive =
    featuredPipelines.length > 0 &&
    !starterStripDismissed &&
    (hasActiveStarterRun || !allFeaturedCompleted || cards.length === 0)
  const teamOpsBanner = (
    <PelagoHomeTeamOpsQuickInitBanner hostId={hostId} target={target} offline={offline} hasBots={bots.length > 0} schedule={orgState?.operatingDigestSchedule} onApplied={onRefreshOrg} />
  )
  const starterPipelinesStrip = (
    <>
      {teamOpsBanner}
      {featuredPipelines.length > 0 ? (
        <PelagoStarterPipelinesStrip
          offline={offline} pipelines={featuredPipelines} runs={pipelineRuns} startingIds={startingIds}
          onRunOneClick={handleRunOneClick} onFocusRun={handleFocusRun}
          onOpenPipelines={() => onNavigateSection('pipelines')}
          onDismiss={cards.length > 0 ? () => { writeStarterStripDismissed(hostId, true); setDismissedStarterHosts((prev) => ({ ...prev, [hostId]: true })) } : undefined}
        />
      ) : null}
    </>
  )

  const emergencyStopBanner = (
    <AutomationEmergencyStopBanner hostId={hostId} target={target} offline={offline} />
  )
  const mainBody = isSereneIdle ? (
    <PelagoSereneIdleHomeView
      hostId={hostId} target={target} offline={offline} bots={bots} chiefBot={chiefBot}
      orgState={orgState} showOverview={showOverview} refreshBusy={refreshBusy}
      inboxRefreshSeq={inboxRefreshSeq} digestMenu={digestMenu} waitingForModelCount={waitingForModelCount} unfinishedWork={unfinishedWork}
      emergencyStopBanner={emergencyStopBanner}
      starterPipelinesStrip={starterPipelinesStrip} onNavigateSection={onNavigateSection}
      onOpenModelRegistry={onOpenModelRegistry} onConnectModel={handleConnectModel} onToggleOverview={onToggleOverview}
      onRefreshAll={onRefreshAll} onRefreshOrg={onRefreshOrg}
    />
  ) : null

  const pairSideStackWithCards =
    bots.length > 0 && filteredCards.length > 0 && filteredCards.length <= 2
  const hasAnyActivity =
    bots.length > 0 ||
    cards.length > 0 ||
    hasOrgActivity ||
    activeRuleCount > 0 ||
    recentEventCount > 0
  const showEfficiency =
    (orgState?.departments?.length ?? 0) > 0 &&
    (showOverview || Boolean(orgState?.delegations.some((d) => d.status !== 'canceled')))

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
      onScheduleDigestRoutine={() => setScheduleDialogOpen(true)}
      onSelectDrillDown={onSelectDrillDown}
    />
  )

  const briefingCardIds = new Set(cards.map((c) => c.cardId))
  const sideStackProps = {
    hostId, target, offline, bots, chiefBot, orgState, briefingCardIds,
    refreshSeq: inboxRefreshSeq, onOpenOrg: onNavigateSection, onOpenModelRegistry
  }
  const topLeftClass = hasAnyActivity
    ? 'min-w-0 @[68rem]/rail-page:col-span-8 @[68rem]/rail-page:col-start-1'
    : 'min-w-0'

  return (
    <>
      {mainBody ?? (
        <div
          data-pelago-home-bento="active"
          className="mx-auto flex w-full max-w-[min(108rem,100%)] flex-col gap-4"
        >
      {isCompanyDesk ? (
        <PelagoBriefingHeader
          hostId={hostId}
          rawTerminology={orgState?.orgTerminology}
          botCount={bots.length}
          waitingForModelCount={waitingForModelCount}
          unfinishedWorkCount={unfinishedWork.count}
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
      <PelagoConnectModelStep waitingCount={waitingForModelCount} onConnect={handleConnectModel} />
      {emergencyStopBanner}
      {unfinishedWork.notice}

      <div
        data-pelago-home-top-grid=""
        className={
          hasAnyActivity
            ? 'grid grid-cols-1 items-start gap-3.5 @[68rem]/rail-page:grid-cols-12 @[68rem]/rail-page:grid-rows-[auto_1fr]'
            : 'grid grid-cols-1 gap-3.5'
        }
      >
        <div className={hasAnyActivity ? `${topLeftClass} @[68rem]/rail-page:row-start-1` : topLeftClass}>
          <PelagoAskChiefBar
            key={`chief:${hostId}`} hostId={hostId} chiefBot={chiefBot} target={target}
            onNavigateSection={onNavigateSection} onDispatched={onRefreshOrg}
          />
        </div>
        {hasAnyActivity ? (
          <div
            data-pelago-home-right-stack=""
            className="flex min-w-0 flex-col gap-3 @[68rem]/rail-page:col-span-4 @[68rem]/rail-page:col-start-9 @[68rem]/rail-page:row-start-1 @[68rem]/rail-page:row-span-2 @[68rem]/rail-page:self-stretch"
          >
            <PelagoNeedsYouInbox
              key={`inbox:${hostId}`} hostId={hostId} bots={bots} orgState={orgState} target={target}
              refreshSeq={inboxRefreshSeq} bentoCompanion onNavigateSection={onNavigateSection} onRefreshOrg={onRefreshOrg}
            />
            <PelagoSystemStatusStrip
              key={`status:${hostId}`} hostId={hostId} target={target} variant="tiles"
              botCount={bots.length} chiefName={chiefBot?.name ?? null} pendingApprovalCount={pendingProposalCount}
              activeRuleCount={activeRuleCount} recentEventCount={recentEventCount} onNavigateSection={onNavigateSection}
            />
          </div>
        ) : null}
        <PelagoEmployeeSuggestions
          hostId={hostId} bots={bots} offline={offline}
          className={hasAnyActivity ? `${topLeftClass} @[68rem]/rail-page:row-start-2` : topLeftClass}
        />
      </div>

      {showEfficiency && orgState ? (
        <PelagoDepartmentEfficiencyCard
          hostId={hostId} departments={orgState.departments ?? []} bots={bots}
          delegations={orgState.delegations} onOpenOrgChart={() => onNavigateSection('org')}
        />
      ) : null}

      {showStarterStripInActive ? starterPipelinesStrip : teamOpsBanner}

      {pairSideStackWithCards ? (
        <div className="grid grid-cols-1 items-start gap-4 @[68rem]/rail-page:grid-cols-12">
          <div className="flex min-w-0 flex-col gap-3.5 @[68rem]/rail-page:col-span-8">
            {cardsSection}
          </div>
          <div className="min-w-0 @[68rem]/rail-page:col-span-4">
            <PelagoHomeBentoSideStack {...sideStackProps} layout="stack" />
          </div>
        </div>
      ) : (
        <>
          {cardsSection}
          {bots.length > 0 ? <PelagoHomeBentoSideStack {...sideStackProps} layout="row" /> : null}
        </>
      )}
        </div>
      )}
      {scheduleDialog}
    </>
  )
}
