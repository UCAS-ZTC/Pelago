// @vitest-environment happy-dom
// Every way to a page lands on a page that exists: saved ids, links into Settings, both searches, the start-up check
// and the buttons of other pages. The store is the real one.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getPelagoNavigationQuickActions } from '@/components/cmd-j/pelago-navigation-quick-actions'
import { ONLINE_PROVIDERS } from '@/components/tools-page/online-service-rows'
import { ONLINE_SERVICE_ANCHORS } from '@/components/tools-page/online-services-search'
import { openRestartCheckFindingTarget } from '@/components/ztc-dashboard/pelago-restart-check-actions'
import { pelagoFormerNames } from '@/pelago-shell/pelago-former-names'
import {
  pelagoPlaceName,
  pelagoPlaceOf,
  pelagoPlacesOfGroup,
  showPelagoPlace,
  type PelagoPlace
} from '@/pelago-shell/pelago-page-places'
import { useAppStore } from '@/store/index'
import type { PelagoRestartCheckFinding } from '../../../../../shared/ztc-bots/pelago-restart-check-contract'
import { openModelRoutingCenter } from './open-model-routing-center'
import { openOutsideConnection, OUTSIDE_CONNECTION_ANCHORS } from './open-outside-connection'
import { openToolsPage } from './open-tools-page'
import { isFormerSettingsPane, openPageOfFormerSettings } from './open-whole-page'
import { resolveCloudSafeSettingsTarget } from './pelago-cloud-compat-settings-quarantine'
import { buildPelagoDomainJumps, getMatchingPelagoDomainJumps } from './pelago-settings-domain-jumps'
import { isPelagoSecondarySettingsSection } from './pelago-settings-groups'
import {
  BROWSER_CLIENT_HOSTED_REMOTE_SETTINGS_TARGET_ID,
  BROWSER_SSH_WORKSPACE_ROUTING_SETTINGS_TARGET_ID,
  BROWSER_TERMINAL_LINK_ACTIONS_SETTINGS_TARGET_ID,
  BROWSER_USER_AGENT_SETTINGS_TARGET_ID,
  CODEX_TERMINAL_SERVER_ISOLATION_SETTINGS_TARGET_ID,
  FULL_DISK_ACCESS_SETTINGS_TARGET_ID,
  GLOBAL_WORKTREE_VISIBILITY_SETTINGS_TARGET_ID,
  NODE_DIST_MIRROR_SETTINGS_TARGET_ID,
  SETTINGS_NAV_TARGETS,
  type SettingsNavTarget
} from './settings-navigation-types'
import { buildSettingsNavigationMetadata } from './useSettingsNavigationMetadata'

const english = ((_key: string, fallback: string) => fallback) as never
const PLUGINS_ON = { isWebClient: false, cloudCompatEnabled: true, pluginSystemEnabled: true }
const PLACES: PelagoPlace[] = [
  ...(['policies', 'automations', 'models-tools'] as const).flatMap((group) =>
    pelagoPlacesOfGroup(group, PLUGINS_ON)
  ),
  'playbooks'
]
/** The runs are inside the page of automations, which opens them by itself. */
const pageOf = (place: PelagoPlace): PelagoPlace => (place === 'runs' ? 'automations' : place)
const here = (): PelagoPlace | null => {
  const s = useAppStore.getState()
  return pelagoPlaceOf({
    activeView: s.activeView,
    ztcSection: s.ztcDashboardSection,
    sharedHubTab: s.ztcSharedHubTab
  })
}
const arrives = (place: PelagoPlace): Promise<void> =>
  vi.waitFor(() => expect(here()).toBe(pageOf(place)))

const before = useAppStore.getState()
beforeEach(() => {
  useAppStore.setState(
    {
      ...before,
      activeView: 'terminal',
      ztcDashboardSection: 'cards',
      ztcSharedHubTab: 'memory',
      settings: {
        ...before.settings,
        pelagoCloudCompatEnabled: true,
        pluginSystemEnabled: true,
        floatingWorkspaceInSettings: true
      } as never
    },
    true
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  useAppStore.setState(before, true)
})

describe('every page with a tab', () => {
  it.each(PLACES)('opens: %s', (place) => {
    showPelagoPlace(place)
    expect(here()).toBe(pageOf(place))
  })

  it.each(getPelagoNavigationQuickActions().flatMap(({ id, place }) => (place ? [[id, place] as const] : [])))(
    'is opened by Ctrl+K: %s',
    async (id, place) => {
      const action = getPelagoNavigationQuickActions().find((entry) => entry.id === id)
      await action!.run({} as never)
      await arrives(place)
    }
  )

  it('has an entry in both searches, and no entry stands there twice', () => {
    const actions = getPelagoNavigationQuickActions()
    const jumps = buildPelagoDomainJumps(english, true)
    for (const place of PLACES) {
      expect(jumps.filter((jump) => jump.place === place)).toHaveLength(1)
      if (place !== 'plugins') {
        expect(actions.filter((action) => action.place === place)).toHaveLength(1)
      }
    }
    for (const ids of [actions.map(({ id }) => id), jumps.map(({ id }) => id)]) {
      expect(new Set(ids).size).toBe(ids.length)
    }
  })

  it.each(buildPelagoDomainJumps(english, true).flatMap(({ id, place }) => (place ? [[id, place] as const] : [])))(
    'is opened by the search in Settings: %s',
    async (id, place) => {
      buildPelagoDomainJumps(english, true).find((jump) => jump.id === id)!.run()
      await arrives(place)
    }
  )
})

describe('the former names', () => {
  it.each(PLACES.flatMap((place) => pelagoFormerNames(place).map((name) => [name, place] as const)))(
    '"%s" finds %s in both searches',
    (name, place) => {
      const found = getPelagoNavigationQuickActions().find(({ verbKeywords }) => verbKeywords.includes(name))
      expect(found?.place).toBe(place)
      expect(getMatchingPelagoDomainJumps(name, false, english).map((jump) => jump.place)).toContain(place)
    }
  )

  it.each(['\u7b49\u6211\u62cd\u677f', '\u6628\u5929\u81f3\u4eca', '\u6b63\u5728\u5904\u7406'])(
    'of parts of the first pages still find them: %s',
    (old) => {
      expect(getPelagoNavigationQuickActions().some(({ verbKeywords }) => verbKeywords.includes(old))).toBe(true)
      expect(getMatchingPelagoDomainJumps(old, false, english).length).toBeGreaterThan(0)
    }
  )
})

describe('the online services', () => {
  it.each(ONLINE_PROVIDERS)('are found by name and open the list of tools: %s', async (provider) => {
    const action = getPelagoNavigationQuickActions().find(({ id }) => id === `pelago-open-online-${provider}`)
    await action!.run({} as never)
    await arrives('tools')
    expect(getMatchingPelagoDomainJumps(action!.title.split(' ')[0]!, false, english).map(({ id }) => id)).toContain(
      `jump-online-${provider}`
    )
  })
})

describe('the ids of Settings', () => {
  const sections = new Set(
    buildSettingsNavigationMetadata(
      {
        isMac: true,
        isWindows: true,
        isWindowsTerminalHost: true,
        isLocalWindowsHost: true,
        isWebClient: false,
        botsEnabled: true,
        hostQueuesMessages: true,
        managedBrowserCreationEnabled: true,
        mobileEmulatorCreationEnabled: true,
        worktreeCardStyleInSettings: true,
        floatingWorkspaceInSettings: true,
        floatingWorkspaceShortcutsActive: true,
        isDev: true,
        isLinearConnected: true,
        pelagoCloudCompatEnabled: true,
        repos: []
      } as never,
      english
    ).map(({ id }) => id)
  )
  /** One page for each project and employee, and a guide that only the original program builds: the page falls back. */
  const WITHOUT_SECTION: readonly SettingsNavTarget[] = ['repo', 'setup-guide']

  it.each(SETTINGS_NAV_TARGETS)('%s leads to a page that exists', async (pane) => {
    const store = useAppStore.getState()
    store.openSettingsTarget({ pane, repoId: null })
    store.openSettingsPage()
    const target = useAppStore.getState().settingsNavigationTarget!
    expect(target.pane).toBe(pane)
    if (isFormerSettingsPane(pane)) {
      expect(sections.has(pane)).toBe(false)
      openPageOfFormerSettings(target)
      await arrives('tools')
      return
    }
    expect(useAppStore.getState().activeView).toBe('settings')
    expect(sections.has(pane) || WITHOUT_SECTION.includes(pane)).toBe(true)
    // Without the cloud mode, the parts that need it lead to the first page of Settings.
    const { paneSectionId } = resolveCloudSafeSettingsTarget(target, pane, false)
    expect(sections.has(paneSectionId) || WITHOUT_SECTION.includes(pane)).toBe(true)
  })

  it.each(Object.entries(ONLINE_SERVICE_ANCHORS))('an anchor of %s opens that service', async (provider, anchor) => {
    openPageOfFormerSettings({ pane: 'integrations', repoId: null, sectionId: anchor })
    await arrives('tools')
    expect(ONLINE_PROVIDERS).toContain(provider)
  })

  it.each([
    'cli',
    'share-computer',
    'default-runtime',
    'accounts-grok',
    'ephemeral-vms',
    'wsl-hosts',
    'browser-extensions',
    BROWSER_CLIENT_HOSTED_REMOTE_SETTINGS_TARGET_ID,
    BROWSER_SSH_WORKSPACE_ROUTING_SETTINGS_TARGET_ID,
    BROWSER_TERMINAL_LINK_ACTIONS_SETTINGS_TARGET_ID,
    BROWSER_USER_AGENT_SETTINGS_TARGET_ID,
    CODEX_TERMINAL_SERVER_ISOLATION_SETTINGS_TARGET_ID,
    FULL_DISK_ACCESS_SETTINGS_TARGET_ID,
    GLOBAL_WORKTREE_VISIBILITY_SETTINGS_TARGET_ID,
    NODE_DIST_MIRROR_SETTINGS_TARGET_ID,
    ...Object.values(OUTSIDE_CONNECTION_ANCHORS)
  ])('the anchor %s is still in the source of Settings', (anchor) => {
    const found = execFileSync(
      'git',
      ['grep', '-lF', `'${anchor}'`, '--', 'src/renderer/src'],
      { cwd: join(__dirname, '../../../../../..'), encoding: 'utf8' }
    )
    expect(found.split('\n').some((file) => file !== '' && !file.includes('.test.'))).toBe(true)
  })

  it.each(['other-teams', 'webhook'] as const)('%s is in Settings under "Advanced"', (which) => {
    openOutsideConnection(which)
    expect(useAppStore.getState()).toMatchObject({
      activeView: 'settings',
      settingsNavigationTarget: { pane: 'advanced', sectionId: OUTSIDE_CONNECTION_ANCHORS[which] }
    })
  })

  it('shows the voice settings without "Advanced options", since chats show a microphone', () => {
    expect(isPelagoSecondarySettingsSection('voice')).toBe(false)
  })
})

describe('buttons and notices', () => {
  const OFFICE = { kind: 'environment', environmentId: 'office' } as const
  it.each([
    ['one tool of another computer', () => openToolsPage({ target: OFFICE, toolId: 't1' }), 'tools'],
    ['the list', () => openToolsPage(), 'tools'],
    ['adding a tool', () => openToolsPage({ add: true }), 'tools'],
    ['the models', () => openModelRoutingCenter(), 'models']
  ] as const)('lead to %s', async (_what, open, place) => {
    open()
    await arrives(place)
  })

  const SETTINGS_OF = {
    storage_settings: 'advanced',
    agents_settings: 'agents',
    accounts_settings: 'accounts',
    employee_settings: 'bots'
  } as const
  it.each(Object.entries(SETTINGS_OF))('the start-up check opens Settings for %s', (kind, pane) => {
    openRestartCheckFindingTarget(
      { actionTarget: { kind, botId: 'mei' } } as unknown as PelagoRestartCheckFinding,
      { hostId: 'local', onNavigateSection: vi.fn() }
    )
    expect(useAppStore.getState()).toMatchObject({
      activeView: 'settings',
      settingsNavigationTarget: { pane }
    })
  })

  it.each([
    [{ kind: 'model_routing' }, 'models'],
    [{ kind: 'company_tools', subTab: 'mcp', toolId: 't1' }, 'tools'],
    [{ kind: 'company_tools', subTab: 'vault', toolId: 't2' }, 'tools'],
    [{ kind: 'company_tools', subTab: 'providers' }, 'tools'],
    [{ kind: 'workflow', pipelineId: 'p1' }, 'workflows'],
    [{ kind: 'event_rule', ruleId: 'r1' }, 'events']
  ] as const)('the start-up check opens the page of %j', async (actionTarget, place) => {
    openRestartCheckFindingTarget({ actionTarget } as unknown as PelagoRestartCheckFinding, {
      hostId: 'local',
      onNavigateSection: (section) => useAppStore.getState().openZtcDashboardPage(section)
    })
    await arrives(place)
  })

  it('name every page as its tab does', () => {
    expect(new Set(PLACES.map((place) => pelagoPlaceName(place, english))).size).toBe(PLACES.length)
  })
})
