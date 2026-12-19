// Unified 256px Executive Atelier left sidebar (pinned primary nav, searchable/collapsible roster) & 64px monogram rail.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Brain, Code2, Home, Layers, Network, Zap } from 'lucide-react'
import { hasMacTrafficLights } from '@/app-shell/chrome/app-window-chrome'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { openCodeWorkspaceFromRail } from '@/components/app-rail/pelago-code-workspace-switch'
import { usePelagoPublishedAttention } from '@/components/app-rail/use-pelago-rail-attention'
import { usePelagoOrgTerminology } from '@/components/pelago-org/pelago-org-display'
import { useHostBotNeedsYouMap } from '@/components/pelago-org/pelago-team-sidebar-sorting'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab, useBotHomeWorkspaces } from '@/lib/bot-catalog'
import { openBotGroup, selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import logo from '../../../../resources/logo.svg'
import { PelagoCompanySidebarChannelsSection } from './PelagoCompanySidebarChannelsSection'
import { PelagoCompanySidebarRail, type PelagoPrimaryNavItem } from './PelagoCompanySidebarRail'
import {
  PelagoCompanySidebarPinnedNav,
  PelagoCompanySidebarRoster
} from './PelagoCompanySidebarRoster'
import { switchPelagoWorkspaceTier } from './pelago-mode-workspace-memory'
import {
  buildUnreadBotKeyMap,
  filterSidebarChannelGroups,
  filterSidebarRosterGroups,
  loadCollapsedSidebarDepts,
  readSidebarScrollTop,
  saveCollapsedSidebarDepts,
  writeSidebarScrollTop
} from './pelago-sidebar-scale-state'
import { PelagoSidebarFooter } from './PelagoSidebarFooter'
import { groupPelagoRosterBots } from './PelagoSidebarRosterRows'

function runNav(
  fn: (s: ReturnType<typeof useAppStore.getState>) => void,
  onAfter?: () => void
): void {
  navigateFromRail(() => {
    const s = useAppStore.getState()
    if (s.activeView === 'settings') {
      s.closeSettingsPage()
    }
    fn(useAppStore.getState())
    onAfter?.()
  })
}

export function PelagoCompanySidebar({
  hostId,
  bots,
  groups,
  departments,
  deptNameById,
  activeBotId,
  activeGroupId,
  appVersion,
  statusBarRendered,
  mode = 'expanded',
  isEngineeringMode = false,
  isFullScreen = false,
  inDrawer = false,
  isWebClient = false,
  onAfterNavigate,
  onChangeMode,
  onOpenWhatsNew,
  onOpenFeedback
}: {
  hostId: ExecutionHostId
  bots: readonly Bot[]
  groups: readonly BotGroup[]
  departments?: readonly PelagoDepartmentRecord[]
  deptNameById?: ReadonlyMap<string, string>
  activeBotId: string | null
  activeGroupId?: string | null
  appVersion: string
  statusBarRendered: boolean
  mode?: 'expanded' | 'rail'
  isEngineeringMode?: boolean
  isFullScreen?: boolean
  inDrawer?: boolean
  isWebClient?: boolean
  onAfterNavigate?: () => void
  onChangeMode?: (next: 'expanded' | 'rail' | 'hidden') => void
  onOpenWhatsNew: () => void
  onOpenFeedback: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeView = useAppStore((s) => s.activeView)
  const ztcSection = useAppStore((s) => s.ztcDashboardSection)
  const ztcSharedHubTab = useAppStore((s) => s.ztcSharedHubTab)
  const repoCount = useAppStore((s) => s.repos.length)
  const fallbackGroupRoomId = useAppStore(selectActiveBotGroupRoomId)
  const resolvedActiveGroupId = activeGroupId !== undefined ? activeGroupId : fallbackGroupRoomId
  const terms = usePelagoOrgTerminology(undefined, hostId)
  const attention = usePelagoPublishedAttention()
  const needsYouByBotId = useHostBotNeedsYouMap(bots)
  const homeWorkspaces = useBotHomeWorkspaces(bots, groups)
  const unreadByBotKey = useMemo(
    () => buildUnreadBotKeyMap(bots, homeWorkspaces),
    [bots, homeWorkspaces]
  )

  const [searchQuery, setSearchQuery] = useState('')
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(() =>
    loadCollapsedSidebarDepts()
  )
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const toggleCollapseGroup = useCallback((groupId: string) => {
    setCollapsedGroupIds((prev) => {
      const next = new Set(prev)
      if (!next.delete(groupId)) {
        next.add(groupId)
      }
      return next
    })
  }, [])

  useEffect(() => {
    saveCollapsedSidebarDepts(collapsedGroupIds)
  }, [collapsedGroupIds])

  useLayoutEffect(() => {
    if (mode === 'rail' && !inDrawer) {
      return
    }
    const el = scrollRef.current
    if (el) {
      el.scrollTop = readSidebarScrollTop(hostId, 'expanded')
    }
  }, [hostId, inDrawer, mode])

  const macInset = !isWebClient && hasMacTrafficLights && !isFullScreen
  const companyName = terms.companyName.trim() || 'Pelago'
  const showSearch = bots.length + groups.length >= 8 || searchQuery.length > 0
  const isSearching = searchQuery.trim().length > 0

  const rosterGroups = useMemo(
    () =>
      groupPelagoRosterBots(
        bots,
        {
          leadership: t('pelago.sidebar.groupLeadership', 'Leadership'),
          unassigned: t('pelago.sidebar.groupUnassigned', 'Unassigned')
        },
        deptNameById,
        departments
      ),
    [bots, departments, deptNameById, t]
  )
  const visibleRosterGroups = useMemo(
    () => filterSidebarRosterGroups(rosterGroups, searchQuery),
    [rosterGroups, searchQuery]
  )
  const visibleChannelGroups = useMemo(
    () => filterSidebarChannelGroups(groups, searchQuery),
    [groups, searchQuery]
  )
  const flatSortedBots = useMemo(() => rosterGroups.flatMap((group) => group.bots), [rosterGroups])

  const navAndClose = (action: () => void) => {
    action()
    onAfterNavigate?.()
  }

  const isBriefing = activeView === 'ztc-dashboard' && ztcSection === 'cards'
  const isOrg = activeView === 'ztc-dashboard' && ztcSection === 'org'
  const isModels =
    activeView === 'ztc-dashboard' && ztcSection === 'shared' && ztcSharedHubTab === 'models'
  const isShared =
    activeView === 'ztc-dashboard' && ztcSection === 'shared' && ztcSharedHubTab !== 'models'
  const isProjects =
    (activeView === 'terminal' && activeBotId === null && resolvedActiveGroupId === null) ||
    activeView === 'tasks' ||
    activeView === 'artifacts'
  const isAutomations =
    (activeView === 'ztc-dashboard' &&
      (ztcSection === 'pipelines' ||
        ztcSection === 'events' ||
        ztcSection === 'integrations' ||
        ztcSection === 'guide')) ||
    activeView === 'automations' ||
    activeView === 'skills' ||
    activeView === 'plugins'

  const primaryItems: PelagoPrimaryNavItem[] = [
    {
      id: 'briefing',
      label: t('pelago.nav.briefing', 'Briefing'),
      icon: Home,
      active: isBriefing,
      badge: attention.homeNeedsYou > 0 ? attention.homeNeedsYou : null,
      onClick: () => runNav((s) => s.openZtcDashboardPage('cards'), onAfterNavigate)
    },
    {
      id: 'org',
      label: t('pelago.nav.organization', 'Organization'),
      icon: Network,
      active: isOrg,
      badge: attention.teamPendingApprovals > 0 ? attention.teamPendingApprovals : null,
      onClick: () => runNav((s) => s.openZtcDashboardPage('org'), onAfterNavigate)
    },
    {
      id: 'projects',
      label: t('pelago.nav.projects', 'Projects'),
      icon: Code2,
      active: isProjects,
      meta: repoCount > 0 ? String(repoCount) : null,
      onClick: () => runNav(() => openCodeWorkspaceFromRail(useAppStore), onAfterNavigate)
    },
    {
      id: 'models',
      label: t('pelago.nav.models', 'Models & Keys'),
      icon: Layers,
      active: isModels,
      onClick: () =>
        runNav((s) => s.openZtcDashboardPage('shared', { sharedTab: 'models' }), onAfterNavigate)
    },
    {
      id: 'shared',
      label: t('pelago.nav.sharedBrain', 'Shared Brain'),
      icon: Brain,
      active: isShared,
      onClick: () =>
        runNav(
          (s) =>
            s.openZtcDashboardPage('shared', {
              sharedTab: s.ztcSharedHubTab === 'models' ? 'memory' : s.ztcSharedHubTab
            }),
          onAfterNavigate
        )
    },
    {
      id: 'automations',
      label: t('pelago.nav.automations', 'Automations'),
      icon: Zap,
      active: isAutomations,
      onClick: () => runNav((s) => s.openZtcDashboardPage('pipelines'), onAfterNavigate)
    }
  ]

  if (mode === 'rail' && !inDrawer) {
    return (
      <PelagoCompanySidebarRail
        hostId={hostId}
        appVersion={appVersion}
        primaryItems={primaryItems}
        bots={flatSortedBots}
        groups={groups}
        terms={terms}
        activeView={activeView}
        activeBotId={activeBotId}
        activeGroupRoomId={resolvedActiveGroupId}
        needsYouByBotId={needsYouByBotId}
        unreadByBotKey={unreadByBotKey}
        statusBarRendered={statusBarRendered}
        isEngineeringMode={isEngineeringMode}
        macTrafficLightClearance={macInset}
        onOpenBot={(bot) =>
          runNav(() => {
            void openBotHomeTab(bot)
          })
        }
        onOpenGroup={(group) =>
          runNav(() => {
            void openBotGroup(group)
          })
        }
        onHireEmployee={() => useAppStore.getState().openModal('bot-templates')}
        onOpenMobile={() => runNav((s) => s.openMobilePage())}
        onOpenSettings={() => useAppStore.getState().openSettingsPage()}
        onOpenWhatsNew={onOpenWhatsNew}
        onSwitchEngineering={() => switchPelagoWorkspaceTier('pro')}
        onExpand={() => onChangeMode?.('expanded')}
      />
    )
  }

  return (
    <aside
      data-pelago-company-sidebar=""
      data-pelago-sidebar-mode="expanded"
      data-pelago-in-drawer={inDrawer ? '' : undefined}
      aria-label={t('pelago.sidebar.aria', 'Company workspace navigation')}
      className={cn(
        'flex h-full w-[clamp(13.5rem,17vw,16rem)] shrink-0 flex-col bg-sidebar text-sidebar-foreground select-none',
        (inDrawer || isEngineeringMode) && 'border-r border-sidebar-border'
      )}
    >
      <div
        data-pelago-mac-inset={macInset ? '' : undefined}
        className="flex h-11 min-h-11 shrink-0 items-center gap-2.5 px-3"
        data-pelago-topbar=""
      >
        <div className="flex size-6 shrink-0 items-center justify-center rounded-md bg-foreground text-background">
          <img src={logo} alt="" aria-hidden className="size-4 dark:invert" />
        </div>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">
          {companyName}
        </span>
        <button
          type="button"
          data-pelago-nodrag=""
          data-pelago-version-pill=""
          onClick={() => {
            onAfterNavigate?.()
            onOpenWhatsNew()
          }}
          title={`v${appVersion} · ${t('pelago.whatsNew.pill', "What's new")}`}
          className="shrink-0 rounded px-1 py-0.5 font-mono text-3xs text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          {`v${appVersion}`}
        </button>
      </div>

      <PelagoCompanySidebarPinnedNav
        primaryItems={primaryItems}
        showSearch={showSearch}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
      />

      <div
        ref={scrollRef}
        data-pelago-sidebar-scroll=""
        onScroll={(event) => writeSidebarScrollTop(hostId, 'expanded', event.currentTarget.scrollTop)}
        className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2.5 py-2"
      >
        {isSearching && visibleRosterGroups.length === 0 && visibleChannelGroups.length === 0 ? (
          <div className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-sidebar-border/80 px-3 py-4 text-center text-2xs text-sidebar-foreground/65">
            <span>{t('pelago.sidebar.noFilterMatches', 'No matching employees or channels')}</span>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-3xs font-medium text-primary hover:underline"
            >
              {t('pelago.sidebar.clearFilter', 'Clear filter')}
            </button>
          </div>
        ) : (
          <>
            {!isSearching || visibleRosterGroups.length > 0 ? (
              <PelagoCompanySidebarRoster
                hostId={hostId}
                bots={bots}
                rosterGroups={visibleRosterGroups}
                departments={departments}
                terms={terms}
                activeView={activeView}
                activeBotId={activeBotId}
                needsYouByBotId={needsYouByBotId}
                unreadByBotKey={unreadByBotKey}
                collapsedGroupIds={collapsedGroupIds}
                isSearching={isSearching}
                onToggleCollapseGroup={toggleCollapseGroup}
                onOpenBot={(bot) =>
                  runNav(() => {
                    void openBotHomeTab(bot)
                  }, onAfterNavigate)
                }
                onHireClick={() =>
                  navAndClose(() => useAppStore.getState().openModal('bot-templates'))
                }
                onAfterNavigate={onAfterNavigate}
              />
            ) : null}

            {!isSearching || visibleChannelGroups.length > 0 ? (
              <PelagoCompanySidebarChannelsSection
                hostId={hostId}
                bots={bots}
                groups={visibleChannelGroups}
                terms={terms}
                activeView={activeView}
                resolvedActiveGroupId={resolvedActiveGroupId}
                onOpenGroup={(group) =>
                  runNav(() => {
                    void openBotGroup(group)
                  }, onAfterNavigate)
                }
              />
            ) : null}
          </>
        )}
      </div>

      <PelagoSidebarFooter
        hostId={hostId}
        activeView={activeView}
        appVersion={appVersion}
        statusBarRendered={statusBarRendered}
        showRailOptions={!inDrawer && Boolean(onChangeMode)}
        enableSidebarDockSlot={!inDrawer && !isEngineeringMode && mode === 'expanded'}
        onChangeSidebarMode={onChangeMode}
        onAfterNavigate={onAfterNavigate}
        onOpenWhatsNew={onOpenWhatsNew}
        onOpenFeedback={onOpenFeedback}
      />
    </aside>
  )
}
