// Top-level Pelago 5-in-1 Command Center: Cards & Pulse, Org & Governance, Event Rules & Stream, Shared Hub, and Playbooks.
import { useMemo, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { listBotHosts, ownBotHost } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import { getTranslatedExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import { useAppStore } from '@/store/index'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { getHostSettingOverride } from '../../../../shared/execution-host/host-setting-overrides'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import { ZTC_CARD_SHARED_OWNER_ID } from '../../../../shared/ztc-cards/ztc-card-types'
import { HostCombobox, type HostComboboxOption } from '../host-picker/HostCombobox'
import { RailPage, RailPageBody, RailPageScroll, RAIL_PAGE_GUTTER_X } from '../rail-page/RailPage'
import { RailPageHeader, RailPageRefreshButton } from '../rail-page/RailPageHeader'
import { RailPageSearch } from '../rail-page/RailPageSearch'
import { RailPageToolbar } from '../rail-page/RailPageToolbar'
import { ZtcSharedBotHubCard } from '../settings/bots/ztc-shared/ZtcSharedBotHubCard'
import { useStableMcpTarget } from '../settings/mcp-servers/use-mcp-servers'
import { ZtcEventsPanel } from '../ztc-events/ZtcEventsPanel'
import { useZtcEventsData } from '../ztc-events/ztc-events-client'
import { PelagoOrgPanel } from '../pelago-org/PelagoOrgPanel'
import { usePelagoOrgState } from '../pelago-org/pelago-org-client'
import { PelagoCardsSection } from './PelagoCardsSection'
import { PelagoPlaybookGuideTab } from './PelagoPlaybookGuideTab'
import { PelagoReadinessBar } from './PelagoReadinessBar'
import { PelagoSectionTabsBar } from './PelagoSectionTabsBar'
import { PelagoWelcomeDialog } from './PelagoWelcomeDialog'
import { ZtcCardDrillDownView, type ActiveDrillDown } from './ZtcCardDrillDownView'
import { buildZtcDemoCardPayload } from './ztc-sample-card'
import { upsertZtcCard, useZtcCards } from './ztc-cards-client'

export default function ZtcDashboardPage(): React.JSX.Element {
  const t = useTranslate()
  const allBots = useBots(true)
  const hosts = listBotHosts()
  const section = useAppStore((s) => s.ztcDashboardSection)
  const setSection = useAppStore((s) => s.setZtcDashboardSection)
  const closePage = useAppStore((s) => s.closeZtcDashboardPage)
  const settings = useAppStore((s) => s.settings)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const [selectedHostId, setSelectedHostId] = useState<ExecutionHostId>(() => ownBotHost().hostId)
  const activeHost = useMemo(
    () => hosts.find((entry) => entry.hostId === selectedHostId) ?? hosts[0] ?? ownBotHost(),
    [hosts, selectedHostId]
  )
  const activeTarget = useStableMcpTarget(activeHost.target)
  const hostOptions = useMemo<HostComboboxOption[]>(
    () =>
      hosts.map((host) => {
        const override = getHostSettingOverride(settings, host.hostId, 'displayLabel')
        const parsed = parseExecutionHostId(host.hostId)
        const envName =
          parsed?.kind === 'runtime'
            ? runtimeEnvironments?.find((env) => env.id === parsed.environmentId)?.name.trim()
            : undefined
        return {
          id: host.hostId,
          label: override || envName || getTranslatedExecutionHostLabel(host.hostId, t)
        }
      }),
    [hosts, runtimeEnvironments, settings, t]
  )

  const bots = useMemo(
    () => allBots.filter((bot) => bot.hostId === activeHost.hostId),
    [activeHost.hostId, allBots]
  )
  const { cards, loading, error, refresh } = useZtcCards({
    hostId: activeHost.hostId,
    target: activeTarget
  })
  const {
    rules,
    events,
    refresh: refreshEvents
  } = useZtcEventsData({
    hostId: activeHost.hostId,
    target: activeTarget
  })
  const {
    state: orgState,
    loading: orgLoading,
    error: orgError,
    refresh: refreshOrg
  } = usePelagoOrgState({
    hostId: activeHost.hostId,
    target: activeTarget
  })
  const pendingApprovalCount = orgState?.pendingProposals.length ?? 0
  const chiefBot = useMemo(() => findChiefBot(bots), [bots])
  const [ownerFilter, setOwnerFilter] = useState<string>('all')
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const [showOverview, setShowOverview] = useState(true)
  const [activeDrillDown, setActiveDrillDown] = useState<ActiveDrillDown | null>(null)
  const [seedingDemo, setSeedingDemo] = useState(false)
  const [welcomeOpen, setWelcomeOpen] = useState(false)

  const botNameById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots])
  const activeRuleCount = useMemo(
    () => rules.filter((r) => r.enabled && !r.circuitBroken).length,
    [rules]
  )

  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const card of cards) {
      for (const tag of card.tags) {
        set.add(tag)
      }
    }
    return [...set].toSorted((a, b) => a.localeCompare(b))
  }, [cards])

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase()
    return cards.filter((card) => {
      if (ownerFilter !== 'all' && card.ownerBotId !== ownerFilter) {
        return false
      }
      if (tagFilter && !card.tags.includes(tagFilter)) {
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
  }, [cards, ownerFilter, search, tagFilter])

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

  const seedDemoCard = async () => {
    setSeedingDemo(true)
    await runWithFinally(
      async () => {
        try {
          await upsertZtcCard(buildZtcDemoCardPayload(t), activeTarget)
          await refresh()
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.commandCenter.loadDemoFailed', 'Failed to load demo card.')
          )
        }
      },
      () => setSeedingDemo(false)
    )
  }

  return (
    <RailPage>
      <RailPageHeader
        title={t('ztc.commandCenter.title', 'Command Center')}
        count={section === 'cards' ? filteredCards.length : undefined}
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
                  setActiveDrillDown(null)
                }}
              />
            ) : null}
            {section === 'cards' ? (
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
            <RailPageRefreshButton
              label={t('ztc.commandCenter.refresh', 'Refresh dashboard')}
              busy={loading || orgLoading}
              onRefresh={() => {
                void refresh()
                void refreshEvents()
                void refreshOrg()
              }}
            />
          </div>
        }
      />

      <RailPageToolbar
        start={
          <PelagoSectionTabsBar
            section={section}
            pendingApprovalCount={pendingApprovalCount}
            onSelectSection={setSection}
          />
        }
        end={
          section === 'cards' ? (
            <RailPageSearch inputRef={searchRef} hasValue={search.length > 0}>
              <Input
                ref={searchRef}
                density="compact"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('ztc.commandCenter.searchPlaceholder', 'Filter cards…')}
                aria-label={t('ztc.commandCenter.searchAria', 'Filter dashboard cards')}
                className="w-44"
              />
            </RailPageSearch>
          ) : undefined
        }
      />

      {section === 'cards' && (bots.length > 0 || allTags.length > 0) ? (
        <RailPageToolbar
          start={
            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="xs"
                variant={ownerFilter === 'all' ? 'secondary' : 'ghost'}
                onClick={() => setOwnerFilter('all')}
              >
                {t('ztc.commandCenter.filterAll', 'All')}
              </Button>
              <Button
                size="xs"
                variant={ownerFilter === ZTC_CARD_SHARED_OWNER_ID ? 'secondary' : 'ghost'}
                onClick={() => setOwnerFilter(ZTC_CARD_SHARED_OWNER_ID)}
              >
                {t('ztc.commandCenter.filterShared', 'Shared')}
              </Button>
              {bots.map((bot) => (
                <Button
                  key={bot.id}
                  size="xs"
                  variant={ownerFilter === bot.id ? 'secondary' : 'ghost'}
                  onClick={() => setOwnerFilter(bot.id)}
                >
                  {bot.name}
                </Button>
              ))}
              {allTags.map((tag) => (
                <Button
                  key={tag}
                  size="xs"
                  variant={tagFilter === tag ? 'secondary' : 'outline'}
                  onClick={() => setTagFilter((prev) => (prev === tag ? null : tag))}
                >
                  #{tag}
                </Button>
              ))}
            </div>
          }
        />
      ) : null}

      <RailPageBody>
        <RailPageScroll containerGutter className="scrollbar-sleek flex-1 overflow-y-auto">
          <div className={cn('flex flex-col gap-4 py-4', RAIL_PAGE_GUTTER_X)}>
            <PelagoReadinessBar
              target={activeTarget}
              activeSection={section}
              botCount={bots.length}
              chiefName={chiefBot?.name ?? null}
              pendingApprovalCount={pendingApprovalCount}
              activeRuleCount={activeRuleCount}
              onNavigateSection={setSection}
              onOpenWelcome={() => setWelcomeOpen(true)}
            />

            {section === 'org' ? (
              <PelagoOrgPanel
                target={activeTarget}
                bots={bots}
                state={orgState}
                loading={orgLoading}
                error={orgError}
                onRefresh={refreshOrg}
              />
            ) : section === 'events' ? (
              <ZtcEventsPanel hostId={activeHost.hostId} target={activeTarget} bots={bots} />
            ) : section === 'shared' ? (
              <ZtcSharedBotHubCard key={activeHost.hostId} target={activeTarget} />
            ) : section === 'guide' ? (
              <PelagoPlaybookGuideTab
                target={activeTarget}
                bots={bots}
                onNavigateSection={setSection}
                onCardsChanged={refresh}
                onEventsChanged={refreshEvents}
                onOpenWelcome={() => setWelcomeOpen(true)}
              />
            ) : (
              <PelagoCardsSection
                hostId={activeHost.hostId}
                target={activeTarget}
                botCount={bots.length}
                botNameById={botNameById}
                ownerFilter={ownerFilter}
                showOverview={showOverview}
                cards={cards}
                filteredCards={filteredCards}
                error={error}
                seedingDemo={seedingDemo}
                rules={rules}
                events={events}
                onNavigateSection={setSection}
                onRefreshCards={refresh}
                onRefreshEvents={refreshEvents}
                onSeedDemo={() => void seedDemoCard()}
                onSelectDrillDown={setActiveDrillDown}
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
