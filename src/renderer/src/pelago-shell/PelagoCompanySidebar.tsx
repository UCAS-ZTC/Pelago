// Unified 240px Company Desk left sidebar replacing Orca's 56px icon rail.
import { Brain, Code2, Crown, Hash, Home, Network, Plus, Zap } from 'lucide-react'
import { hasMacTrafficLights } from '@/app-shell/chrome/app-window-chrome'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { openCodeWorkspaceFromRail } from '@/components/app-rail/pelago-code-workspace-switch'
import { usePelagoRailAttention } from '@/components/app-rail/use-pelago-rail-attention'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { usePelagoOrgTerminology } from '@/components/pelago-org/pelago-org-display'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { openBotGroup, selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import logo from '../../../../resources/logo.svg'
import { PelagoSidebarFooter } from './PelagoSidebarFooter'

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
  activeBotId,
  appVersion,
  statusBarRendered,
  isFullScreen = false,
  onAfterNavigate,
  onOpenWhatsNew,
  onOpenFeedback
}: {
  hostId: string
  bots: readonly Bot[]
  groups: readonly BotGroup[]
  activeBotId: string | null
  appVersion: string
  statusBarRendered: boolean
  isFullScreen?: boolean
  onAfterNavigate?: () => void
  onOpenWhatsNew: () => void
  onOpenFeedback: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeView = useAppStore((s) => s.activeView)
  const ztcSection = useAppStore((s) => s.ztcDashboardSection)
  const repoCount = useAppStore((s) => s.repos.length)
  const activeGroupRoomId = useAppStore(selectActiveBotGroupRoomId)
  const terms = usePelagoOrgTerminology(undefined, hostId)
  const attention = usePelagoRailAttention()
  const macInset = hasMacTrafficLights && !isFullScreen

  const companyName = terms.companyName.trim() || 'Pelago'
  const sortedBots = [...bots].toSorted((a, b) => {
    const ra = normalizeBotOrg(a).role === 'chief' ? 0 : 1
    const rb = normalizeBotOrg(b).role === 'chief' ? 0 : 1
    return ra !== rb ? ra - rb : a.name.localeCompare(b.name)
  })

  const navAndClose = (action: () => void) => {
    action()
    onAfterNavigate?.()
  }

  const isBriefing = activeView === 'ztc-dashboard' && ztcSection === 'cards'
  const isOrg = activeView === 'ztc-dashboard' && ztcSection === 'org'
  const isShared = activeView === 'ztc-dashboard' && ztcSection === 'shared'
  const isProjects =
    (activeView === 'terminal' && activeBotId === null && activeGroupRoomId === null) ||
    activeView === 'tasks' ||
    activeView === 'artifacts'
  const isAutomations =
    (activeView === 'ztc-dashboard' &&
      (ztcSection === 'events' || ztcSection === 'integrations' || ztcSection === 'guide')) ||
    activeView === 'automations' ||
    activeView === 'skills' ||
    activeView === 'plugins'

  const primaryItems = [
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
      onClick: () => runNav((s) => s.openZtcDashboardPage('events'), onAfterNavigate)
    }
  ]

  return (
    <aside
      data-pelago-company-sidebar=""
      aria-label={t('pelago.sidebar.aria', 'Company workspace navigation')}
      className="flex h-full w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground select-none"
    >
      <div
        className={cn(
          'flex h-11 min-h-11 shrink-0 items-center gap-2.5 border-b border-sidebar-border/80 px-3',
          macInset && 'pl-[76px]'
        )}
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
          className="shrink-0 rounded px-1 py-0.5 font-mono text-3xs text-muted-foreground transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-foreground"
        >
          {`v${appVersion}`}
        </button>
      </div>

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 py-2.5">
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
                    ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                    : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/55 hover:text-sidebar-foreground'
                )}
              >
                <Icon className="size-3.5 shrink-0 opacity-85" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.badge ? (
                  <Badge variant="secondary">{item.badge}</Badge>
                ) : item.meta ? (
                  <span className="text-3xs text-muted-foreground tabular-nums">{item.meta}</span>
                ) : null}
              </button>
            )
          })}
        </nav>

        <section className="flex flex-col gap-1">
          <div className="flex items-center justify-between px-2.5">
            <span className="text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t('pelago.sidebar.employees', 'Employees')}
              {sortedBots.length > 0 ? ` · ${sortedBots.length}` : ''}
            </span>
            <button
              type="button"
              aria-label={t('pelago.sidebar.hireEmployee', 'Hire employee')}
              onClick={() => navAndClose(() => useAppStore.getState().openModal('bot-templates'))}
              className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <Plus className="size-3.5" aria-hidden />
            </button>
          </div>

          {sortedBots.length === 0 ? (
            <button
              type="button"
              data-pelago-hire-first=""
              onClick={() => navAndClose(() => useAppStore.getState().openModal('bot-templates'))}
              className="mx-0.5 flex items-center gap-2 rounded-lg border border-dashed border-sidebar-border px-2.5 py-2 text-left text-2xs font-medium text-muted-foreground transition-colors hover:border-primary/45 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <Plus className="size-3.5 shrink-0" aria-hidden />
              <span>{t('pelago.sidebar.hireFirst', 'Hire first employee')}</span>
            </button>
          ) : (
            <div className="flex flex-col gap-0.5">
              {sortedBots.map((bot) => {
                const isChief = normalizeBotOrg(bot).role === 'chief'
                const isActive = activeView === 'terminal' && activeBotId === bot.id
                return (
                  <button
                    key={`${bot.hostId}:${bot.id}`}
                    type="button"
                    data-pelago-employee-row={bot.id}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() =>
                      runNav(() => {
                        void openBotHomeTab(bot)
                      }, onAfterNavigate)
                    }
                    className={cn(
                      'group flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                      isActive
                        ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                        : 'text-sidebar-foreground/85 hover:bg-sidebar-accent/55 hover:text-sidebar-foreground'
                    )}
                  >
                    <BotAvatar bot={bot} className="size-5 shrink-0 rounded-full text-3xs" />
                    <span className="flex min-w-0 flex-1 items-center gap-1 text-xs font-medium">
                      {isChief ? (
                        <Crown className="size-3 shrink-0 text-ztc-chart-3" aria-hidden />
                      ) : null}
                      <span className="truncate">{bot.name}</span>
                    </span>
                    <span className="max-w-16 shrink-0 truncate rounded border border-border/70 bg-background/70 px-1.5 py-0.5 text-3xs text-muted-foreground">
                      {getAgentLabel(bot.agent)}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>

        {groups.length > 0 ? (
          <section className="flex flex-col gap-1">
            <div className="px-2.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t('pelago.sidebar.channels', 'Channels')}
            </div>
            <div className="flex flex-col gap-0.5">
              {groups.map((group) => {
                const isActive = activeView === 'terminal' && activeGroupRoomId === group.id
                return (
                  <button
                    key={`${group.hostId}:${group.id}`}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() =>
                      runNav(() => {
                        void openBotGroup(group)
                      }, onAfterNavigate)
                    }
                    className={cn(
                      'flex h-7 w-full items-center gap-2 rounded-lg px-2.5 text-left text-2xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
                      isActive
                        ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                        : 'text-muted-foreground hover:bg-sidebar-accent/55 hover:text-sidebar-foreground'
                    )}
                  >
                    <Hash className="size-3 shrink-0 opacity-75" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{group.name}</span>
                  </button>
                )
              })}
            </div>
          </section>
        ) : null}
      </div>

      <PelagoSidebarFooter
        activeView={activeView}
        appVersion={appVersion}
        statusBarRendered={statusBarRendered}
        onAfterNavigate={onAfterNavigate}
        onOpenWhatsNew={onOpenWhatsNew}
        onOpenFeedback={onOpenFeedback}
      />
    </aside>
  )
}
