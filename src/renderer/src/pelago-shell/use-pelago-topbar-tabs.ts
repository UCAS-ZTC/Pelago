// Top-bar page title resolution and sub-navigation tab lists for Pelago shell views.
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import type { Translate } from '@/i18n/use-translate'
import { botGroupRoomLabel } from '@/lib/bot-group-room-label'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection, ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type { TopLevelView } from '../../../shared/ui-chrome/ui-chrome-types'

export function resolvePelagoTopBarTitle({
  activeView,
  ztcSection,
  sharedHubTab,
  activeBot,
  activeGroup,
  activeGroupThreadId,
  activeIdeWorkspaceLabel,
  t
}: {
  activeView: TopLevelView
  ztcSection: ZtcDashboardSection
  sharedHubTab?: ZtcSharedHubTab
  activeBot: Bot | null
  activeGroup: BotGroup | null
  activeGroupThreadId: string | null
  activeIdeWorkspaceLabel: string | null
  t: Translate
}): string {
  if (activeBot) {
    return activeBot.name
  }
  if (activeGroup) {
    return `# ${botGroupRoomLabel(activeGroup, activeGroupThreadId ?? undefined)}`
  }
  if (activeView === 'ztc-dashboard') {
    if (ztcSection === 'org') {
      return t('pelago.nav.organization', 'Organization')
    }
    if (ztcSection === 'shared') {
      if (sharedHubTab === 'models') {
        return t('pelago.nav.models', 'Model Routing Center')
      }
      return t('pelago.nav.sharedBrain', 'Shared Brain')
    }
    if (ztcSection === 'pipelines') {
      return t('pelago.nav.pipelines', 'Workflows')
    }
    if (ztcSection === 'events') {
      return t('pelago.nav.events', 'Events')
    }
    if (ztcSection === 'integrations') {
      return t('pelago.nav.integrations', 'Integrations')
    }
    if (ztcSection === 'guide') {
      return t('pelago.nav.playbooks', 'Playbooks')
    }
    return t('pelago.nav.briefing', 'Briefing')
  }
  if (activeView === 'terminal') {
    return activeIdeWorkspaceLabel ?? t('pelago.nav.projects', 'Projects')
  }
  if (activeView === 'automations') {
    return t('pelago.nav.automations', 'Automations')
  }
  if (activeView === 'skills') {
    return t('pelago.nav.skills', 'Skills')
  }
  if (activeView === 'plugins') {
    return t('pelago.nav.plugins', 'Plugins')
  }
  if (activeView === 'tasks') {
    return t('pelago.nav.tasks', 'Tasks')
  }
  if (activeView === 'artifacts') {
    return t('pelago.nav.artifacts', 'Artifacts')
  }
  if (activeView === 'mobile') {
    return t('pelago.nav.mobile', 'Mobile Companion')
  }
  if (activeView === 'space') {
    return t('pelago.nav.diskSpace', 'Disk Space')
  }
  if (activeView === 'settings') {
    return t('pelago.nav.settings', 'Settings')
  }
  return t('pelago.nav.briefing', 'Briefing')
}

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
  cloudCompatEnabled,
  pluginSystemEnabled,
  t
}: {
  activeView: TopLevelView
  ztcSection: ZtcDashboardSection
  sharedHubTab: ZtcSharedHubTab
  isWebClient: boolean
  cloudCompatEnabled?: boolean
  pluginSystemEnabled?: boolean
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
          label: t('pelago.shared.tabSoulShort', 'Company rules'),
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
          id: 'vault',
          label: t('pelago.shared.tabVault', 'Tools and keys'),
          active: sharedHubTab === 'vault',
          onClick: () => selectSharedTab('vault')
        },
        {
          id: 'defaults',
          label: t('ztc.shared.tabDefaults', 'Skills & Defaults'),
          active: sharedHubTab === 'defaults',
          onClick: () => selectSharedTab('defaults')
        },
        {
          id: 'models',
          label: t('pelago.shared.tabModelsShort', 'Model Routing Center'),
          active: sharedHubTab === 'models',
          onClick: () => selectSharedTab('models')
        },
        {
          id: 'approvals',
          label: t('pelago.shared.tabApprovalRules', 'Approval rules'),
          active: sharedHubTab === 'approvals',
          onClick: () => selectSharedTab('approvals')
        }
      ]
    }
  }

  const isHubView =
    (activeView === 'ztc-dashboard' &&
      (ztcSection === 'pipelines' ||
        ztcSection === 'events' ||
        ztcSection === 'integrations' ||
        ztcSection === 'guide')) ||
    activeView === 'automations' ||
    activeView === 'skills' ||
    activeView === 'plugins'

  if (!isHubView) {
    return { ariaLabel: '', tabs: [] }
  }

  const storeSettings = useAppStore.getState().settings
  const effectiveCloudCompat =
    cloudCompatEnabled ?? storeSettings?.pelagoCloudCompatEnabled === true
  const effectivePluginSystem =
    pluginSystemEnabled ?? storeSettings?.pluginSystemEnabled === true
  const showPluginsTab = !isWebClient && effectiveCloudCompat && effectivePluginSystem

  return {
    ariaLabel: t('pelago.nav.automations', 'Automations'),
    tabs: [
      {
        id: 'automations',
        label: t('pelago.nav.schedules', 'Overview'),
        active: activeView === 'automations',
        onClick: () => runNav((s) => s.openAutomationsPage())
      },
      {
        id: 'pipelines',
        label: t('pelago.nav.pipelines', 'Workflows'),
        active: activeView === 'ztc-dashboard' && ztcSection === 'pipelines',
        onClick: () => runNav((s) => s.openZtcDashboardPage('pipelines'))
      },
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
        id: 'skills',
        label: t('pelago.nav.skills', 'Skills'),
        active: activeView === 'skills',
        onClick: () => runNav((s) => s.openSkillsPage())
      },
      ...(showPluginsTab
        ? [
            {
              id: 'plugins',
              label: t('pelago.nav.plugins', 'Plugins'),
              active: activeView === 'plugins',
              onClick: () => runNav((s) => s.openPluginsPage())
            }
          ]
        : []),
      {
        id: 'guide',
        label: t('pelago.nav.playbooks', 'Playbooks'),
        active: activeView === 'ztc-dashboard' && ztcSection === 'guide',
        onClick: () => runNav((s) => s.openZtcDashboardPage('guide'))
      }
    ]
  }
}
