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

    // Scheduled tasks have their own page, with and without cloud compatibility.
    setPelagoWorkspaceTier('pro')
    const openSchedules = actions.find((a) => a.id === 'pelago-open-schedules')!
    await openSchedules.run(makeContext({ activeView: 'terminal', activeWorktreeId: 'wt-1' }))
    expect(getEffectivePelagoWorkspaceTier()).toBe('simple')
    expect(useAppStore.getState().activeView).toBe('automations')

    useAppStore.setState((state) => ({
      settings: state.settings
        ? { ...state.settings, pelagoCloudCompatEnabled: true }
        : state.settings
    }))
    await openSchedules.run(makeContext())
    expect(useAppStore.getState().activeView).toBe('automations')
  })

  it('exposes clean Show/Hide Model Quota commands without legacy 3-style or Quotas Pill actions', async () => {
    const actions = getPelagoExperienceModeQuickActions()
    expect(actions.find((a) => a.id === 'pelago-statusbar-projects')).toBeUndefined()
    expect(actions.some((a) => a.id.startsWith('pelago-statusbar-style-'))).toBe(false)

    const showAction = actions.find((a) => a.id === 'pelago-quota-show')!
    const hideAction = actions.find((a) => a.id === 'pelago-quota-hide')!
    expect(showAction.title).toBe('Show Model Quota')
    expect(hideAction.title).toBe('Hide Model Quota')
    expect(hideAction.description).not.toMatch(/Quotas pill/i)
    expect(showAction.description).not.toMatch(/Dock|Floating Pill|Compact Bar/i)

    Object.assign(window, {
      api: { ui: { set: vi.fn().mockResolvedValue(undefined) } }
    })
    await hideAction.run(makeContext())
    expect(useAppStore.getState().statusBarVisible).toBe(false)
    await showAction.run(makeContext())
    expect(useAppStore.getState().statusBarVisible).toBe(true)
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
    expect(screen.getAllByText(/Only takes effect in Engineering Mode/i).length).toBeGreaterThan(0)
    expect(screen.queryByText(/Shown in Engineering Mode or Compact Bar/i)).toBeNull()

    const settingsOn = {
      ...getDefaultSettings('/tmp/pelago-test'),
      pelagoEnabledExternalAgents: ['claude'] as never[]
    }
    setPelagoWorkspaceTier('pro')
    rerender(<AppearanceStatusBarSection settings={settingsOn} forceVisiblePrimary />)
    expect(screen.queryByText(/Only takes effect in Engineering Mode/i)).toBeNull()
    expect(screen.getByText(/Usage percentages/i)).toBeTruthy()
    expect(screen.getByText(/Usage format/i)).toBeTruthy()
  })

  it('keeps pelago-quota-hide registered in Cmd+J palette targets', () => {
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
      const hideAction = targets.actionResults.find((a) => a.id === 'pelago-quota-hide')
      return <div data-testid="hide-title">{hideAction?.title ?? ''}</div>
    }

    const offSettings: GlobalSettings = {
      ...getDefaultSettings('/tmp/pelago-test'),
      pelagoCloudCompatEnabled: false,
      pelagoEnabledExternalAgents: []
    }
    useAppStore.setState({ settings: offSettings })
    render(<PaletteProbe settings={offSettings} />)
    expect(screen.getByTestId('hide-title').textContent).toBe('Hide Model Quota')
  })
})
