// The pages of the company window: which entrance of the left rail each belongs to, its tab there, and how it is opened.
// Everything that leads to a page or names one (rail, tabs, both searches, "moved to" line) asks here.
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { openAutomationsRunsPage } from '@/components/automations/overview/automatic-work-requests'
import type { Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection, ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'
import type { TopLevelView } from '../../../shared/ui-chrome/ui-chrome-types'

export type PelagoPlace =
  | 'policies'
  | 'memory'
  | 'approvals'
  | 'defaults'
  | 'automations'
  | 'runs'
  | 'workflows'
  | 'events'
  | 'playbooks'
  | 'models'
  | 'tools'
  | 'chat-apps'
  | 'skills'
  | 'plugins'

export type PelagoPageGroup = 'policies' | 'automations' | 'models-tools'

const GROUP_OF: Record<PelagoPlace, PelagoPageGroup> = {
  policies: 'policies',
  memory: 'policies',
  approvals: 'policies',
  defaults: 'policies',
  automations: 'automations',
  runs: 'automations',
  workflows: 'automations',
  events: 'automations',
  playbooks: 'automations',
  models: 'models-tools',
  tools: 'models-tools',
  'chat-apps': 'models-tools',
  skills: 'models-tools',
  plugins: 'models-tools'
}

const PLACE_OF_TAB: Record<ZtcSharedHubTab, PelagoPlace> = {
  instructions: 'policies',
  memory: 'memory',
  departments: 'memory',
  approvals: 'approvals',
  defaults: 'defaults',
  models: 'models',
  tools: 'tools',
  'chat-apps': 'chat-apps'
}

const PLACE_OF_SECTION: Partial<Record<ZtcDashboardSection, PelagoPlace>> = {
  pipelines: 'workflows',
  events: 'events',
  guide: 'playbooks'
}

/** Null on a page that has no tabs: Briefing, Organization, chats, projects, Settings. */
export function pelagoPlaceOf(at: {
  activeView: string
  ztcSection: ZtcDashboardSection
  sharedHubTab: ZtcSharedHubTab
}): PelagoPlace | null {
  const { activeView, ztcSection, sharedHubTab } = at
  if (activeView === 'automations' || activeView === 'skills' || activeView === 'plugins') {
    return activeView
  }
  if (activeView !== 'ztc-dashboard') {
    return null
  }
  return ztcSection === 'shared'
    ? PLACE_OF_TAB[sharedHubTab]
    : (PLACE_OF_SECTION[ztcSection] ?? null)
}

export function useCurrentPelagoPlace(): PelagoPlace | null {
  return useAppStore((s) =>
    pelagoPlaceOf({
      activeView: s.activeView,
      ztcSection: s.ztcDashboardSection,
      sharedHubTab: s.ztcSharedHubTab
    })
  )
}

export function pelagoGroupOf(place: PelagoPlace | null): PelagoPageGroup | null {
  return place ? GROUP_OF[place] : null
}

export function pelagoGroupName(group: PelagoPageGroup, t: Translate): string {
  switch (group) {
    case 'policies':
      return t('pelago.nav.policies', 'Policies & Knowledge')
    case 'automations':
      return t('pelago.nav.automations', 'Automations')
    case 'models-tools':
      return t('pelago.nav.modelsAndTools', 'Models & Tools')
  }
}

export function pelagoPlaceName(place: PelagoPlace, t: Translate): string {
  switch (place) {
    case 'policies':
      return t('pelago.page.companyPolicies', 'Company policies')
    case 'memory':
      return t('pelago.page.memory', 'Memory')
    case 'approvals':
      return t('pelago.shared.tabApprovalRules', 'Approval rules')
    case 'defaults':
      return t('pelago.page.newEmployeeDefaults', 'New employee defaults')
    case 'automations':
      return t('pelago.automatic.tabAll', 'All')
    case 'runs':
      return t('auto.components.automations.AutomationListToolbar.runs', 'Runs')
    case 'workflows':
      return t('pelago.nav.pipelines', 'Workflows')
    case 'events':
      return t('pelago.nav.events', 'Events')
    case 'playbooks':
      return t('pelago.nav.playbooks', 'Playbooks')
    case 'models':
      return t('pelago.page.models', 'Models')
    case 'tools':
      return t('pelago.page.tools', 'Tools')
    case 'chat-apps':
      return t('pelago.page.chatApps', 'Chat apps')
    case 'skills':
      return t('pelago.nav.skills', 'Skills')
    case 'plugins':
      return t('pelago.nav.plugins', 'Plugins')
  }
}

/** "Models & Tools › Tools", as the owner clicks there. */
export function pelagoPlacePath(place: PelagoPlace, t: Translate): string {
  return `${pelagoGroupName(GROUP_OF[place], t)} \u203a ${pelagoPlaceName(place, t)}`
}

const TAB_OF: Partial<Record<PelagoPlace, ZtcSharedHubTab>> = {
  policies: 'instructions',
  memory: 'memory',
  approvals: 'approvals',
  defaults: 'defaults',
  models: 'models',
  tools: 'tools',
  'chat-apps': 'chat-apps'
}

/** Opens the page in the window as it is; `openCompanyPage` around it also leaves the engineering view. */
export function showPelagoPlace(place: PelagoPlace): void {
  const store = useAppStore.getState()
  const sharedTab = TAB_OF[place]
  if (sharedTab) {
    store.openZtcDashboardPage('shared', { sharedTab })
    return
  }
  switch (place) {
    case 'runs':
      openAutomationsRunsPage()
      return
    case 'workflows':
      store.openZtcDashboardPage('pipelines')
      return
    case 'events':
      store.openZtcDashboardPage('events')
      return
    case 'playbooks':
      store.openZtcDashboardPage('guide')
      return
    case 'skills':
      store.openSkillsPage()
      return
    case 'plugins':
      store.openPluginsPage()
      return
    default:
      store.openAutomationsPage()
  }
}

/** The same out of Settings, which asks first when something there is not saved. */
export function goToPelagoPlace(place: PelagoPlace): void {
  navigateFromRail(() => {
    const store = useAppStore.getState()
    if (store.activeView === 'settings') {
      store.closeSettingsPage()
    }
    showPelagoPlace(place)
  })
}

/** Plugins come from the cloud of the original program: a tab only for who switched that on. */
export type PelagoPluginsShown = {
  isWebClient: boolean
  cloudCompatEnabled: boolean
  pluginSystemEnabled: boolean
}

export function pelagoPlacesOfGroup(
  group: PelagoPageGroup,
  { isWebClient, cloudCompatEnabled, pluginSystemEnabled }: PelagoPluginsShown
): PelagoPlace[] {
  switch (group) {
    case 'policies':
      return ['policies', 'memory', 'approvals', 'defaults']
    case 'automations':
      return ['automations', 'runs', 'workflows', 'events']
    case 'models-tools': {
      const hasPlugins = !isWebClient && cloudCompatEnabled && pluginSystemEnabled
      return ['models', 'tools', 'chat-apps', 'skills', ...(hasPlugins ? (['plugins'] as const) : [])]
    }
  }
}

/** The name above the page in the top bar. */
export function resolvePelagoTopBarTitle({
  activeView,
  ztcSection,
  sharedHubTab,
  entityName,
  activeIdeWorkspaceLabel,
  t
}: {
  activeView: TopLevelView
  ztcSection: ZtcDashboardSection
  sharedHubTab: ZtcSharedHubTab
  /** The employee or group whose chat is open. */
  entityName: string | null
  activeIdeWorkspaceLabel: string | null
  t: Translate
}): string {
  if (entityName !== null) {
    return entityName
  }
  const group = pelagoGroupOf(pelagoPlaceOf({ activeView, ztcSection, sharedHubTab }))
  if (group) {
    return pelagoGroupName(group, t)
  }
  switch (activeView) {
    case 'ztc-dashboard':
      return ztcSection === 'org'
        ? t('pelago.nav.organization', 'Organization')
        : t('pelago.nav.briefing', 'Briefing')
    case 'terminal':
      return activeIdeWorkspaceLabel ?? t('pelago.nav.projects', 'Projects')
    case 'tasks':
      return t('pelago.nav.tasks', 'Tasks')
    case 'artifacts':
      return t('pelago.nav.artifacts', 'Artifacts')
    case 'mobile':
      return t('pelago.nav.mobile', 'Mobile Companion')
    case 'space':
      return t('pelago.nav.diskSpace', 'Disk Space')
    case 'settings':
      return t('pelago.nav.settings', 'Settings')
    default:
      return t('pelago.nav.briefing', 'Briefing')
  }
}
