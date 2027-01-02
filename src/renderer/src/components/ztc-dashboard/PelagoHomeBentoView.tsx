// Three-state adaptive Briefing Home: empty (0 bots), serene idle (new company), and 3-card Briefing / Overview.
import { useMemo, useState } from 'react'
import { openPelagoModelConnectDialog } from '@/components/settings/navigation/open-model-connect-dialog'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import { usePelagoTopBarMounted } from '@/pelago-shell/pelago-topbar-context'
import { PelagoBriefingEmptyState } from '@/pelago-shell/PelagoBriefingEmptyAndHeader'
import { showPelagoPlace } from '@/pelago-shell/pelago-page-places'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { AutomationEmergencyStopBanner } from '../automations/emergency-stop/AutomationEmergencyStopBanner'
import { useAutomationEmergencyStop } from '../automations/emergency-stop/use-automation-emergency-stop'
import { useBotsWaitingForModel } from '../bots/use-bots-waiting-for-model'
import { PelagoBriefingActiveView } from './PelagoBriefingActiveView'
import { PelagoBriefingScheduleDialog } from './PelagoBriefingScheduleDialog'
import { PelagoBriefingDigestMenu } from './PelagoDigestControls'
import { PelagoHomeTeamOpsQuickInitBanner } from './PelagoHomeTeamOpsQuickInitBanner'
import { PelagoSereneIdleHomeView } from './PelagoSereneIdleHomeView'
import { PelagoStarterPipelinesStrip } from './PelagoStarterPipelinesStrip'
import { buildBriefingSpendViewModel } from './pelago-briefing-spend-model'
import {
  readStarterStripDismissed,
  writeStarterStripDismissed
} from './pelago-dashboard-session-storage'
import type { PelagoHomeBentoViewProps } from './pelago-home-bento-types'
import { usePelagoBriefingRecentResults } from './use-pelago-briefing-recent-results'
import { usePelagoBriefingSpend } from './use-pelago-briefing-spend'
import { usePelagoDigestRunner } from './use-pelago-digest-runner'
import {
  formatBriefingHeaderDate,
  usePelagoHomeAttentionSummary
} from './use-pelago-home-attention-summary'
import { usePelagoStarterPipelinesRunner } from './use-pelago-starter-pipelines-runner'
import { useUnfinishedWorkNotice } from './use-unfinished-work-notice'

const EMPTY_PIPELINES: readonly PelagoPipelineDefinition[] = []
const EMPTY_PIPELINE_RUNS: readonly PelagoPipelineRun[] = []
const NOOP_ASYNC = async (): Promise<void> => {}

export function PelagoHomeBentoView(props: PelagoHomeBentoViewProps): React.JSX.Element {
  const {
    hostId,
    target,
    offline,
    bots,
    botNameById,
    chiefBot,
    orgState,
    orgLoading = false,
    orgError = null,
    pendingApprovalCount,
    recentEvents,
    eventRules,
    eventsError = null,
    filtersActive = false,
    inboxRefreshSeq,
    ownerFilter,
    showOverview,
    cards,
    filteredCards,
    pipelines = EMPTY_PIPELINES,
    pipelineRuns = EMPTY_PIPELINE_RUNS,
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
    onRefreshPipelines = NOOP_ASYNC,
    onRemoveDemoCards,
    onResetFilters,
    onSelectDrillDown
  } = props
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const isCompanyDesk = usePelagoTopBarMounted()
  const minute = useNow(60_000)
  const [dismissedStarterHosts, setDismissedStarterHosts] = useState<Readonly<Record<string, boolean>>>(
    {}
  )
  const waitingForModelCount = useBotsWaitingForModel(bots, hostId)
  const unfinishedWork = useUnfinishedWorkNotice(hostId, {
    events: recentEvents,
    rules: eventRules,
    runs: pipelineRuns
  })
  const emergencyStop = useAutomationEmergencyStop({ hostId, target, enabled: !offline })
  const { activeDelegations, totalNeedsYouCount, hasOrgActivity } = usePelagoHomeAttentionSummary({
    hostId,
    target,
    offline,
    bots,
    orgState,
    pendingApprovalCount
  })
  const { featuredPipelines, startingIds, handleRunOneClick, handleFocusRun } =
    usePelagoStarterPipelinesRunner({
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
  if (prevScheduleHostId !== hostId) {
    setPrevScheduleHostId(hostId)
    setScheduleDialogOpen(false)
  }

  const isZeroState =
    !initialLoading &&
    bots.length === 0 &&
    cards.length === 0 &&
    !hasOrgActivity &&
    !showOverview &&
    !error

  const cardsDataEnabled = !offline && !isZeroState && !showOverview
  const recentResults = usePelagoBriefingRecentResults({
    hostId,
    target,
    offline,
    cards,
    delegations: orgState?.delegations ?? [],
    botNameById,
    chiefName: chiefBot?.name ?? null,
    refreshSeq: inboxRefreshSeq,
    enabled: cardsDataEnabled
  })
  const spendData = usePelagoBriefingSpend({
    hostId,
    target,
    offline,
    refreshSeq: inboxRefreshSeq,
    enabled: cardsDataEnabled
  })
  const spendViewModel = useMemo(
    () =>
      buildBriefingSpendViewModel({
        dailyData: spendData.dailyData,
        fallbackSummary: spendData.fallbackSummary,
        todayWeekdayIndex: spendData.todayWeekdayIndex,
        failingSchedules: recentResults.failingSchedules,
        t
      }),
    [
      recentResults.failingSchedules,
      spendData.dailyData,
      spendData.fallbackSummary,
      spendData.todayWeekdayIndex,
      t
    ]
  )

  const digestMenu = (
    <PelagoBriefingDigestMenu
      busy={digestBusy}
      offline={digestUnavailable}
      digestMode={digestMode}
      digestSchedule={orgState?.operatingDigestSchedule}
      savingMode={savingDigestMode}
      onSetDigestMode={handleSetDigestMode}
      onOpenSchedule={() => setScheduleDialogOpen(true)}
      onGenerate={handleGenerateDigest}
    />
  )
  const scheduleDialog = (
    <PelagoBriefingScheduleDialog
      open={scheduleDialogOpen}
      target={target}
      initialMode={digestMode}
      initialSchedule={orgState?.operatingDigestSchedule}
      offline={offline}
      onClose={() => setScheduleDialogOpen(false)}
      onSaved={async () => {
        await Promise.all([onRefreshOrg?.(), onRefreshCards()]).catch(() => undefined)
      }}
    />
  )

  if (initialLoading && cards.length === 0 && !hasOrgActivity && !error) {
    return <div data-pelago-home-bento="loading" className="min-h-[40vh]" aria-busy="true" />
  }

  const handleConnectModel = () => openPelagoModelConnectDialog(target)

  if (isZeroState) {
    return (
      <PelagoBriefingEmptyState
        onHireEmployee={onOpenTemplates}
        onOpenBlueprints={() => onNavigateSection('guide')}
        onOpenFolder={onOpenFolder}
        onOpenOrg={() => onNavigateSection('org')}
        onOpenSharedBrain={() => showPelagoPlace('policies')}
        onOpenPipelines={() => onNavigateSection('pipelines')}
        onOpenModelRegistry={onOpenModelRegistry}
        onConnectModel={handleConnectModel}
      />
    )
  }

  const hasRecentActivity = recentResults.rows.length > 0 || spendViewModel.hasAnyUsage
  const hasBriefingProbeError = Boolean(recentResults.error || spendData.error || orgError)
  const briefingProbesPending = cardsDataEnabled && (!recentResults.settled || !spendData.settled)
  const candidateSereneIdle =
    isCompanyDesk &&
    !initialLoading &&
    !offline &&
    bots.length > 0 &&
    cards.length === 0 &&
    !hasOrgActivity &&
    !hasRecentActivity &&
    !hasBriefingProbeError &&
    !showOverview &&
    !error

  if (candidateSereneIdle && briefingProbesPending) {
    return <div data-pelago-home-bento="loading" className="min-h-[40vh]" aria-busy="true" />
  }

  const isSereneIdle = candidateSereneIdle && !briefingProbesPending

  const teamOpsBanner = (
    <PelagoHomeTeamOpsQuickInitBanner
      hostId={hostId}
      target={target}
      offline={offline}
      hasBots={bots.length > 0}
      schedule={orgState?.operatingDigestSchedule}
      onApplied={onRefreshOrg}
    />
  )
  const starterStripDismissed =
    dismissedStarterHosts[hostId] ?? readStarterStripDismissed(hostId)
  const starterPipelinesStrip = (
    <>
      {teamOpsBanner}
      {featuredPipelines.length > 0 && !starterStripDismissed ? (
        <PelagoStarterPipelinesStrip
          offline={offline}
          pipelines={featuredPipelines}
          runs={pipelineRuns}
          startingIds={startingIds}
          onRunOneClick={handleRunOneClick}
          onFocusRun={handleFocusRun}
          onOpenPipelines={() => onNavigateSection('pipelines')}
          onDismiss={
            cards.length > 0
              ? () => {
                  writeStarterStripDismissed(hostId, true)
                  setDismissedStarterHosts((prev) => ({ ...prev, [hostId]: true }))
                }
              : undefined
          }
        />
      ) : null}
    </>
  )
  const emergencyStopBanner = (
    <AutomationEmergencyStopBanner
      hostId={hostId}
      target={target}
      offline={offline}
      controller={emergencyStop}
    />
  )

  if (isSereneIdle) {
    return (
      <>
        <PelagoSereneIdleHomeView
          hostId={hostId}
          target={target}
          offline={offline}
          bots={bots}
          chiefBot={chiefBot}
          orgState={orgState}
          showOverview={showOverview}
          refreshBusy={refreshBusy}
          inboxRefreshSeq={inboxRefreshSeq}
          digestMenu={digestMenu}
          waitingForModelCount={waitingForModelCount}
          unfinishedWork={unfinishedWork}
          emergencyStopBanner={emergencyStopBanner}
          starterPipelinesStrip={starterPipelinesStrip}
          onNavigateSection={onNavigateSection}
          onOpenModelRegistry={onOpenModelRegistry}
          onConnectModel={handleConnectModel}
          onToggleOverview={onToggleOverview}
          onRefreshAll={onRefreshAll}
          onRefreshOrg={onRefreshOrg}
        />
        {scheduleDialog}
      </>
    )
  }

  return (
    <>
      <PelagoBriefingActiveView
        hostId={hostId}
        target={target}
        offline={offline}
        isCompanyDesk={isCompanyDesk}
        bots={bots}
        botNameById={botNameById}
        chiefBot={chiefBot}
        orgState={orgState}
        orgLoading={orgLoading}
        orgError={orgError}
        waitingForModelCount={waitingForModelCount}
        unfinishedWorkCount={unfinishedWork.count}
        unfinishedWorkNotice={unfinishedWork.notice}
        totalNeedsYouCount={totalNeedsYouCount}
        activeDelegations={activeDelegations}
        briefingDateText={formatBriefingHeaderDate(minute, intlLocale)}
        showOverview={showOverview}
        refreshBusy={refreshBusy || recentResults.refreshing || spendData.refreshing}
        digestMenu={digestMenu}
        emergencyStop={emergencyStop}
        emergencyStopBanner={emergencyStopBanner}
        teamOpsBanner={teamOpsBanner}
        digestBusy={digestBusy}
        digestUnavailable={digestUnavailable}
        filtersActive={filtersActive}
        ownerFilter={ownerFilter}
        cards={cards}
        filteredCards={filteredCards}
        error={error}
        removingDemo={removingDemo}
        inboxRefreshSeq={inboxRefreshSeq}
        featuredPipelines={featuredPipelines}
        pipelineRuns={pipelineRuns}
        startingIds={startingIds}
        recentResults={recentResults}
        spendData={spendData}
        spendViewModel={spendViewModel}
        onConnectModel={handleConnectModel}
        onNavigateSection={onNavigateSection}
        onOpenModelRegistry={onOpenModelRegistry}
        onToggleOverview={onToggleOverview}
        onRefreshHome={() => {
          onRefreshAll()
          void emergencyStop.refresh()
          if (!showOverview) {
            void recentResults.refresh()
            void spendData.refresh()
          }
        }}
        onRefreshOrg={onRefreshOrg}
        onRefreshCards={onRefreshCards}
        onRemoveDemoCards={onRemoveDemoCards}
        onResetFilters={onResetFilters}
        onRegenerateDigest={handleGenerateDigest}
        onAskChiefDigest={handleAskChiefDigest}
        onScheduleDigestRoutine={() => setScheduleDialogOpen(true)}
        onSelectDrillDown={onSelectDrillDown}
        onRunOneClick={handleRunOneClick}
        onFocusRun={handleFocusRun}
      />
      {scheduleDialog}
    </>
  )
}
