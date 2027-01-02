// Active section router for ZtcDashboardPage pairing lazy-loaded panels with section-level error boundaries.
import type {
  ZtcDashboardSection,
  ZtcIntegrationsSubTab,
  ZtcSharedHubTab
} from '@/store/slices/ui/ui-slice-contract-core'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { DashboardSectionBoundary } from './PelagoDashboardErrorFallbacks'
import {
  LazyPelagoApprovalRulesPage,
  LazyPelagoDepartmentMemoriesHubSection,
  LazyPelagoHomeBentoView,
  LazyPelagoHubIntegrationsPanel,
  LazyPelagoOrgPanel,
  LazyPelagoPipelinesPanel,
  LazyPelagoPlaybookGuideTab,
  LazyZtcEventsPanel,
  LazyZtcSharedBotHubCard
} from './pelago-dashboard-lazy-views'
import { openPelagoWelcomeWizard } from './pelago-onboarding-preferences'
import type { usePelagoDashboardState } from './use-pelago-dashboard-state'

type DashboardState = ReturnType<typeof usePelagoDashboardState>

export function PelagoDashboardSectionContent({
  section,
  sharedHubTab,
  integrationsSubTab,
  isTopBarMounted,
  state,
  homePipelines,
  homePipelineRuns,
  onSetSection,
  onSetSharedHubTab,
  onOpenModelRegistry,
  onOpenTemplates,
  onOpenFolder,
  onRefreshHomePipelines
}: {
  section: ZtcDashboardSection
  sharedHubTab: ZtcSharedHubTab
  integrationsSubTab: ZtcIntegrationsSubTab
  isTopBarMounted: boolean
  state: DashboardState
  homePipelines: readonly PelagoPipelineDefinition[]
  homePipelineRuns: readonly PelagoPipelineRun[]
  onSetSection: (section: ZtcDashboardSection) => void
  onSetSharedHubTab: (tab: ZtcSharedHubTab) => void
  onOpenModelRegistry: () => void
  onOpenTemplates: () => void
  onOpenFolder: () => void
  onRefreshHomePipelines: () => Promise<void>
}): React.JSX.Element {
  const {
    hosts,
    activeHost,
    activeTarget,
    hostOffline,
    isHome,
    isPipelines,
    isEvents,
    isIntegrations,
    bots,
    cards,
    filteredCards,
    loading,
    eventsData,
    org,
    setMcpSubPage
  } = state

  if (isHome) {
    return (
      <DashboardSectionBoundary
        boundaryId="pelago.dashboard.home"
        resetKey={`${activeHost.hostId}:cards`}
      >
        <LazyPelagoHomeBentoView
          hostId={activeHost.hostId}
          target={activeTarget}
          offline={hostOffline}
          bots={bots}
          botNameById={state.botNameById}
          chiefBot={state.chiefBot}
          orgState={org.state}
          orgLoading={org.loading}
          orgError={org.error}
          pendingApprovalCount={state.pendingApprovalCount}
          activeRuleCount={state.activeRuleCount}
          recentEventCount={eventsData.events.length}
          recentEvents={eventsData.events}
          eventRules={eventsData.rules}
          eventsError={eventsData.error}
          filtersActive={
            state.effectiveOwnerFilter !== 'all' ||
            state.effectiveTagFilter !== null ||
            state.search.trim().length > 0
          }
          inboxRefreshSeq={state.inboxRefreshSeq}
          ownerFilter={state.effectiveOwnerFilter}
          showOverview={state.showOverview}
          cards={cards}
          filteredCards={filteredCards}
          pipelines={homePipelines}
          pipelineRuns={homePipelineRuns}
          error={state.error}
          removingDemo={state.removingDemo}
          initialLoading={(loading && cards.length === 0) || (org.loading && org.state === null)}
          refreshBusy={loading || eventsData.loading || org.loading}
          onNavigateSection={onSetSection}
          onOpenModelRegistry={onOpenModelRegistry}
          onOpenTemplates={onOpenTemplates}
          onOpenFolder={onOpenFolder}
          onToggleOverview={() => state.setShowOverview((prev) => !prev)}
          onRefreshAll={() => {
            state.handleRefresh()
            void onRefreshHomePipelines()
          }}
          onRefreshOrg={org.refresh}
          onRefreshCards={state.refreshCards}
          onRefreshPipelines={onRefreshHomePipelines}
          onRemoveDemoCards={() => void state.removeDemoCards()}
          onResetFilters={state.resetCardFilters}
          onSelectDrillDown={state.setActiveDrillDown}
        />
      </DashboardSectionBoundary>
    )
  }

  if (section === 'org') {
    return (
      <DashboardSectionBoundary
        boundaryId="pelago.dashboard.org"
        resetKey={`${activeHost.hostId}:org`}
      >
        <LazyPelagoOrgPanel
          key={activeHost.hostId}
          hostId={activeHost.hostId}
          target={activeTarget}
          refreshSeq={state.inboxRefreshSeq}
          bots={bots}
          state={org.state}
          loading={org.loading}
          error={org.error}
          onRefresh={org.refresh}
        />
      </DashboardSectionBoundary>
    )
  }

  if (isPipelines) {
    return (
      <DashboardSectionBoundary
        boundaryId="pelago.dashboard.pipelines"
        resetKey={`${activeHost.hostId}:pipelines`}
      >
        <LazyPelagoPipelinesPanel
          key={activeHost.hostId}
          hostId={activeHost.hostId}
          target={activeTarget}
          bots={bots}
          offline={hostOffline}
        />
      </DashboardSectionBoundary>
    )
  }

  if (isEvents) {
    return (
      <DashboardSectionBoundary
        boundaryId="pelago.dashboard.events"
        resetKey={`${activeHost.hostId}:events`}
      >
        <LazyZtcEventsPanel
          key={activeHost.hostId}
          hostId={activeHost.hostId}
          target={activeTarget}
          bots={bots}
          offline={hostOffline}
        />
      </DashboardSectionBoundary>
    )
  }

  if (isIntegrations) {
    return (
      <DashboardSectionBoundary
        boundaryId="pelago.dashboard.integrations"
        resetKey={`${activeHost.hostId}:integrations:${integrationsSubTab}`}
      >
        <LazyPelagoHubIntegrationsPanel
          key={activeHost.hostId}
          hostId={activeHost.hostId}
          target={activeTarget}
          hasMultipleHosts={hosts.length > 1}
          offline={hostOffline}
          mcpSubPage={state.activeMcpSubPage}
          onMcpSubPage={setMcpSubPage}
        />
      </DashboardSectionBoundary>
    )
  }

  if (section === 'shared') {
    return (
      <DashboardSectionBoundary
        boundaryId="pelago.dashboard.shared"
        resetKey={`${activeHost.hostId}:shared:${sharedHubTab}`}
      >
        <LazyZtcSharedBotHubCard
          key={activeHost.hostId}
          hostId={activeHost.hostId}
          bots={bots}
          target={activeTarget}
          activeTab={sharedHubTab}
          onTabChange={onSetSharedHubTab}
          frameless={isTopBarMounted}
          offline={hostOffline}
          departmentMemoriesSlot={
            <DashboardSectionBoundary
              boundaryId="pelago.dashboard.dept-memories"
              resetKey={`${activeHost.hostId}:dept-memories`}
              compact
            >
              <LazyPelagoDepartmentMemoriesHubSection
                hostId={activeHost.hostId}
                target={activeTarget}
                departments={org.state?.departments ?? []}
                loading={org.loading}
                error={org.error}
                offline={hostOffline}
                frame="card"
                onOpenOrg={() => onSetSection('org')}
              />
            </DashboardSectionBoundary>
          }
          renderApprovalRules={(refreshSignal) => (
            <DashboardSectionBoundary
              boundaryId="pelago.dashboard.approval-rules"
              resetKey={`${activeHost.hostId}:approval-rules`}
            >
              <LazyPelagoApprovalRulesPage
                key={activeHost.hostId}
                hostId={activeHost.hostId}
                target={activeTarget}
                bots={bots}
                state={org.state}
                error={org.error}
                offline={hostOffline}
                refreshSignal={refreshSignal}
                onRefresh={org.refresh}
              />
            </DashboardSectionBoundary>
          )}
        />
      </DashboardSectionBoundary>
    )
  }

  return (
    <DashboardSectionBoundary
      boundaryId="pelago.dashboard.guide"
      resetKey={`${activeHost.hostId}:guide`}
    >
      <LazyPelagoPlaybookGuideTab
        key={`guide:${activeHost.hostId}`}
        hostId={activeHost.hostId}
        target={activeTarget}
        bots={bots}
        departments={org.state?.departments ?? []}
        orgReady={org.state !== null}
        offline={hostOffline}
        onNavigateSection={onSetSection}
        onCardsChanged={state.refreshCards}
        onEventsChanged={eventsData.refresh}
        onOrgChanged={org.refresh}
        onOpenWelcome={() => openPelagoWelcomeWizard(1, activeTarget)}
      />
    </DashboardSectionBoundary>
  )
}
