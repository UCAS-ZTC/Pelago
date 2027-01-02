// Primary navigation item builder & Ctrl/Cmd 1-9 shortcut target wiring for PelagoCompanySidebar.
import { useMemo } from 'react'
import { BookOpen, Code2, Home, Layers, Network, Zap } from 'lucide-react'
import { openCodeWorkspaceFromRail } from '@/components/app-rail/pelago-code-workspace-switch'
import { showHomeCardsRequest } from '@/components/ztc-dashboard/pelago-home-requests'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection, ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoPrimaryNavItem } from './PelagoCompanySidebarRail'
import {
  pelagoGroupName,
  pelagoGroupOf,
  pelagoPlaceOf,
  showPelagoPlace,
  type PelagoPageGroup,
  type PelagoPlace
} from './pelago-page-places'
import { useSidebarShortcutBadges } from './use-sidebar-shortcut-badges'

export function usePelagoCompanySidebarNav({
  activeView,
  ztcSection,
  ztcSharedHubTab,
  repoCount,
  activeBotId,
  resolvedActiveGroupId,
  homeNeedsYou,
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
  ztcSharedHubTab: ZtcSharedHubTab
  repoCount: number
  activeBotId: string | null
  resolvedActiveGroupId: string | null
  homeNeedsYou: number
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
    const group = pelagoGroupOf(
      pelagoPlaceOf({ activeView, ztcSection, sharedHubTab: ztcSharedHubTab })
    )
    const isProjects =
      (activeView === 'terminal' && activeBotId === null && resolvedActiveGroupId === null) ||
      activeView === 'tasks' ||
      activeView === 'artifacts'
    const openLast = (of: PelagoPageGroup, otherwise: PelagoPlace) =>
      runNav((s) => {
        const last = pelagoPlaceOf({
          activeView: 'ztc-dashboard',
          ztcSection: 'shared',
          sharedHubTab: s.ztcSharedHubTab
        })
        // The tab stays as it was left, also a department chosen for the memory.
        if (pelagoGroupOf(last) === of) {
          s.openZtcDashboardPage('shared')
        } else {
          showPelagoPlace(otherwise)
        }
      }, onAfterNavigate)

    return [
      {
        id: 'briefing',
        label: t('pelago.nav.briefing', 'Briefing'),
        icon: Home,
        active: activeView === 'ztc-dashboard' && ztcSection === 'cards',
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
        active: activeView === 'ztc-dashboard' && ztcSection === 'org',
        badge: homeNeedsYou > 0 ? homeNeedsYou : null,
        onClick: () => runNav((s) => s.openZtcDashboardPage('org'), onAfterNavigate)
      },
      {
        id: 'policies',
        label: pelagoGroupName('policies', t),
        icon: BookOpen,
        active: group === 'policies',
        onClick: () => openLast('policies', 'policies')
      },
      {
        id: 'automations',
        label: pelagoGroupName('automations', t),
        icon: Zap,
        active: group === 'automations',
        // Doing something at a set time is what most people come here for.
        onClick: () => runNav((s) => s.openAutomationsPage(), onAfterNavigate)
      },
      {
        id: 'models-tools',
        label: pelagoGroupName('models-tools', t),
        icon: Layers,
        active: group === 'models-tools',
        onClick: () => openLast('models-tools', 'models')
      },
      // Last, so that the first project does not move the other entrances and their Ctrl+number. Without a project,
      // the coding view at the foot of the rail is the way in.
      ...(repoCount > 0
        ? [
            {
              id: 'projects',
              label: t('pelago.nav.projects', 'Projects'),
              icon: Code2,
              active: isProjects,
              meta: String(repoCount),
              onClick: () => runNav(() => openCodeWorkspaceFromRail(useAppStore), onAfterNavigate)
            }
          ]
        : [])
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
