// Unified 256px Executive Atelier left sidebar (department-grouped 2-line roster) & 64px collapsible monogram avatar rail.
import { useMemo } from 'react'
import { Brain, Code2, Hash, Home, Network, Plus, Zap } from 'lucide-react'
import { hasMacTrafficLights } from '@/app-shell/chrome/app-window-chrome'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { openCodeWorkspaceFromRail } from '@/components/app-rail/pelago-code-workspace-switch'
import { usePelagoPublishedAttention } from '@/components/app-rail/use-pelago-rail-attention'
import { usePelagoOrgTerminology } from '@/components/pelago-org/pelago-org-display'
import { useHostBotNeedsYouMap } from '@/components/pelago-org/pelago-team-sidebar-sorting'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab, useBotHomeWorkspaces } from '@/lib/bot-catalog'
import { openBotGroup, selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { botRefKey } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import { isBotHome } from '../../../shared/bots/bot-homes'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import logo from '../../../../resources/logo.svg'
import { PelagoCompanySidebarRail, type PelagoPrimaryNavItem } from './PelagoCompanySidebarRail'
import { switchPelagoWorkspaceTier } from './pelago-mode-workspace-memory'
import { PelagoSidebarFooter } from './PelagoSidebarFooter'
import { groupPelagoRosterBots, PelagoSidebarBotRow } from './PelagoSidebarRosterRows'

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
  const repoCount = useAppStore((s) => s.repos.length)
  const fallbackGroupRoomId = useAppStore(selectActiveBotGroupRoomId)
  const resolvedActiveGroupId = activeGroupId !== undefined ? activeGroupId : fallbackGroupRoomId
  const terms = usePelagoOrgTerminology(undefined, hostId)
  const attention = usePelagoPublishedAttention()
  const needsYouByBotId = useHostBotNeedsYouMap(bots)
  const homeWorkspaces = useBotHomeWorkspaces(bots, groups)
  const unreadByBotKey = useMemo(() => {
    const map = new Map<string, boolean>()
    for (const bot of bots) {
      if (homeWorkspaces.some((entry) => isBotHome(entry, bot) && entry.isUnread)) {
        map.set(botRefKey(bot), true)
      }
    }
    return map
  }, [bots, homeWorkspaces])

  const macInset = !isWebClient && hasMacTrafficLights && !isFullScreen
  const companyName = terms.companyName.trim() || 'Pelago'

  const rosterGroups = useMemo(
    () =>
      groupPelagoRosterBots(
        bots,
        {
          leadership: t('pelago.sidebar.groupLeadership', 'Leadership'),
          unassigned: t('pelago.sidebar.groupUnassigned', 'Unassigned')
        },
        deptNameById
      ),
    [bots, deptNameById, t]
  )
  const flatSortedBots = useMemo(() => rosterGroups.flatMap((group) => group.bots), [rosterGroups])

  const navAndClose = (action: () => void) => {
    action()
    onAfterNavigate?.()
  }

  const isBriefing = activeView === 'ztc-dashboard' && ztcSection === 'cards'
  const isOrg = activeView === 'ztc-dashboard' && ztcSection === 'org'
  const isShared = activeView === 'ztc-dashboard' && ztcSection === 'shared'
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
      id: 'shared',
      label: t('pelago.nav.sharedBrain', 'Shared Brain'),
      icon: Brain,
      active: isShared,
      onClick: () => runNav((s) => s.openZtcDashboardPage('shared'), onAfterNavigate)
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
        'flex h-full w-64 shrink-0 flex-col bg-sidebar text-sidebar-foreground select-none',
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

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2.5 py-2">
        <nav className="flex flex-col gap-0.5" aria-label={t('pelago.sidebar.primaryAria', 'Main')}>
          {primaryItems.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                type="button"
                data-pelago-nav={item.id}
                aria-current={item.active ? 'page' : undefined}
                onClick={item.onClick}
                className={cn(
                  'flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                  item.active
                    ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs ring-1 ring-border/75'
                    : 'text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
                )}
              >
                <Icon className="size-3.5 shrink-0 opacity-85" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.badge ? (
                  <Badge variant="secondary">{item.badge}</Badge>
                ) : item.meta ? (
                  <span
                    className={cn(
                      'text-3xs tabular-nums',
                      item.active
                        ? 'text-sidebar-accent-foreground/90'
                        : 'text-sidebar-foreground/75'
                    )}
                  >
                    {item.meta}
                  </span>
                ) : null}
              </button>
            )
          })}
        </nav>

        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between px-2">
            <span className="text-3xs font-semibold uppercase tracking-wider text-sidebar-foreground/75">
              {t('pelago.sidebar.employees', 'Employees')}
              {bots.length > 0 ? ` · ${bots.length}` : ''}
            </span>
            <button
              type="button"
              aria-label={t('pelago.sidebar.hireEmployee', 'Hire employee')}
              onClick={() => navAndClose(() => useAppStore.getState().openModal('bot-templates'))}
              className="rounded p-0.5 text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <Plus className="size-3.5" aria-hidden />
            </button>
          </div>

          {bots.length === 0 ? (
            <button
              type="button"
              data-pelago-hire-first=""
              onClick={() => navAndClose(() => useAppStore.getState().openModal('bot-templates'))}
              className="mx-0.5 flex items-center gap-2 rounded-xl border border-dashed border-sidebar-border px-2.5 py-2 text-left text-2xs font-medium text-sidebar-foreground/80 transition-colors hover:border-primary/45 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <Plus className="size-3.5 shrink-0" aria-hidden />
              <span>{t('pelago.sidebar.hireFirst', 'Hire first employee')}</span>
            </button>
          ) : (
            rosterGroups.map((group) => (
              <div key={group.id} className="flex flex-col gap-0.5">
                {group.label ? (
                  <div className="px-2 pb-0.5 text-3xs font-medium text-sidebar-foreground/70">
                    {group.label}
                  </div>
                ) : null}
                {group.bots.map((bot) => (
                  <PelagoSidebarBotRow
                    key={`${bot.hostId}:${bot.id}`}
                    bot={bot}
                    terms={terms}
                    isActive={activeView === 'terminal' && activeBotId === bot.id}
                    needsYouCount={needsYouByBotId.get(bot.id) ?? 0}
                    isUnread={unreadByBotKey.get(botRefKey(bot)) === true}
                    onOpen={() =>
                      runNav(() => {
                        void openBotHomeTab(bot)
                      }, onAfterNavigate)
                    }
                  />
                ))}
              </div>
            ))
          )}
        </section>

        {groups.length > 0 ? (
          <section className="flex flex-col gap-1">
            <div className="px-2 text-3xs font-semibold uppercase tracking-wider text-sidebar-foreground/75">
              {t('pelago.sidebar.channels', 'Channels')}
            </div>
            <div className="flex flex-col gap-0.5">
              {groups.map((group) => {
                const isActive = activeView === 'terminal' && resolvedActiveGroupId === group.id
                const memberCount = group.members.length + (group.remoteMembers?.length ?? 0)
                return (
                  <button
                    key={`${group.hostId}:${group.id}`}
                    type="button"
                    data-pelago-channel-row={group.id}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() =>
                      runNav(() => {
                        void openBotGroup(group)
                      }, onAfterNavigate)
                    }
                    className={cn(
                      'flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-2xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                      isActive
                        ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs ring-1 ring-border/75'
                        : 'text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
                    )}
                  >
                    <Hash className="size-3.5 shrink-0 opacity-75" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{group.name}</span>
                    {memberCount > 0 ? (
                      <span
                        className={cn(
                          'text-3xs tabular-nums',
                          isActive
                            ? 'text-sidebar-accent-foreground/90'
                            : 'text-sidebar-foreground/75'
                        )}
                      >
                        {memberCount}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </section>
        ) : null}
      </div>

      <PelagoSidebarFooter
        hostId={hostId}
        activeView={activeView}
        appVersion={appVersion}
        statusBarRendered={statusBarRendered}
        showRailOptions={!inDrawer && Boolean(onChangeMode)}
        onChangeSidebarMode={onChangeMode}
        onAfterNavigate={onAfterNavigate}
        onOpenWhatsNew={onOpenWhatsNew}
        onOpenFeedback={onOpenFeedback}
      />
    </aside>
  )
}
