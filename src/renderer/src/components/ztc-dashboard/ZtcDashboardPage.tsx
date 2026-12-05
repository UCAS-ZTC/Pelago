// Pelago domain page router serving Home (Ask Chief + Needs-You Inbox + Live Cards), Team (Org/Shared/Playbooks), and Hub Events.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import { ZTC_CARD_SHARED_OWNER_ID } from '../../../../shared/ztc-cards/ztc-card-types'
import { RailPage, RailPageBody, RailPageScroll, RAIL_PAGE_GUTTER_X } from '../rail-page/RailPage'
import { RailPageToolbar } from '../rail-page/RailPageToolbar'
import { ZtcSharedBotHubCard } from '../settings/bots/ztc-shared/ZtcSharedBotHubCard'
import { ZtcEventsPanel } from '../ztc-events/ZtcEventsPanel'
import { useZtcEventsData } from '../ztc-events/ztc-events-client'
import { PelagoDepartmentEfficiencyCard } from '../pelago-org/PelagoDepartmentEfficiencyCard'
import { PelagoDepartmentMemoriesHubSection } from '../pelago-org/PelagoDepartmentMemoriesHubSection'
import { PelagoOrgPanel } from '../pelago-org/PelagoOrgPanel'
import { PelagoTeamOrgDrawerTrigger } from '../pelago-org/PelagoTeamOrgDrawerTrigger'
import { PelagoTeamOrgSidebar } from '../pelago-org/PelagoTeamOrgSidebar'
import { usePelagoOrgState } from '../pelago-org/pelago-org-client'
import { PelagoAskChiefBar } from './PelagoAskChiefBar'
import { PelagoCardsFilterToolbar } from './PelagoCardsFilterToolbar'
import { PelagoCardsSection } from './PelagoCardsSection'
import { PelagoDashboardPageHeader } from './PelagoDashboardPageHeader'
import { PelagoHubIntegrationsPanel } from './PelagoHubIntegrationsPanel'
import { PelagoNeedsYouInbox } from './PelagoNeedsYouInbox'
import { PelagoPlaybookGuideTab } from './PelagoPlaybookGuideTab'
import { PelagoQuickStartStrip } from './PelagoQuickStartStrip'
import { PelagoSectionTabsBar } from './PelagoSectionTabsBar'
import { PelagoSystemStatusStrip } from './PelagoSystemStatusStrip'
import { openPelagoWelcomeWizard } from './pelago-onboarding-preferences'
import type { McpServerSubPage } from '../settings/mcp-servers/mcp-server-sub-page'
import { filterPelagoCards, resolveLivePelagoDrillDown } from './pelago-dashboard-card-filter'
import { usePelagoDashboardEscape } from './use-pelago-dashboard-escape'
import { usePelagoHostSelection } from './use-pelago-host-selection'
import { ZtcCardDrillDownView, type ActiveDrillDown } from './ZtcCardDrillDownView'
import { buildZtcDemoCardPayload } from './ztc-sample-card'
import { upsertZtcCard, useZtcCards } from './ztc-cards-client'

export default function ZtcDashboardPage(): React.JSX.Element {
  const t = useTranslate()
  const allBots = useBots(true)
  const { hosts, activeHost, activeTarget, hostOptions, setSelectedHostId } =
    usePelagoHostSelection()
  const hostOffline = useBotHostOffline(activeHost.hostId)
  const section = useAppStore((s) => s.ztcDashboardSection)
  const setSection = useAppStore((s) => s.setZtcDashboardSection)
  const sharedHubTab = useAppStore((s) => s.ztcSharedHubTab)
  const setSharedHubTab = useAppStore((s) => s.setZtcSharedHubTab)
  const closePage = useAppStore((s) => s.closeZtcDashboardPage)
  const openModal = useAppStore((s) => s.openModal)
  const activeHostIdRef = useRef(activeHost.hostId)
  useLayoutEffect(() => {
    activeHostIdRef.current = activeHost.hostId
  }, [activeHost.hostId])

  const isHome = section === 'cards'
  const isTeam = section === 'org' || section === 'shared' || section === 'guide'
  const isEvents = section === 'events'
  const isIntegrations = section === 'integrations'

  const bots = useMemo(
    () => allBots.filter((bot) => bot.hostId === activeHost.hostId),
    [activeHost.hostId, allBots]
  )
  const { cards, loading, error, refresh } = useZtcCards({
    hostId: activeHost.hostId,
    target: activeTarget,
    enabled: isHome
  })
  const eventsData = useZtcEventsData({
    hostId: activeHost.hostId,
    target: activeTarget,
    enabled: isHome
  })
  const org = usePelagoOrgState({
    hostId: activeHost.hostId,
    target: activeTarget,
    enabled: isHome || isTeam
  })

  const pendingApprovalCount = org.state?.pendingProposals.length ?? 0
  const chiefBot = useMemo(() => findChiefBot(bots, { activeOnly: true }), [bots])
  const [ownerFilter, setOwnerFilter] = useState<string>('all')
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [showOverview, setShowOverview] = useState(false)
  const [activeDrillDown, setActiveDrillDown] = useState<ActiveDrillDown | null>(null)
  const [seedingDemo, setSeedingDemo] = useState(false)
  const [inboxRefreshSeq, setInboxRefreshSeq] = useState(0)
  const [mcpSubPage, setMcpSubPage] = useState<McpServerSubPage | null>(null)
  const activeMcpSubPage = isIntegrations ? mcpSubPage : null

  const botNameById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots])
  const activeRuleCount = useMemo(
    () => eventsData.rules.filter((r) => r.enabled && !r.circuitBroken).length,
    [eventsData.rules]
  )
  const allTags = useMemo(
    () => [...new Set(cards.flatMap((c) => c.tags))].toSorted((a, b) => a.localeCompare(b)),
    [cards]
  )

  const effectiveOwnerFilter =
    ownerFilter === 'all' ||
    ownerFilter === ZTC_CARD_SHARED_OWNER_ID ||
    botNameById.has(ownerFilter)
      ? ownerFilter
      : 'all'
  const effectiveTagFilter = tagFilter && allTags.includes(tagFilter) ? tagFilter : null

  const filteredCards = useMemo(
    () => filterPelagoCards(cards, effectiveOwnerFilter, effectiveTagFilter, search),
    [cards, effectiveOwnerFilter, effectiveTagFilter, search]
  )
  const liveDrillDown = useMemo(
    () => resolveLivePelagoDrillDown(activeDrillDown, cards),
    [activeDrillDown, cards]
  )

  const handleDashboardEscape = useCallback(() => {
    if (isIntegrations && mcpSubPage) {
      setMcpSubPage(null)
      return
    }
    setSection('cards')
  }, [isIntegrations, mcpSubPage, setSection])

  usePelagoDashboardEscape({
    enabled: !isHome,
    suppressed: liveDrillDown !== null,
    onEscape: handleDashboardEscape
  })

  const handleSelectHost = (hostId: string) => {
    setSelectedHostId(hostId as ExecutionHostId)
    setOwnerFilter('all')
    setTagFilter(null)
    setSearch('')
    setShowOverview(false)
    setActiveDrillDown(null)
    setMcpSubPage(null)
  }

  const seedDemoCard = async () => {
    const hostIdAtCall = activeHost.hostId
    setSeedingDemo(true)
    const fallbackErr = t('ztc.commandCenter.loadDemoFailed', 'Failed to load demo card.')
    await runWithFinally(
      async () => {
        try {
          await upsertZtcCard(buildZtcDemoCardPayload(t), activeTarget)
          if (activeHostIdRef.current === hostIdAtCall) {
            await refresh()
          }
        } catch (err) {
          toast.error(err instanceof Error ? err.message : fallbackErr)
        }
      },
      () => setSeedingDemo(false)
    )
  }

  const handleRefresh = () => {
    if (isHome) {
      void Promise.all([refresh(), eventsData.refresh(), org.refresh()])
      setInboxRefreshSeq((n) => n + 1)
    } else if (isTeam) {
      void org.refresh()
    }
  }

  const pageHeader = (
    <PelagoDashboardPageHeader
      isHome={isHome}
      isTeam={isTeam}
      isIntegrations={isIntegrations}
      cardCount={cards.length}
      filteredCardCount={filteredCards.length}
      activeHostId={activeHost.hostId}
      hostOptions={hostOptions}
      showOverview={showOverview}
      seedingDemo={seedingDemo}
      refreshBusy={
        (isHome && (loading || eventsData.loading)) || ((isHome || isTeam) && org.loading)
      }
      onSelectHost={handleSelectHost}
      onToggleOverview={() => setShowOverview((prev) => !prev)}
      onSeedDemo={() => void seedDemoCard()}
      onOpenTemplates={() => openModal('bot-templates')}
      onRefresh={handleRefresh}
      onClose={closePage}
    />
  )

  return (
    <RailPage>
      {!isTeam ? pageHeader : null}
      {isHome && cards.length > 0 ? (
        <PelagoCardsFilterToolbar
          bots={bots}
          allTags={allTags}
          ownerFilter={effectiveOwnerFilter}
          tagFilter={effectiveTagFilter}
          search={search}
          onOwnerFilterChange={setOwnerFilter}
          onToggleTag={(tag) => setTagFilter((prev) => (prev === tag ? null : tag))}
          onSearchChange={setSearch}
        />
      ) : null}

      <RailPageBody className={isTeam ? 'flex-row' : undefined}>
        {isTeam ? (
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
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {isTeam ? (
            <>
              {pageHeader}
              <RailPageToolbar
                start={
                  <div className="scrollbar-none min-w-0 overflow-x-auto">
                    <PelagoSectionTabsBar
                      section={section}
                      pendingApprovalCount={pendingApprovalCount}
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
            containerGutter
            className="scrollbar-sleek min-w-0 flex-1 overflow-y-auto"
          >
            <div className={cn('flex flex-col gap-3.5 py-4', RAIL_PAGE_GUTTER_X)}>
              {isHome ? (
                <>
                  <PelagoAskChiefBar
                    key={`chief:${activeHost.hostId}`}
                    hostId={activeHost.hostId}
                    chiefBot={chiefBot}
                    target={activeTarget}
                    onNavigateSection={setSection}
                    onDispatched={org.refresh}
                  />
                  <PelagoNeedsYouInbox
                    key={`inbox:${activeHost.hostId}`}
                    hostId={activeHost.hostId}
                    bots={bots}
                    orgState={org.state}
                    target={activeTarget}
                    refreshSeq={inboxRefreshSeq}
                    onNavigateSection={setSection}
                    onRefreshOrg={org.refresh}
                  />
                  <PelagoSystemStatusStrip
                    key={`status:${activeHost.hostId}`}
                    hostId={activeHost.hostId}
                    target={activeTarget}
                    botCount={bots.length}
                    chiefName={chiefBot?.name ?? null}
                    pendingApprovalCount={pendingApprovalCount}
                    activeRuleCount={activeRuleCount}
                    recentEventCount={eventsData.events.length}
                    onNavigateSection={setSection}
                    onOpenWelcome={() => openPelagoWelcomeWizard(1, activeTarget)}
                  />
                  <PelagoQuickStartStrip
                    hostId={activeHost.hostId}
                    hasChief={chiefBot !== null}
                    hasCards={cards.length > 0}
                    hasActiveRule={activeRuleCount > 0}
                    seedingDemo={seedingDemo}
                    onOpenChiefSetup={() => openPelagoWelcomeWizard(2, activeTarget)}
                    onSeedDemoCard={() => void seedDemoCard()}
                    onNavigateSection={setSection}
                  />
                  {(org.state?.delegations.some((d) => d.status !== 'canceled') ||
                    (showOverview && (org.state?.departments?.length ?? 0) > 0)) &&
                  org.state ? (
                    <PelagoDepartmentEfficiencyCard
                      hostId={activeHost.hostId}
                      departments={org.state.departments ?? []}
                      bots={bots}
                      delegations={org.state.delegations}
                      onOpenOrgChart={() => setSection('org')}
                    />
                  ) : null}
                  <PelagoCardsSection
                    hostId={activeHost.hostId}
                    target={activeTarget}
                    botNameById={botNameById}
                    ownerFilter={effectiveOwnerFilter}
                    showOverview={showOverview}
                    cards={cards}
                    filteredCards={filteredCards}
                    error={error}
                    seedingDemo={seedingDemo}
                    onNavigateSection={setSection}
                    onRefreshCards={refresh}
                    onSeedDemo={() => void seedDemoCard()}
                    onSelectDrillDown={setActiveDrillDown}
                  />
                </>
              ) : section === 'org' ? (
                <PelagoOrgPanel
                  key={activeHost.hostId}
                  hostId={activeHost.hostId}
                  target={activeTarget}
                  bots={bots}
                  state={org.state}
                  loading={org.loading}
                  error={org.error}
                  onRefresh={org.refresh}
                />
              ) : isEvents ? (
                <ZtcEventsPanel hostId={activeHost.hostId} target={activeTarget} bots={bots} />
              ) : isIntegrations ? (
                <PelagoHubIntegrationsPanel
                  key={activeHost.hostId}
                  target={activeTarget}
                  hasMultipleHosts={hosts.length > 1}
                  mcpSubPage={activeMcpSubPage}
                  onMcpSubPage={setMcpSubPage}
                />
              ) : section === 'shared' ? (
                <ZtcSharedBotHubCard
                  key={activeHost.hostId}
                  target={activeTarget}
                  activeTab={sharedHubTab}
                  onTabChange={setSharedHubTab}
                  offline={hostOffline}
                  departmentMemoriesSlot={
                    <PelagoDepartmentMemoriesHubSection
                      hostId={activeHost.hostId}
                      target={activeTarget}
                      departments={org.state?.departments ?? []}
                      loading={org.loading}
                      error={org.error}
                      offline={hostOffline}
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
                  onCardsChanged={refresh}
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
        onOpenChange={(open) => !open && setActiveDrillDown(null)}
      >
        <SheetContent side="right">
          <SheetTitle className="sr-only">
            {liveDrillDown?.drillDown.title ?? t('ztc.cards.detailsFallback', 'Card Details')}
          </SheetTitle>
          <SheetDescription className="sr-only">
            {t('ztc.cards.detailsFallback', 'Card Details')}
          </SheetDescription>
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
