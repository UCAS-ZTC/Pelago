// Primary navigation item builder & Ctrl/Cmd 1-9 shortcut target wiring for PelagoCompanySidebar.
import { useMemo } from 'react'
import { Brain, Code2, Home, Layers, Network, Zap } from 'lucide-react'
import { openCodeWorkspaceFromRail } from '@/components/app-rail/pelago-code-workspace-switch'
import { showHomeCardsRequest } from '@/components/ztc-dashboard/pelago-home-requests'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoPrimaryNavItem } from './PelagoCompanySidebarRail'
import { useSidebarShortcutBadges } from './use-sidebar-shortcut-badges'

export function usePelagoCompanySidebarNav({
  activeView,
  ztcSection,
  ztcSharedHubTab,
  repoCount,
  activeBotId,
  resolvedActiveGroupId,
  homeNeedsYou,
  teamPendingApprovals,
  stableWorkingBots,
  flatSortedBots,
  shortcutsEnabled,
  runNav,
  openBotNav,
  openWorkingBotNav = openBotNav,
  onAfterNavigate
}: {
  activeView: string
  ztcSection: ZtcDashboardSection
  ztcSharedHubTab: string
  repoCount: number
  activeBotId: string | null
  resolvedActiveGroupId: string | null
  homeNeedsYou: number
  teamPendingApprovals: number
  stableWorkingBots: readonly Bot[]
  flatSortedBots: readonly Bot[]
  shortcutsEnabled: boolean
  runNav: (fn: (s: ReturnType<typeof useAppStore.getState>) => void, onAfter?: () => void) => void
  openBotNav: (bot: Bot) => void
  openWorkingBotNav?: (bot: Bot) => void
  onAfterNavigate?: () => void
}): {
  primaryItems: PelagoPrimaryNavItem[]
  badgeIndexById: ReadonlyMap<string, number>
} {
  const t = useTranslate()

  const primaryItems = useMemo<PelagoPrimaryNavItem[]>(() => {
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

    return [
      {
        id: 'briefing',
        label: t('pelago.nav.briefing', 'Briefing'),
        icon: Home,
        active: isBriefing,
        badge: homeNeedsYou > 0 ? homeNeedsYou : null,
        onClick: () =>
          runNav((s) => {
            showHomeCardsRequest.request({})
            s.openZtcDashboardPage('cards')
          }, onAfterNavigate)
      },
      {
        id: 'org',
        label: t('pelago.nav.organization', 'Organization'),
        icon: Network,
        active: isOrg,
        badge: teamPendingApprovals > 0 ? teamPendingApprovals : null,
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
        label: t('pelago.nav.models', 'Model Routing Center'),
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
        // Doing something at a set time is what most people come here for.
        onClick: () => runNav((s) => s.openAutomationsPage(), onAfterNavigate)
      }
    ]
  }, [
    activeBotId,
    activeView,
    homeNeedsYou,
    onAfterNavigate,
    repoCount,
    resolvedActiveGroupId,
    runNav,
    t,
    teamPendingApprovals,
    ztcSection,
    ztcSharedHubTab
  ])

  const shortcutTargets = useMemo(
    () =>
      [
        ...primaryItems.map((item) => ({ id: `nav:${item.id}`, onActivate: item.onClick })),
        ...stableWorkingBots.map((bot) => ({
          id: `working:${bot.id}`,
          onActivate: () => openWorkingBotNav(bot)
        })),
        ...flatSortedBots.map((bot) => ({
          id: `bot:${bot.id}`,
          onActivate: () => openBotNav(bot)
        }))
      ].slice(0, 9),
    [flatSortedBots, openBotNav, openWorkingBotNav, primaryItems, stableWorkingBots]
  )

  const { badgeIndexById } = useSidebarShortcutBadges(shortcutTargets, {
    enabled: shortcutsEnabled
  })

  return { primaryItems, badgeIndexById }
}
