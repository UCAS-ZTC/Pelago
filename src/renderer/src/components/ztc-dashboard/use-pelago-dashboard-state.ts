// Host-scoped data subscriptions, filter state, and legacy demo cleanup for ZtcDashboardPage.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import { findChiefBot } from '../../../../shared/ztc-bots/pelago-org-tree'
import { ZTC_CARD_SHARED_OWNER_ID } from '../../../../shared/ztc-cards/ztc-card-types'
import type { McpServerSubPage } from '../settings/mcp-servers/mcp-server-sub-page'
import { usePelagoOrgState } from '../pelago-org/pelago-org-client'
import { useZtcEventsData } from '../ztc-events/ztc-events-client'
import { LEGACY_DEMO_CARD_ID } from './PelagoCardsSection'
import type { ActiveDrillDown } from './ZtcCardDrillDownView'
import {
  filterPelagoCards,
  readerCardTags,
  resolveLivePelagoDrillDown
} from './pelago-dashboard-card-filter'
import {
  readDashboardFilters,
  writeDashboardFilters
} from './pelago-dashboard-session-storage'
import { showConnectedToolRequest } from '../settings/navigation/open-connected-tools-page'
import { showHomeCardsRequest } from './pelago-home-requests'
import { usePelagoHostSelection } from './use-pelago-host-selection'
import { removeZtcCard, useZtcCards } from './ztc-cards-client'

export function usePelagoDashboardState(section: ZtcDashboardSection) {
  const t = useTranslate()
  const allBots = useBots(true)
  const { hosts, activeHost, activeTarget, hostOptions, setSelectedHostId } =
    usePelagoHostSelection()
  const hostOffline = useBotHostOffline(activeHost.hostId)
  const mountedRef = useRef(true)
  const activeHostIdRef = useRef(activeHost.hostId)
  useLayoutEffect(() => {
    activeHostIdRef.current = activeHost.hostId
  }, [activeHost.hostId])
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const isHome = section === 'cards'
  const isTeam = section === 'org' || section === 'shared' || section === 'guide'
  const isPipelines = section === 'pipelines'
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

  const [initialFilters] = useState(() => readDashboardFilters(activeHost.hostId))
  const [ownerFilter, setOwnerFilter] = useState<string>(initialFilters.ownerFilter)
  const [tagFilter, setTagFilter] = useState<string | null>(initialFilters.tagFilter)
  const [search, setSearch] = useState(initialFilters.search)
  const [showOverview, setShowOverview] = useState(initialFilters.showOverview)
  const [activeDrillDown, setActiveDrillDown] = useState<ActiveDrillDown | null>(null)
  const [removingDemoHostIds, setRemovingDemoHostIds] = useState<readonly string[]>([])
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
    const nextFilters = readDashboardFilters(activeHost.hostId)
    setOwnerFilter(nextFilters.ownerFilter)
    setTagFilter(nextFilters.tagFilter)
    setSearch(nextFilters.search)
    setShowOverview(nextFilters.showOverview)
    setActiveDrillDown(null)
    // A tool asked for on the new computer stays; one of the old computer goes.
    const { target } = activeHost
    const environmentId = target.kind === 'environment' ? target.environmentId : null
    setMcpSubPage((page) => (page?.host === environmentId ? page : null))
  }

  useEffect(() => {
    writeDashboardFilters(activeHost.hostId, { ownerFilter, tagFilter, search, showOverview })
  }, [activeHost.hostId, ownerFilter, search, showOverview, tagFilter])

  useEffect(() => showHomeCardsRequest.listen(() => setShowOverview(false)), [])
  useEffect(
    () =>
      showConnectedToolRequest.listen(({ serverId, environmentId }) =>
        setMcpSubPage(
          serverId
            ? {
                id: serverId,
                title: t('settings.mcpServers.serverFallbackTitle', 'MCP server'),
                host: environmentId
              }
            : null
        )
      ),
    [t]
  )

  const botNameById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots])
  const chiefBot = useMemo(
    () => findChiefBot(bots, { activeOnly: true }) ?? findChiefBot(bots, { activeOnly: false }),
    [bots]
  )
  const pendingApprovalCount =
    (org.state?.pendingProposals.length ?? 0) + (org.state?.pendingExternalCliAsks?.length ?? 0)
  const activeRuleCount = useMemo(
    () => eventsData.rules.filter((r) => r.enabled && !r.circuitBroken).length,
    [eventsData.rules]
  )
  const allTags = useMemo(
    () => [...new Set(cards.flatMap((c) => readerCardTags(c.tags)))].toSorted((a, b) => a.localeCompare(b)),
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
  const liveDrillDown = resolveLivePelagoDrillDown(activeDrillDown, cards)
  const removingDemo = removingDemoHostIds.includes(activeHost.hostId)

  const handleSelectHost = (hostId: string) => {
    const matched = hosts.find((entry) => entry.hostId === hostId)
    if (matched) {
      setSelectedHostId(matched.hostId)
    }
  }

  const removeDemoCards = async () => {
    const hostIdAtCall = activeHost.hostId
    if (loading || removingDemoHostIds.includes(hostIdAtCall)) {
      return
    }
    const demoCards = cards.filter((card) => card.cardId === LEGACY_DEMO_CARD_ID)
    if (demoCards.length === 0) {
      return
    }
    const targetAtCall = activeTarget
    setRemovingDemoHostIds((prev) => (prev.includes(hostIdAtCall) ? prev : [...prev, hostIdAtCall]))
    const fallbackErr = t('pelago.home.removeLegacyDemoFailed', 'Failed to remove sample card.')
    let removedAny = false
    const isStillActive = () => mountedRef.current && activeHostIdRef.current === hostIdAtCall
    await runWithFinally(
      async () => {
        try {
          for (const card of demoCards) {
            if (!isStillActive()) {
              break
            }
            await removeZtcCard({ cardId: card.cardId, ownerBotId: card.ownerBotId }, targetAtCall)
            removedAny = true
          }
          if (isStillActive() && removedAny) {
            await refresh()
            toast.success(t('pelago.home.removeLegacyDemoDone', 'Removed sample card.'))
          }
        } catch (err) {
          if (isStillActive()) {
            if (removedAny) {
              await refresh()
            }
            toast.error(err instanceof Error ? err.message : fallbackErr)
          }
        }
      },
      () => {
        if (mountedRef.current) {
          setRemovingDemoHostIds((prev) => prev.filter((id) => id !== hostIdAtCall))
        }
      }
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

  return {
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
    botNameById,
    chiefBot,
    cards,
    filteredCards,
    loading,
    error,
    refreshCards: refresh,
    eventsData,
    org,
    pendingApprovalCount,
    activeRuleCount,
    allTags,
    effectiveOwnerFilter,
    effectiveTagFilter,
    search,
    setOwnerFilter,
    setTagFilter,
    setSearch,
    resetCardFilters,
    showOverview,
    setShowOverview,
    activeDrillDown,
    liveDrillDown,
    setActiveDrillDown,
    mcpSubPage,
    activeMcpSubPage: isIntegrations ? mcpSubPage : null,
    setMcpSubPage,
    inboxRefreshSeq,
    removingDemo,
    handleSelectHost,
    removeDemoCards,
    handleRefresh
  }
}
