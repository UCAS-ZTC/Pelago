// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getEffectivePelagoWorkspaceTier,
  setPelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { AppearanceStatusBarSection } from '@/components/settings/appearance/AppearanceStatusBarSection'
import { useWorktreeJumpPaletteProjectTargets } from '@/components/worktree-jump/workspaces/use-worktree-jump-palette-project-targets'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeLeftOpen,
  setPelagoIdeLeftTab
} from '@/pelago-shell/pelago-ide-layout-store'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { getPelagoExperienceModeQuickActions } from './pelago-experience-mode-quick-actions'
import { getPelagoNavigationQuickActions } from './pelago-navigation-quick-actions'
import { getPelagoQuotaStyleQuickActions } from './pelago-quota-quick-actions'
import type { CmdJQuickActionContext } from './quick-action-context'

vi.mock('@/pelago-shell/PelagoAppearanceShellControls', () => ({
  PelagoStatusBarModeSetting: () => <div data-testid="pelago-status-bar-mode-stub" />
}))

function makeContext(overrides: Partial<CmdJQuickActionContext> = {}): CmdJQuickActionContext {
  return {
    activeView: 'ztc-dashboard',
    activeWorktreeId: null,
    activeWorktree: null,
    isLoading: false,
    sshStatus: null,
    runtimeMode: 'local-desktop',
    activeGroupId: null,
    openNewBrowserTab: vi.fn(async () => {}),
    openBrowserUrl: vi.fn(async () => {}),
    openNewMarkdownFile: vi.fn(async () => {}),
    openNewTerminalTab: vi.fn(async () => {}),
    openCreateWorkspace: vi.fn(),
    deleteActiveWorkspace: vi.fn(),
    openAddQuickCommand: vi.fn(),
    ...overrides
  }
}

beforeEach(() => {
  setPelagoWorkspaceTier('simple')
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/tmp/pelago-test'),
      pelagoCloudCompatEnabled: false,
      pelagoEnabledExternalAgents: []
    },
    settingsSearchQuery: ''
  })
})

afterEach(() => {
  cleanup()
  setPelagoWorkspaceTier('simple')
})

describe('[P1-13] Ctrl+K quick actions & Appearance Status Bar Plan A / Company Mode policies', () => {
  it('gates pelago-open-plugins and pelago-toggle-code-sidebar-mode availability accurately', () => {
    const actions = getPelagoNavigationQuickActions()
    const openPlugins = actions.find((a) => a.id === 'pelago-open-plugins')!
    const toggleSidebar = actions.find((a) => a.id === 'pelago-toggle-code-sidebar-mode')!

    expect(openPlugins.isAvailable(makeContext())).toEqual({
      available: false,
      reason: 'client-action-unsupported'
    })
    expect(toggleSidebar.isAvailable(makeContext({ activeView: 'ztc-dashboard' }))).toEqual({
      available: false,
      reason: 'no-active-workspace'
    })
    expect(
      toggleSidebar.isAvailable(
        makeContext({ activeView: 'terminal', activeWorktreeId: 'wt-project-1' })
      )
    ).toEqual({ available: true })

    useAppStore.setState((state) => ({
      settings: state.settings
        ? { ...state.settings, pelagoCloudCompatEnabled: true, pluginSystemEnabled: false }
        : state.settings
    }))
    expect(openPlugins.isAvailable(makeContext())).toEqual({
      available: false,
      reason: 'client-action-unsupported'
    })

    useAppStore.setState((state) => ({
      settings: state.settings
        ? { ...state.settings, pelagoCloudCompatEnabled: true, pluginSystemEnabled: true }
        : state.settings
    }))
    expect(openPlugins.isAvailable(makeContext())).toEqual({ available: true })

    // In Engineering Mode, Toggle Code Sidebar Mode is only available when leftTab === 'worktrees'.
    setPelagoWorkspaceTier('pro')
    setPelagoIdeLeftTab('explorer')
    expect(
      toggleSidebar.isAvailable(
        makeContext({ activeView: 'terminal', activeWorktreeId: 'wt-project-1' })
      )
    ).toEqual({ available: false, reason: 'no-active-workspace' })

    setPelagoIdeLeftTab('worktrees')
    setPelagoIdeLeftOpen(false)
    expect(
      toggleSidebar.isAvailable(
        makeContext({ activeView: 'terminal', activeWorktreeId: 'wt-project-1' })
      )
    ).toEqual({ available: true })
    void toggleSidebar.run(makeContext({ activeView: 'terminal', activeWorktreeId: 'wt-project-1' }))
    expect(getPelagoIdeLayoutState().leftOpen).toBe(true)
  })

  it('[P2-51b] switches from Engineering Mode to Company Mode when navigating to Company pages via Ctrl+K', async () => {
    setPelagoWorkspaceTier('pro')
    useAppStore.setState({ activeView: 'terminal', ztcDashboardSection: 'cards' })

    const actions = getPelagoNavigationQuickActions()
    const openSharedBrain = actions.find((a) => a.id === 'pelago-open-shared-brain')!
    await openSharedBrain.run(makeContext({ activeView: 'terminal', activeWorktreeId: 'wt-1' }))
    expect(getEffectivePelagoWorkspaceTier()).toBe('simple')
    expect(useAppStore.getState().activeView).toBe('ztc-dashboard')
    expect(useAppStore.getState().ztcDashboardSection).toBe('shared')

    // Standalone Pelago mode routes pelago-open-schedules to unified SOP Pipelines; cloud-compat opens legacy Automations.
    setPelagoWorkspaceTier('pro')
    const openSchedules = actions.find((a) => a.id === 'pelago-open-schedules')!
    await openSchedules.run(makeContext({ activeView: 'terminal', activeWorktreeId: 'wt-1' }))
    expect(getEffectivePelagoWorkspaceTier()).toBe('simple')
    expect(useAppStore.getState().activeView).toBe('ztc-dashboard')
    expect(useAppStore.getState().ztcDashboardSection).toBe('pipelines')

    useAppStore.setState((state) => ({
      settings: state.settings
        ? { ...state.settings, pelagoCloudCompatEnabled: true }
        : state.settings
    }))
    await openSchedules.run(makeContext())
    expect(useAppStore.getState().activeView).toBe('automations')
  })

  it('omits Sidebar Quotas Pill copy in pelago-statusbar-hidden when pelagoEnabledExternalAgents is empty', () => {
    const actions = getPelagoExperienceModeQuickActions()
    const hideAction = actions.find((a) => a.id === 'pelago-statusbar-hidden')!
    expect(hideAction.title).not.toMatch(/Sidebar Quotas Pill/i)
    expect(hideAction.description).not.toMatch(/Quotas pill/i)

    useAppStore.setState((state) => ({
      settings: state.settings
        ? { ...state.settings, pelagoEnabledExternalAgents: ['claude'] }
        : state.settings
    }))
    expect(hideAction.title).toMatch(/Sidebar Quotas Pill/i)
  })

  it('labels quota style actions as Company Mode Status Bar and refuses to silently switch out of Engineering Mode', async () => {
    const actions = getPelagoQuotaStyleQuickActions()
    for (const action of actions) {
      expect(action.title).toMatch(/^Company Mode Status Bar:/i)
    }

    setPelagoWorkspaceTier('pro')
    const dockAction = actions.find((a) => a.id === 'pelago-statusbar-style-dock')!
    expect(dockAction.isAvailable(makeContext())).toEqual({
      available: false,
      reason: 'client-action-unsupported'
    })
    const result = await dockAction.run(makeContext())
    expect(result).toEqual({ status: 'unavailable', reason: 'client-action-unsupported' })
    expect(getEffectivePelagoWorkspaceTier()).toBe('pro')

    setPelagoWorkspaceTier('simple')
    expect(dockAction.isAvailable(makeContext())).toEqual({ available: true })
  })

  it('hides usage percentage/format controls when no external agents are enabled and marks engineering-only toggles in Company Mode', () => {
    const settingsOff = {
      ...getDefaultSettings('/tmp/pelago-test'),
      pelagoEnabledExternalAgents: [] as never[]
    }
    const { rerender } = render(
      <AppearanceStatusBarSection settings={settingsOff} forceVisiblePrimary />
    )
    expect(screen.queryByText(/Usage percentages/i)).toBeNull()
    expect(screen.queryByText(/Usage format/i)).toBeNull()
    expect(screen.getAllByText(/Shown in Engineering Mode or Compact Bar/i).length).toBeGreaterThan(0)

    const settingsOn = {
      ...getDefaultSettings('/tmp/pelago-test'),
      pelagoEnabledExternalAgents: ['claude'] as never[]
    }
    setPelagoWorkspaceTier('pro')
    rerender(<AppearanceStatusBarSection settings={settingsOn} forceVisiblePrimary />)
    expect(screen.queryByText(/Shown in Engineering Mode or Compact Bar/i)).toBeNull()
    expect(screen.getByText(/Usage percentages/i)).toBeTruthy()
    expect(screen.getByText(/Usage format/i)).toBeTruthy()
  })

  it('[Bug #8] refreshes Cmd+J actionResults copy when pelagoEnabledExternalAgents toggles', () => {
    function PaletteProbe({ settings }: { settings: GlobalSettings }): React.JSX.Element {
      const targets = useWorktreeJumpPaletteProjectTargets({
        settings,
        settingsSections: [],
        pluginCommands: [],
        pluginNewFiles: [],
        workspaces: [],
        repos: [],
        worktreesByRepo: {},
        pendingVmRepoIds: new Set(),
        detectedWorktreesByRepo: {},
        worktreeVisibilityDefaultsByHost: {},
        pendingWorktreeCreations: {},
        projectGroups: [],
        projects: [],
        projectHostSetups: [],
        hasQuery: false,
        deferredQuery: '',
        filterPredicate: null,
        groupHostIdByGroupId: new Map(),
        defaultHostId: 'local'
      } as never)
      const hideAction = targets.actionResults.find((a) => a.id === 'pelago-statusbar-hidden')
      return <div data-testid="hide-title">{hideAction?.title ?? ''}</div>
    }

    const offSettings: GlobalSettings = {
      ...getDefaultSettings('/tmp/pelago-test'),
      pelagoCloudCompatEnabled: false,
      pelagoEnabledExternalAgents: []
    }
    useAppStore.setState({ settings: offSettings })
    const { rerender } = render(<PaletteProbe settings={offSettings} />)
    expect(screen.getByTestId('hide-title').textContent).not.toMatch(/Sidebar Quotas Pill/i)

    const onSettings: GlobalSettings = {
      ...offSettings,
      pelagoEnabledExternalAgents: ['claude']
    }
    useAppStore.setState({ settings: onSettings })
    rerender(<PaletteProbe settings={onSettings} />)
    expect(screen.getByTestId('hide-title').textContent).toMatch(/Sidebar Quotas Pill/i)
  })
})
