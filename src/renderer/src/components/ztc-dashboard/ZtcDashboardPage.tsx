// Pelago domain page router serving Home (Ask Chief + Needs-You Inbox + Live Cards), Team (Org/Shared/Playbooks), and Hub Events.
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  usePelagoCompanyDeskMounted,
  usePelagoTopBarMounted
} from '@/pelago-shell/pelago-topbar-context'
import { useAppStore } from '@/store/index'
import { writePersistedZtcDashboardNavState } from '@/store/slices/ui/ui-slice-task-actions'
import { PelagoDepartmentMemoriesHubSection } from '../pelago-org/PelagoDepartmentMemoriesHubSection'
import { PelagoOrgPanel } from '../pelago-org/PelagoOrgPanel'
import { PelagoPipelinesPanel } from '../pelago-pipelines/PelagoPipelinesPanel'
import { usePelagoPipelinesData } from '../pelago-pipelines/use-pelago-pipelines-data'
import { PelagoTeamOrgDrawerTrigger } from '../pelago-org/PelagoTeamOrgDrawerTrigger'
import { PelagoTeamOrgSidebar } from '../pelago-org/PelagoTeamOrgSidebar'
import { RailPage, RailPageBody, RailPageScroll, RAIL_PAGE_GUTTER_X } from '../rail-page/RailPage'
import { RailPageToolbar } from '../rail-page/RailPageToolbar'
import { ZtcSharedBotHubCard } from '../settings/bots/ztc-shared/ZtcSharedBotHubCard'
import { ZtcEventsPanel } from '../ztc-events/ZtcEventsPanel'
import { PelagoBriefingFilterSlot } from './PelagoCardsFilterPopover'
import { PelagoDashboardPageHeader } from './PelagoDashboardPageHeader'
import { PelagoHomeBentoView } from './PelagoHomeBentoView'
import { PelagoHubIntegrationsPanel } from './PelagoHubIntegrationsPanel'
import { PelagoPlaybookGuideTab } from './PelagoPlaybookGuideTab'
import { PelagoSectionTabsBar } from './PelagoSectionTabsBar'
import { ZtcCardDrillDownView } from './ZtcCardDrillDownView'
import { openPelagoWelcomeWizard } from './pelago-onboarding-preferences'
import {
  readDashboardSectionScrollTop,
  writeDashboardSectionScrollTop
} from './pelago-dashboard-session-storage'
import { usePelagoDashboardState } from './use-pelago-dashboard-state'
import { usePelagoDashboardEscape } from './use-pelago-dashboard-escape'

export default function ZtcDashboardPage(): React.JSX.Element {
  const t = useTranslate()
  const isTopBarMounted = usePelagoTopBarMounted()
  const isCompanyDesk = usePelagoCompanyDeskMounted()
  const section = useAppStore((s) => s.ztcDashboardSection)
  const setSection = useAppStore((s) => s.setZtcDashboardSection)
  const sharedHubTab = useAppStore((s) => s.ztcSharedHubTab)
  const setSharedHubTab = useAppStore((s) => s.setZtcSharedHubTab)
  const integrationsSubTab = useAppStore((s) => s.ztcIntegrationsSubTab)
  const closePage = useAppStore((s) => s.closeZtcDashboardPage)
  const openModal = useAppStore((s) => s.openModal)
  const detailsFallback = t('ztc.cards.detailsFallback', 'Card Details')

  useEffect(() => {
    writePersistedZtcDashboardNavState({
      ztcDashboardSection: section,
      ztcSharedHubTab: sharedHubTab,
      ztcIntegrationsSubTab: integrationsSubTab
    })
  }, [integrationsSubTab, section, sharedHubTab])

  const state = usePelagoDashboardState(section)
  const {
    hosts,
    activeHost,
    activeTarget,
    hostOptions,
    hostOffline,
    isHome,
    isTeam,
    isPipelines,
    isEvents,
    isIntegrations,
    bots,
    cards,
    filteredCards,
    loading,
    eventsData,
    org,
    liveDrillDown,
    mcpSubPage,
    setMcpSubPage
  } = state
  const homePipelinesData = usePelagoPipelinesData({
    hostId: activeHost.hostId,
    target: activeTarget,
    enabled: isHome && !hostOffline && bots.length > 0
  })

  const handleDashboardEscape = useCallback(() => {
    if (isIntegrations && mcpSubPage && useAppStore.getState().ztcIntegrationsSubTab === 'mcp') {
      setMcpSubPage(null)
      return
    }
    setSection('cards')
  }, [isIntegrations, mcpSubPage, setMcpSubPage, setSection])

  usePelagoDashboardEscape({
    enabled: !isHome,
    suppressed: liveDrillDown !== null,
    onEscape: handleDashboardEscape
  })

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const scrollSectionKey =
    section === 'shared'
      ? `${activeHost.hostId}:${section}:${sharedHubTab}`
      : `${activeHost.hostId}:${section}`
  const scrollSectionKeyRef = useRef(scrollSectionKey)

  useLayoutEffect(() => {
    scrollSectionKeyRef.current = scrollSectionKey
    const el = scrollRef.current
    if (!el) {
      return
    }
    const targetScrollTop = readDashboardSectionScrollTop(scrollSectionKey)
    el.scrollTop = targetScrollTop
    const rafId = requestAnimationFrame(() => {
      if (scrollRef.current && scrollSectionKeyRef.current === scrollSectionKey) {
        scrollRef.current.scrollTop = targetScrollTop
      }
    })
    return () => cancelAnimationFrame(rafId)
  }, [scrollSectionKey])

  const openModelRegistry = () => {
    setSharedHubTab('models')
    setSection('shared')
  }

  const pageHeader = (
    <PelagoDashboardPageHeader
      isHome={isHome}
      isTeam={isTeam}
      isIntegrations={isIntegrations}
      isPipelines={section === 'pipelines'}
      cardCount={cards.length}
      filteredCardCount={filteredCards.length}
      activeHostId={activeHost.hostId}
      hostOptions={hostOptions}
      showOverview={state.showOverview}
      refreshBusy={
        (isHome && (loading || eventsData.loading)) || ((isHome || isTeam) && org.loading)
      }
      onSelectHost={state.handleSelectHost}
      onToggleOverview={() => state.setShowOverview((prev) => !prev)}
      onOpenTemplates={() => openModal('bot-templates')}
      onRefresh={() => {
        state.handleRefresh()
        if (isHome) {
          void homePipelinesData.refresh()
        }
      }}
      onClose={closePage}
    />
  )

  return (
    <RailPage>
      {!isTopBarMounted && !isTeam ? pageHeader : null}
      {isHome && cards.length > 0 ? (
        <PelagoBriefingFilterSlot
          inTopBar={isTopBarMounted}
          bots={bots}
          allTags={state.allTags}
          ownerFilter={state.effectiveOwnerFilter}
          tagFilter={state.effectiveTagFilter}
          search={state.search}
          totalCount={cards.length}
          filteredCount={filteredCards.length}
          onOwnerFilterChange={state.setOwnerFilter}
          onToggleTag={(tag) => state.setTagFilter((prev) => (prev === tag ? null : tag))}
          onSearchChange={state.setSearch}
          onReset={state.resetCardFilters}
        />
      ) : null}

      <RailPageBody className={isTeam && !isCompanyDesk ? 'flex-row' : undefined}>
        {isTeam && !isCompanyDesk ? (
          <PelagoTeamOrgSidebar
            key={activeHost.hostId}
            hostId={activeHost.hostId}
            target={activeTarget}
            bots={bots}
            orgState={org.state}
            onRefreshOrg={org.refresh}
            variant="embedded"
            onNavigateTeamSection={setSection}
          />
        ) : null}
        <div
          className={cn('flex min-h-0 min-w-0 flex-1 flex-col', isTeam && '@container/team-pane')}
        >
          {isTeam && !isTopBarMounted ? (
            <>
              {pageHeader}
              <RailPageToolbar
                start={
                  <div className="scrollbar-none min-w-0 flex-1 overflow-x-auto pr-2 [mask-image:linear-gradient(to_right,black_0,black_calc(100%-12px),transparent_100%)] @[38rem]/team-pane:pr-0 @[38rem]/team-pane:[mask-image:none]">
                    <PelagoSectionTabsBar
                      section={section}
                      pendingApprovalCount={state.pendingApprovalCount}
                      onSelectSection={setSection}
                    />
                  </div>
                }
                end={
                  <PelagoTeamOrgDrawerTrigger
                    hostId={activeHost.hostId}
                    target={activeTarget}
                    bots={bots}
                    orgState={org.state}
                    onRefreshOrg={org.refresh}
                    onNavigateTeamSection={setSection}
                  />
                }
              />
            </>
          ) : null}
          <RailPageScroll
            ref={scrollRef}
            onScroll={(event) =>
              writeDashboardSectionScrollTop(
                scrollSectionKeyRef.current,
                event.currentTarget.scrollTop
              )
            }
            className={cn(
              'scrollbar-sleek min-w-0 flex-1 overflow-y-auto',
              (isHome ||
                section === 'org' ||
                section === 'shared' ||
                isPipelines ||
                isEvents ||
                isIntegrations) &&
                'flex flex-col'
            )}
          >
            <div
              className={cn(
                'flex flex-col gap-3.5 py-4',
                section === 'org'
                  ? 'min-h-0 flex-1 gap-3 py-3'
                  : 'mx-auto w-full max-w-[min(108rem,100%)]',
                (isHome || section === 'shared' || isPipelines || isEvents || isIntegrations) &&
                  'min-h-full min-w-0 shrink-0 grow',
                RAIL_PAGE_GUTTER_X
              )}
            >
              {isHome ? (
                <PelagoHomeBentoView
                  hostId={activeHost.hostId}
                  target={activeTarget}
                  offline={hostOffline}
                  bots={bots}
                  botNameById={state.botNameById}
                  chiefBot={state.chiefBot}
                  orgState={org.state}
                  pendingApprovalCount={state.pendingApprovalCount}
                  activeRuleCount={state.activeRuleCount}
                  recentEventCount={eventsData.events.length}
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
                  pipelines={homePipelinesData.pipelines}
                  pipelineRuns={homePipelinesData.runs}
                  error={state.error}
                  removingDemo={state.removingDemo}
                  initialLoading={
                    (loading && cards.length === 0) || (org.loading && org.state === null)
                  }
                  refreshBusy={loading || eventsData.loading || org.loading}
                  onNavigateSection={setSection}
                  onOpenModelRegistry={openModelRegistry}
                  onOpenTemplates={() => openModal('bot-templates')}
                  onOpenFolder={() =>
                    openModal('add-repo', {
                      entryRequest: { id: Date.now(), hostId: activeHost.hostId, kind: 'open' }
                    })
                  }
                  onToggleOverview={() => state.setShowOverview((prev) => !prev)}
                  onRefreshAll={() => {
                    state.handleRefresh()
                    void homePipelinesData.refresh()
                  }}
                  onRefreshOrg={org.refresh}
                  onRefreshCards={state.refreshCards}
                  onRefreshPipelines={homePipelinesData.refresh}
                  onRemoveDemoCards={() => void state.removeDemoCards()}
                  onResetFilters={state.resetCardFilters}
                  onSelectDrillDown={state.setActiveDrillDown}
                />
              ) : section === 'org' ? (
                <PelagoOrgPanel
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
              ) : isPipelines ? (
                <PelagoPipelinesPanel
                  key={activeHost.hostId}
                  hostId={activeHost.hostId}
                  target={activeTarget}
                  bots={bots}
                  offline={hostOffline}
                />
              ) : isEvents ? (
                <ZtcEventsPanel
                  key={activeHost.hostId}
                  hostId={activeHost.hostId}
                  target={activeTarget}
                  bots={bots}
                  offline={hostOffline}
                />
              ) : isIntegrations ? (
                <PelagoHubIntegrationsPanel
                  key={activeHost.hostId}
                  hostId={activeHost.hostId}
                  target={activeTarget}
                  hasMultipleHosts={hosts.length > 1}
                  offline={hostOffline}
                  mcpSubPage={state.activeMcpSubPage}
                  onMcpSubPage={setMcpSubPage}
                />
              ) : section === 'shared' ? (
                <ZtcSharedBotHubCard
                  key={activeHost.hostId}
                  hostId={activeHost.hostId}
                  bots={bots}
                  target={activeTarget}
                  activeTab={sharedHubTab}
                  onTabChange={setSharedHubTab}
                  frameless={isTopBarMounted}
                  offline={hostOffline}
                  departmentMemoriesSlot={
                    <PelagoDepartmentMemoriesHubSection
                      hostId={activeHost.hostId}
                      target={activeTarget}
                      departments={org.state?.departments ?? []}
                      loading={org.loading}
                      error={org.error}
                      offline={hostOffline}
                      frame="card"
                      onOpenOrg={() => setSection('org')}
                    />
                  }
                />
              ) : (
                <PelagoPlaybookGuideTab
                  key={`guide:${activeHost.hostId}`}
                  hostId={activeHost.hostId}
                  target={activeTarget}
                  bots={bots}
                  departments={org.state?.departments ?? []}
                  orgReady={org.state !== null}
                  offline={hostOffline}
                  onNavigateSection={setSection}
                  onCardsChanged={state.refreshCards}
                  onEventsChanged={eventsData.refresh}
                  onOrgChanged={org.refresh}
                  onOpenWelcome={() => openPelagoWelcomeWizard(1, activeTarget)}
                />
              )}
            </div>
          </RailPageScroll>
        </div>
      </RailPageBody>

      <Sheet
        open={liveDrillDown !== null}
        onOpenChange={(o) => !o && state.setActiveDrillDown(null)}
      >
        <SheetContent side="right" className="w-full sm:max-w-[min(48rem,56vw)]">
          <SheetTitle className="sr-only">
            {liveDrillDown?.drillDown.title ?? detailsFallback}
          </SheetTitle>
          <SheetDescription className="sr-only">{detailsFallback}</SheetDescription>
          {liveDrillDown ? (
            <ZtcCardDrillDownView
              active={liveDrillDown}
              mode="sheet"
              hostId={activeHost.hostId}
              target={activeTarget}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </RailPage>
  )
}
