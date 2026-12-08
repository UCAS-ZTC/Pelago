// Top-bar sub-navigation tab lists for Pelago Automations Hub and Shared Brain views.
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import type { Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection, ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'
import type { TopLevelView } from '../../../shared/ui-chrome/ui-chrome-types'

export type PelagoTopBarSubTab = {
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

export function buildPelagoTopBarSubNav({
  activeView,
  ztcSection,
  sharedHubTab,
  isWebClient,
  t
}: {
  activeView: TopLevelView
  ztcSection: ZtcDashboardSection
  sharedHubTab: ZtcSharedHubTab
  isWebClient: boolean
  t: Translate
}): { ariaLabel: string; tabs: PelagoTopBarSubTab[] } {
  if (activeView === 'ztc-dashboard' && ztcSection === 'shared') {
    const selectSharedTab = (tab: ZtcSharedHubTab) => useAppStore.getState().setZtcSharedHubTab(tab)
    return {
      ariaLabel: t('pelago.nav.sharedBrain', 'Shared Brain'),
      tabs: [
        {
          id: 'memory',
          label: t('ztc.shared.tabMemory', 'Shared Memory'),
          active: sharedHubTab === 'memory',
          onClick: () => selectSharedTab('memory')
        },
        {
          id: 'instructions',
          label: t('pelago.shared.tabSoulShort', 'Company SOUL'),
          active: sharedHubTab === 'instructions',
          onClick: () => selectSharedTab('instructions')
        },
        {
          id: 'departments',
          label: t('pelago.shared.tabDeptMemory', 'Dept Memory'),
          active: sharedHubTab === 'departments',
          onClick: () => selectSharedTab('departments')
        },
        {
          id: 'defaults',
          label: t('ztc.shared.tabDefaults', 'Skills & Defaults'),
          active: sharedHubTab === 'defaults',
          onClick: () => selectSharedTab('defaults')
        },
        {
          id: 'models',
          label: t('pelago.shared.tabModelsShort', 'Model Routing'),
          active: sharedHubTab === 'models',
          onClick: () => selectSharedTab('models')
        }
      ]
    }
  }

  const isHubView =
    (activeView === 'ztc-dashboard' &&
      (ztcSection === 'events' || ztcSection === 'integrations' || ztcSection === 'guide')) ||
    activeView === 'automations' ||
    activeView === 'skills' ||
    activeView === 'plugins'

  if (!isHubView) {
    return { ariaLabel: '', tabs: [] }
  }

  return {
    ariaLabel: t('pelago.nav.automations', 'Automations'),
    tabs: [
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
  }
}
