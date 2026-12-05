// Pelago domain page router serving Home (Ask Chief + Needs-You Inbox + Live Cards), Team (Org/Shared/Playbooks), and Hub Events.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import { ZTC_CARD_SHARED_OWNER_ID } from '../../../../shared/ztc-cards/ztc-card-types'
import { HostCombobox } from '../host-picker/HostCombobox'
import { RailPage, RailPageBody, RailPageScroll, RAIL_PAGE_GUTTER_X } from '../rail-page/RailPage'
import { RailPageHeader, RailPageRefreshButton } from '../rail-page/RailPageHeader'
import { RailPageToolbar } from '../rail-page/RailPageToolbar'
import { ZtcSharedBotHubCard } from '../settings/bots/ztc-shared/ZtcSharedBotHubCard'
import { ZtcEventsPanel } from '../ztc-events/ZtcEventsPanel'
import { useZtcEventsData } from '../ztc-events/ztc-events-client'
import { PelagoOrgPanel } from '../pelago-org/PelagoOrgPanel'
import { PelagoTeamOrgDrawerTrigger } from '../pelago-org/PelagoTeamOrgDrawerTrigger'
import { PelagoTeamOrgSidebar } from '../pelago-org/PelagoTeamOrgSidebar'
import { usePelagoOrgState } from '../pelago-org/pelago-org-client'
import { PelagoAskChiefBar } from './PelagoAskChiefBar'
import { PelagoCardsFilterToolbar } from './PelagoCardsFilterToolbar'
import { PelagoCardsSection } from './PelagoCardsSection'
import { PelagoNeedsYouInbox } from './PelagoNeedsYouInbox'
import { PelagoPlaybookGuideTab } from './PelagoPlaybookGuideTab'
import { PelagoSectionTabsBar } from './PelagoSectionTabsBar'
import { PelagoSystemStatusStrip } from './PelagoSystemStatusStrip'
import { PelagoWelcomeDialog } from './PelagoWelcomeDialog'
import { usePelagoHostSelection } from './use-pelago-host-selection'
import { ZtcCardDrillDownView, type ActiveDrillDown } from './ZtcCardDrillDownView'
import { buildZtcDemoCardPayload } from './ztc-sample-card'
import { upsertZtcCard, useZtcCards } from './ztc-cards-client'

export default function ZtcDashboardPage(): React.JSX.Element {
  const t = useTranslate()
  const allBots = useBots(true)
  const { hosts, activeHost, activeTarget, hostOptions, setSelectedHostId } =
    usePelagoHostSelection()
  const section = useAppStore((s) => s.ztcDashboardSection)
  const setSection = useAppStore((s) => s.setZtcDashboardSection)
  const closePage = useAppStore((s) => s.closeZtcDashboardPage)
  const openModal = useAppStore((s) => s.openModal)
  const activeHostIdRef = useRef(activeHost.hostId)
  useLayoutEffect(() => {
    activeHostIdRef.current = activeHost.hostId
  }, [activeHost.hostId])

  const isHome = section === 'cards'
  const isTeam = section === 'org' || section === 'shared' || section === 'guide'
  const isEvents = section === 'events'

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
  const [welcomeOpen, setWelcomeOpen] = useState(false)
  const [inboxRefreshSeq, setInboxRefreshSeq] = useState(0)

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

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase()
    return cards.filter((card) => {
      if (effectiveOwnerFilter !== 'all' && card.ownerBotId !== effectiveOwnerFilter) {
        return false
      }
      if (effectiveTagFilter && !card.tags.includes(effectiveTagFilter)) {
        return false
      }
      if (!q) {
        return true
      }
      return (
        card.title.toLowerCase().includes(q) ||
        (card.subtitle ?? '').toLowerCase().includes(q) ||
        card.cardId.toLowerCase().includes(q) ||
        card.tags.some((tag) => tag.toLowerCase().includes(q))
      )
    })
  }, [cards, effectiveOwnerFilter, effectiveTagFilter, search])

  const liveDrillDown = useMemo<ActiveDrillDown | null>(() => {
    if (!activeDrillDown) {
      return null
    }
    if (
      activeDrillDown.card.cardId === 'live-tasks' ||
      activeDrillDown.card.cardId === 'pelago-system-pulse'
    ) {
      return activeDrillDown
    }
    const matching = cards.find(
      (entry) =>
        entry.ownerBotId === activeDrillDown.card.ownerBotId &&
        entry.cardId === activeDrillDown.card.cardId
    )
    return matching ? { card: matching, drillDown: activeDrillDown.drillDown } : null
  }, [activeDrillDown, cards])

  useEffect(() => {
    if (isHome) {
      return undefined
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || welcomeOpen || liveDrillDown) {
        return
      }
      const targetEl = event.target
      if (
        targetEl instanceof HTMLElement &&
        targetEl.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')
      ) {
        return
      }
      setSection('cards')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isHome, liveDrillDown, setSection, welcomeOpen])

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

  return (
    <RailPage>
      <RailPageHeader
        title={
          isHome
            ? t('ztc.home.title', 'Pelago Home')
            : isTeam
              ? t('ztc.team.title', 'Bot Team & Governance')
              : t('ztc.hub.eventsTitle', 'Events & Local Webhook')
        }
        count={isHome && cards.length > 0 ? filteredCards.length : undefined}
        close={{
          label: t('ztc.commandCenter.close', 'Close Command Center'),
          tooltip: t('ztc.commandCenter.close', 'Close Command Center'),
          onClose: closePage
        }}
        actions={
          <div className="flex items-center gap-1.5">
            {hosts.length > 1 ? (
              <HostCombobox
                value={activeHost.hostId}
                options={hostOptions}
                size="xs"
                className="w-40"
                ariaLabel={t('ztc.commandCenter.hostPickerAria', 'Select execution host')}
                onChange={(hostId) => {
                  setSelectedHostId(hostId as ExecutionHostId)
                  setOwnerFilter('all')
                  setTagFilter(null)
                  setSearch('')
                  setShowOverview(false)
                  setActiveDrillDown(null)
                }}
              />
            ) : null}
            {isHome ? (
              <>
                <Button
                  size="toolbar"
                  variant={showOverview ? 'secondary' : 'outline'}
                  onClick={() => setShowOverview((prev) => !prev)}
                >
                  {t('ztc.commandCenter.tasksAndRoutines', 'Tasks & Routines')}
                </Button>
                {cards.length === 0 ? (
                  <Button
                    size="toolbar"
                    variant="outline"
                    disabled={seedingDemo}
                    onClick={() => void seedDemoCard()}
                  >
                    <Sparkles className="size-3.5" />
                    <span>{t('ztc.commandCenter.loadDemoCard', 'Load Demo Card')}</span>
                  </Button>
                ) : null}
              </>
            ) : null}
            {isTeam ? (
              <Button size="toolbar" variant="outline" onClick={() => openModal('bot-templates')}>
                <Sparkles className="size-3.5" />
                <span>{t('ztc.home.askChief.browseTemplates', 'Bot Templates')}</span>
              </Button>
            ) : null}
            <RailPageRefreshButton
              label={t('ztc.commandCenter.refresh', 'Refresh dashboard')}
              busy={
                (isHome && (loading || eventsData.loading)) || ((isHome || isTeam) && org.loading)
              }
              onRefresh={handleRefresh}
            />
          </div>
        }
      />

      {isTeam ? (
        <RailPageToolbar
          start={
            <PelagoSectionTabsBar
              section={section}
              pendingApprovalCount={pendingApprovalCount}
              onSelectSection={setSection}
            />
          }
          end={
            <PelagoTeamOrgDrawerTrigger
              hostId={activeHost.hostId}
              bots={bots}
              onNavigateTeamSection={setSection}
            />
          }
        />
      ) : null}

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
            bots={bots}
            variant="embedded"
            onNavigateTeamSection={setSection}
          />
        ) : null}
        <RailPageScroll containerGutter className="scrollbar-sleek min-w-0 flex-1 overflow-y-auto">
          <div className={cn('flex flex-col gap-3.5 py-4', RAIL_PAGE_GUTTER_X)}>
            {isHome ? (
              <>
                <PelagoAskChiefBar
                  key={`chief:${activeHost.hostId}`}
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
                  target={activeTarget}
                  botCount={bots.length}
                  chiefName={chiefBot?.name ?? null}
                  pendingApprovalCount={pendingApprovalCount}
                  activeRuleCount={activeRuleCount}
                  recentEventCount={eventsData.events.length}
                  onNavigateSection={setSection}
                  onOpenWelcome={() => setWelcomeOpen(true)}
                />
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
                target={activeTarget}
                bots={bots}
                state={org.state}
                loading={org.loading}
                error={org.error}
                onRefresh={org.refresh}
              />
            ) : isEvents ? (
              <ZtcEventsPanel hostId={activeHost.hostId} target={activeTarget} bots={bots} />
            ) : section === 'shared' ? (
              <ZtcSharedBotHubCard key={activeHost.hostId} target={activeTarget} />
            ) : (
              <PelagoPlaybookGuideTab
                target={activeTarget}
                bots={bots}
                onNavigateSection={setSection}
                onCardsChanged={refresh}
                onEventsChanged={eventsData.refresh}
                onOpenWelcome={() => setWelcomeOpen(true)}
              />
            )}
          </div>
        </RailPageScroll>
      </RailPageBody>

      <Sheet
        open={liveDrillDown !== null}
        onOpenChange={(open) => {
          if (!open) {
            setActiveDrillDown(null)
          }
        }}
      >
        <SheetContent side="right">
          <SheetTitle className="sr-only">
            {liveDrillDown?.drillDown.title ?? t('ztc.cards.detailsFallback', 'Card Details')}
          </SheetTitle>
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

      <PelagoWelcomeDialog open={welcomeOpen} target={activeTarget} onOpenChange={setWelcomeOpen} />
    </RailPage>
  )
}
