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
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import { ZTC_CARD_SHARED_OWNER_ID } from '../../../../shared/ztc-cards/ztc-card-types'
import { RailPage, RailPageBody, RailPageScroll, RAIL_PAGE_GUTTER_X } from '../rail-page/RailPage'
import { RailPageToolbar } from '../rail-page/RailPageToolbar'
import { ZtcSharedBotHubCard } from '../settings/bots/ztc-shared/ZtcSharedBotHubCard'
import { ZtcEventsPanel } from '../ztc-events/ZtcEventsPanel'
import { useZtcEventsData } from '../ztc-events/ztc-events-client'
import { PelagoDepartmentMemoriesHubSection } from '../pelago-org/PelagoDepartmentMemoriesHubSection'
import { PelagoOrgPanel } from '../pelago-org/PelagoOrgPanel'
import { PelagoTeamOrgDrawerTrigger } from '../pelago-org/PelagoTeamOrgDrawerTrigger'
import { PelagoTeamOrgSidebar } from '../pelago-org/PelagoTeamOrgSidebar'
import { usePelagoOrgState } from '../pelago-org/pelago-org-client'
import { PelagoBriefingFilterSlot } from './PelagoCardsFilterPopover'
import { PelagoDashboardPageHeader } from './PelagoDashboardPageHeader'
import { PelagoHomeBentoView } from './PelagoHomeBentoView'
import { PelagoHubIntegrationsPanel } from './PelagoHubIntegrationsPanel'
import { PelagoPlaybookGuideTab } from './PelagoPlaybookGuideTab'
import { PelagoSectionTabsBar } from './PelagoSectionTabsBar'
import { openPelagoWelcomeWizard } from './pelago-onboarding-preferences'
import type { McpServerSubPage } from '../settings/mcp-servers/mcp-server-sub-page'
import { filterPelagoCards, resolveLivePelagoDrillDown } from './pelago-dashboard-card-filter'
import { usePelagoDashboardEscape } from './use-pelago-dashboard-escape'
import { usePelagoHostSelection } from './use-pelago-host-selection'
import { usePelagoTopBarMounted } from '@/pelago-shell/pelago-topbar-context'
import { LEGACY_DEMO_CARD_ID } from './PelagoCardsSection'
import { ZtcCardDrillDownView, type ActiveDrillDown } from './ZtcCardDrillDownView'
import { removeZtcCard, useZtcCards } from './ztc-cards-client'

export default function ZtcDashboardPage(): React.JSX.Element {
  const t = useTranslate()
  const isCompanyDesk = usePelagoTopBarMounted()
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
  const detailsFallback = t('ztc.cards.detailsFallback', 'Card Details')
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
    enabled: isHome && !hostOffline
  })
  const eventsData = useZtcEventsData({
    hostId: activeHost.hostId,
    target: activeTarget,
    enabled: isHome && !hostOffline
  })
  const org = usePelagoOrgState({
    hostId: activeHost.hostId,
    target: activeTarget,
    enabled: (isHome || isTeam) && !hostOffline
  })

  const pendingApprovalCount = org.state?.pendingProposals.length ?? 0
  const chiefBot = useMemo(() => findChiefBot(bots, { activeOnly: true }), [bots])
  const [ownerFilter, setOwnerFilter] = useState<string>('all')
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [showOverview, setShowOverview] = useState(false)
  const [activeDrillDown, setActiveDrillDown] = useState<ActiveDrillDown | null>(null)
  const [removingDemoHostId, setRemovingDemoHostId] = useState<string | null>(null)
  const removingDemo = removingDemoHostId === activeHost.hostId
  const [inboxRefreshSeq, setInboxRefreshSeq] = useState(0)
  const [mcpSubPage, setMcpSubPage] = useState<McpServerSubPage | null>(null)
  const [prevHostId, setPrevHostId] = useState(activeHost.hostId)
  const resetCardFilters = () => {
    setOwnerFilter('all')
    setTagFilter(null)
    setSearch('')
  }
  if (prevHostId !== activeHost.hostId) {
    setPrevHostId(activeHost.hostId)
    resetCardFilters()
    setShowOverview(false)
    setActiveDrillDown(null)
    setMcpSubPage(null)
  }
  const activeMcpSubPage = isIntegrations ? mcpSubPage : null

  const botNameById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots])
  const activeRuleCount = eventsData.rules.filter((r) => r.enabled && !r.circuitBroken).length
  const allTags = [...new Set(cards.flatMap((c) => c.tags))].toSorted((a, b) => a.localeCompare(b))

  const effectiveOwnerFilter =
    ownerFilter === 'all' ||
    ownerFilter === ZTC_CARD_SHARED_OWNER_ID ||
    botNameById.has(ownerFilter)
      ? ownerFilter
      : 'all'
  const effectiveTagFilter = tagFilter && allTags.includes(tagFilter) ? tagFilter : null
  const filteredCards = filterPelagoCards(cards, effectiveOwnerFilter, effectiveTagFilter, search)
  const liveDrillDown = resolveLivePelagoDrillDown(activeDrillDown, cards)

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

  const openModelRegistry = () => {
    setSharedHubTab('models')
    setSection('shared')
  }
  const handleSelectHost = (hostId: string) => {
    const matched = hosts.find((entry) => entry.hostId === hostId)
    if (matched) {
      setSelectedHostId(matched.hostId)
    }
  }

  const removeDemoCards = async () => {
    if (loading || removingDemoHostId !== null) {
      return
    }
    const demoCards = cards.filter((card) => card.cardId === LEGACY_DEMO_CARD_ID)
    if (demoCards.length === 0) {
      return
    }
    const hostIdAtCall = activeHost.hostId
    const targetAtCall = activeTarget
    setRemovingDemoHostId(hostIdAtCall)
    const fallbackErr = t('pelago.home.removeLegacyDemoFailed', 'Failed to remove sample card.')
    let removedAny = false
    await runWithFinally(
      async () => {
        try {
          for (const card of demoCards) {
            if (activeHostIdRef.current !== hostIdAtCall) {
              break
            }
            await removeZtcCard({ cardId: card.cardId, ownerBotId: card.ownerBotId }, targetAtCall)
            removedAny = true
          }
          if (activeHostIdRef.current === hostIdAtCall && removedAny) {
            await refresh()
            toast.success(t('pelago.home.removeLegacyDemoDone', 'Removed legacy sample card.'))
          }
        } catch (err) {
          if (activeHostIdRef.current === hostIdAtCall) {
            if (removedAny) {
              await refresh()
            }
            toast.error(err instanceof Error ? err.message : fallbackErr)
          }
        }
      },
      () => setRemovingDemoHostId((cur) => (cur === hostIdAtCall ? null : cur))
    )
  }

  const handleRefresh = () => {
    if (isHome) {
      void Promise.all([refresh(), eventsData.refresh(), org.refresh()])
      setInboxRefreshSeq((n) => n + 1)
    } else if (isTeam) {
      void org.refresh()
      setInboxRefreshSeq((n) => n + 1)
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
      refreshBusy={
        (isHome && (loading || eventsData.loading)) || ((isHome || isTeam) && org.loading)
      }
      onSelectHost={handleSelectHost}
      onToggleOverview={() => setShowOverview((prev) => !prev)}
      onOpenTemplates={() => openModal('bot-templates')}
      onRefresh={handleRefresh}
      onClose={closePage}
    />
  )

  return (
    <RailPage>
      {!isCompanyDesk && !isTeam ? pageHeader : null}
      {isHome && cards.length > 0 ? (
        <PelagoBriefingFilterSlot
          inTopBar={isCompanyDesk}
          bots={bots}
          allTags={allTags}
          ownerFilter={effectiveOwnerFilter}
          tagFilter={effectiveTagFilter}
          search={search}
          totalCount={cards.length}
          filteredCount={filteredCards.length}
          onOwnerFilterChange={setOwnerFilter}
          onToggleTag={(tag) => setTagFilter((prev) => (prev === tag ? null : tag))}
          onSearchChange={setSearch}
          onReset={resetCardFilters}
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
          {isTeam && !isCompanyDesk ? (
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
                <PelagoHomeBentoView
                  hostId={activeHost.hostId}
                  target={activeTarget}
                  offline={hostOffline}
                  bots={bots}
                  botNameById={botNameById}
                  chiefBot={chiefBot}
                  orgState={org.state}
                  pendingApprovalCount={pendingApprovalCount}
                  activeRuleCount={activeRuleCount}
                  recentEventCount={eventsData.events.length}
                  inboxRefreshSeq={inboxRefreshSeq}
                  ownerFilter={effectiveOwnerFilter}
                  showOverview={showOverview}
                  cards={cards}
                  filteredCards={filteredCards}
                  error={error}
                  removingDemo={removingDemo}
                  initialLoading={
                    (loading && cards.length === 0) || (org.loading && org.state === null)
                  }
                  refreshBusy={loading || eventsData.loading || org.loading}
                  onNavigateSection={setSection}
                  onOpenModelRegistry={openModelRegistry}
                  onOpenTemplates={() => openModal('bot-templates')}
                  onOpenFolder={() =>
                    openModal('add-repo', {
                      entryRequest: { hostId: activeHost.hostId, kind: 'pick' }
                    })
                  }
                  onToggleOverview={() => setShowOverview((prev) => !prev)}
                  onRefreshAll={handleRefresh}
                  onRefreshOrg={org.refresh}
                  onRefreshCards={refresh}
                  onRemoveDemoCards={() => void removeDemoCards()}
                  onSelectDrillDown={setActiveDrillDown}
                />
              ) : section === 'org' ? (
                <PelagoOrgPanel
                  key={activeHost.hostId}
                  hostId={activeHost.hostId}
                  target={activeTarget}
                  refreshSeq={inboxRefreshSeq}
                  bots={bots}
                  state={org.state}
                  loading={org.loading}
                  error={org.error}
                  onRefresh={org.refresh}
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
                  target={activeTarget}
                  hasMultipleHosts={hosts.length > 1}
                  mcpSubPage={activeMcpSubPage}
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
                  frameless={isCompanyDesk}
                  offline={hostOffline}
                  departmentMemoriesSlot={
                    <PelagoDepartmentMemoriesHubSection
                      hostId={activeHost.hostId}
                      target={activeTarget}
                      departments={org.state?.departments ?? []}
                      loading={org.loading}
                      error={org.error}
                      offline={hostOffline}
                      frame={isCompanyDesk ? 'card' : 'bare'}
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

      <Sheet open={liveDrillDown !== null} onOpenChange={(o) => !o && setActiveDrillDown(null)}>
        <SheetContent side="right">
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
