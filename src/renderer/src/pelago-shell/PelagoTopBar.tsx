// Single 44px unified top bar for Pelago's Company Desk shell (replaces multi-row stacked Orca toolbars).
import type React from 'react'
import { FolderTree, PanelLeft, PanelRight, Search, Sparkles, X } from 'lucide-react'
import { hasMacTrafficLights } from '@/app-shell/chrome/app-window-chrome'
import { RightSidebarToggle } from '@/app-shell/chrome/RightSidebarToggle'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { HostCombobox, type HostComboboxOption } from '@/components/host-picker/HostCombobox'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { botGroupRoomLabel } from '@/lib/bot-group-room-label'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { PelagoDeskPaneActions, PelagoDeskSessionPill } from './PelagoDeskTopBarControls'
import { setPelagoProjectsTreeOpen, usePelagoProjectsTreeOpen } from './pelago-shell-preferences'

type SubNavTab = {
  id: string
  label: string
  active: boolean
  onClick: () => void
}

function runNav(fn: (s: ReturnType<typeof useAppStore.getState>) => void): void {
  navigateFromRail(() => {
    const s = useAppStore.getState()
    if (s.activeView === 'settings') {
      s.closeSettingsPage()
    }
    fn(useAppStore.getState())
  })
}

export function PelagoTopBar({
  layout,
  sidebarVisible,
  sidebarInRailMode = false,
  narrowMode,
  isWebClient = false,
  activeWorktreeId = null,
  activeBot,
  activeGroup,
  activeGroupRoom = null,
  activeGroupThreadId = null,
  contextDrawerOpen = false,
  onToggleContextDrawer,
  activeHostId,
  hostOptions,
  appVersion,
  showWhatsNewPill,
  onSelectHost,
  onToggleSidebar,
  onToggleProjectsTree,
  onOpenWhatsNew,
  onDismissWhatsNew
}: {
  layout: AppChromeLayout
  sidebarVisible: boolean
  sidebarInRailMode?: boolean
  narrowMode: boolean
  isWebClient?: boolean
  activeWorktreeId?: string | null
  activeBot: Bot | null
  activeGroup: BotGroup | null
  activeGroupRoom?: BotGroup | null
  activeGroupThreadId?: string | null
  contextDrawerOpen?: boolean
  onToggleContextDrawer?: () => void
  activeHostId: string
  hostOptions: readonly HostComboboxOption[]
  appVersion: string
  showWhatsNewPill: boolean
  onSelectHost: (hostId: string) => void
  onToggleSidebar: () => void
  onToggleProjectsTree?: (next: boolean) => void
  onOpenWhatsNew: () => void
  onDismissWhatsNew: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeView = layout.activeView
  const ztcSection = useAppStore((s) => s.ztcDashboardSection)
  const projectsTreeOpen = usePelagoProjectsTreeOpen()
  const projectsTreeActive = projectsTreeOpen && layout.sidebarOpen
  const isMac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')
  const needsMacInset =
    !isWebClient && hasMacTrafficLights && !layout.isFullScreen && (!sidebarVisible || narrowMode)
  const needsMacRailInset =
    !isWebClient && hasMacTrafficLights && !layout.isFullScreen && !narrowMode && sidebarInRailMode
  const isCodeProjectView = activeView === 'terminal' && activeBot === null && activeGroup === null
  const isHubView =
    (activeView === 'ztc-dashboard' &&
      (ztcSection === 'events' || ztcSection === 'integrations' || ztcSection === 'guide')) ||
    activeView === 'automations' ||
    activeView === 'skills' ||
    activeView === 'plugins'

  let pageTitle = t('pelago.nav.briefing', 'Briefing')
  if (activeBot) {
    pageTitle = activeBot.name
  } else if (activeGroup) {
    pageTitle = `# ${botGroupRoomLabel(activeGroup, activeGroupThreadId ?? undefined)}`
  } else if (activeView === 'ztc-dashboard') {
    if (ztcSection === 'org') {
      pageTitle = t('pelago.nav.organization', 'Organization')
    } else if (ztcSection === 'shared') {
      pageTitle = t('pelago.nav.sharedBrain', 'Shared Brain')
    } else if (ztcSection === 'events') {
      pageTitle = t('pelago.nav.events', 'Events')
    } else if (ztcSection === 'integrations') {
      pageTitle = t('pelago.nav.integrations', 'Integrations')
    } else if (ztcSection === 'guide') {
      pageTitle = t('pelago.nav.playbooks', 'Playbooks')
    }
  } else if (activeView === 'terminal') {
    pageTitle = t('pelago.nav.projects', 'Projects')
  } else if (activeView === 'automations') {
    pageTitle = t('pelago.nav.schedules', 'Schedules')
  } else if (activeView === 'skills') {
    pageTitle = t('pelago.nav.skills', 'Skills')
  } else if (activeView === 'plugins') {
    pageTitle = t('pelago.nav.plugins', 'Plugins')
  } else if (activeView === 'tasks') {
    pageTitle = t('pelago.nav.tasks', 'Tasks')
  } else if (activeView === 'artifacts') {
    pageTitle = t('pelago.nav.artifacts', 'Artifacts')
  } else if (activeView === 'mobile') {
    pageTitle = t('pelago.nav.mobile', 'Mobile Companion')
  } else if (activeView === 'space') {
    pageTitle = t('pelago.nav.diskSpace', 'Disk Space')
  } else if (activeView === 'settings') {
    pageTitle = t('pelago.nav.settings', 'Settings')
  }

  const hubTabs: SubNavTab[] = isHubView
    ? [
        {
          id: 'events',
          label: t('pelago.nav.events', 'Events'),
          active: activeView === 'ztc-dashboard' && ztcSection === 'events',
          onClick: () => runNav((s) => s.openZtcDashboardPage('events'))
        },
        {
          id: 'integrations',
          label: t('pelago.nav.integrations', 'Integrations'),
          active: activeView === 'ztc-dashboard' && ztcSection === 'integrations',
          onClick: () => runNav((s) => s.openZtcDashboardPage('integrations'))
        },
        {
          id: 'automations',
          label: t('pelago.nav.schedules', 'Schedules'),
          active: activeView === 'automations',
          onClick: () => runNav((s) => s.openAutomationsPage())
        },
        {
          id: 'skills',
          label: t('pelago.nav.skills', 'Skills'),
          active: activeView === 'skills',
          onClick: () => runNav((s) => s.openSkillsPage())
        },
        ...(isWebClient
          ? []
          : [
              {
                id: 'plugins',
                label: t('pelago.nav.plugins', 'Plugins'),
                active: activeView === 'plugins',
                onClick: () => runNav((s) => s.openPluginsPage())
              }
            ]),
        {
          id: 'guide',
          label: t('pelago.nav.playbooks', 'Playbooks'),
          active: activeView === 'ztc-dashboard' && ztcSection === 'guide',
          onClick: () => runNav((s) => s.openZtcDashboardPage('guide'))
        }
      ]
    : []

  const toggleProjectsTree = () => {
    const next = !projectsTreeActive
    if (next && !useAppStore.getState().sidebarOpen) {
      useAppStore.getState().setSidebarOpen(true)
    }
    if (onToggleProjectsTree) {
      onToggleProjectsTree(next)
    } else {
      setPelagoProjectsTreeOpen(next)
    }
  }

  return (
    <div className="flex shrink-0 flex-col">
      <header
        data-pelago-topbar=""
        data-pelago-mac-inset={needsMacInset ? '' : undefined}
        data-pelago-mac-rail-inset={needsMacRailInset ? '' : undefined}
        className="flex h-11 min-h-11 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border bg-sidebar px-3 select-none sm:border-b-0"
        style={
          isWebClient
            ? undefined
            : {
                paddingRight: 'calc(var(--window-controls-width, 0px) + 12px)'
              }
        }
      >
        <div className="flex min-w-0 items-center gap-2" data-pelago-nodrag="">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={t('pelago.topbar.toggleSidebar', 'Toggle company sidebar')}
            onClick={onToggleSidebar}
          >
            <PanelLeft className="size-4" aria-hidden />
          </Button>

          {isCodeProjectView ? (
            <Button
              type="button"
              size="icon-xs"
              variant={projectsTreeActive ? 'secondary' : 'ghost'}
              aria-pressed={projectsTreeActive}
              aria-label={t('pelago.topbar.toggleProjectsTree', 'Toggle repositories & sessions')}
              onClick={toggleProjectsTree}
            >
              <FolderTree className="size-3.5" aria-hidden />
            </Button>
          ) : null}

          <h1 className="truncate text-sm font-semibold tracking-tight text-foreground">
            {pageTitle}
          </h1>

          {activeBot ? <Badge variant="outline">{getAgentLabel(activeBot.agent)}</Badge> : null}
          {!activeBot && activeGroup ? (
            <Badge variant="outline">
              {t('pelago.warroom.memberCount', '{{count}} members', {
                count:
                  (activeGroupRoom ?? activeGroup).members.length +
                  ((activeGroupRoom ?? activeGroup).remoteMembers?.length ?? 0)
              })}
            </Badge>
          ) : null}

          {activeBot || activeGroup ? (
            <PelagoDeskSessionPill
              activeBot={activeBot}
              activeGroup={activeGroup}
              activeGroupThreadId={activeGroupThreadId}
              worktreeId={activeWorktreeId}
            />
          ) : null}

          {hubTabs.length > 0 ? (
            <nav
              aria-label={t('pelago.nav.automations', 'Automations')}
              className="scrollbar-none ml-1 hidden items-center gap-0.5 overflow-x-auto rounded-lg border border-border/70 bg-muted/40 p-0.5 md:flex"
            >
              {hubTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={tab.active ? 'page' : undefined}
                  onClick={tab.onClick}
                  className={cn(
                    'rounded-md px-2 py-0.5 text-2xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    tab.active
                      ? 'bg-card text-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5" data-pelago-nodrag="">
          {hostOptions.length > 1 ? (
            <HostCombobox
              value={activeHostId}
              options={[...hostOptions]}
              size="xs"
              className="w-28 sm:w-36"
              ariaLabel={t('ztc.commandCenter.hostPickerAria', 'Select execution host')}
              onChange={onSelectHost}
            />
          ) : null}

          {showWhatsNewPill ? (
            <div className="inline-flex items-center rounded-full border border-border bg-accent/70 text-accent-foreground">
              <button
                type="button"
                data-pelago-whats-new-pill=""
                onClick={onOpenWhatsNew}
                className="inline-flex items-center gap-1 rounded-l-full py-0.5 pr-1.5 pl-2.5 text-3xs font-medium whitespace-nowrap transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Sparkles className="size-3 shrink-0" aria-hidden />
                <span className="hidden md:inline">{`v${appVersion} · ${t('pelago.whatsNew.pill', "What's new")}`}</span>
                <span className="md:hidden">{`v${appVersion}`}</span>
              </button>
              <button
                type="button"
                aria-label={t('pelago.whatsNew.dismiss', "Dismiss What's new")}
                onClick={onDismissWhatsNew}
                className="inline-flex items-center rounded-r-full py-0.5 pr-1.5 pl-0.5 text-accent-foreground/75 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3" aria-hidden />
              </button>
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => useAppStore.getState().openModal('worktree-palette')}
            aria-label={t('pelago.topbar.search', 'Search')}
            className="hidden h-7 items-center gap-2 rounded-md border border-border/80 bg-card/85 px-2 text-2xs text-foreground/80 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex md:px-2.5"
          >
            <Search className="size-3.5" aria-hidden />
            <span className="hidden md:inline">{t('pelago.topbar.search', 'Search')}</span>
            <kbd className="hidden rounded bg-background/80 px-1 py-0.5 font-mono text-3xs text-muted-foreground md:inline">
              {isMac ? '⌘J' : 'Ctrl+J'}
            </kbd>
          </button>

          {activeBot ? (
            <>
              <PelagoDeskPaneActions activeBot={activeBot} worktreeId={activeWorktreeId} />
              <Button
                type="button"
                size="icon-xs"
                variant={contextDrawerOpen ? 'secondary' : 'ghost'}
                aria-pressed={contextDrawerOpen}
                aria-label={t('pelago.desk.toggleDrawer', 'Toggle employee context drawer')}
                onClick={onToggleContextDrawer}
              >
                <PanelRight className="size-3.5" aria-hidden />
              </Button>
            </>
          ) : activeGroup ? (
            <Button
              type="button"
              size="icon-xs"
              variant={contextDrawerOpen ? 'secondary' : 'ghost'}
              aria-pressed={contextDrawerOpen}
              aria-label={t('pelago.warroom.toggleDrawer', 'Toggle channel context drawer')}
              onClick={onToggleContextDrawer}
            >
              <PanelRight className="size-3.5" aria-hidden />
            </Button>
          ) : isCodeProjectView && !narrowMode && layout.hasActiveWorktree ? (
            <RightSidebarToggle />
          ) : null}
        </div>
      </header>

      {hubTabs.length > 0 ? (
        <nav
          data-pelago-topbar-sub=""
          aria-label={t('pelago.nav.automations', 'Automations')}
          className="scrollbar-none flex items-center gap-1 overflow-x-auto border-b border-border bg-sidebar px-3 py-1.5 sm:border-b-0 md:hidden"
        >
          {hubTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-current={tab.active ? 'page' : undefined}
              onClick={tab.onClick}
              className={cn(
                'rounded-md px-2.5 py-1 text-2xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                tab.active
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      ) : null}
    </div>
  )
}
