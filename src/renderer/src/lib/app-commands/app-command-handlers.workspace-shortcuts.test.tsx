// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  setPelagoExperienceMode,
  setPelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { useGlobalKeybindings } from '@/hooks/app-commands/use-global-keybindings'
import { dispatchAppCommand } from '@/lib/app-commands/app-command-dispatch'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeLeftOpen,
  setPelagoIdeLeftTab
} from '@/pelago-shell/pelago-ide-layout-store'
import {
  getPelagoProjectsTreeOpen,
  setPelagoProjectsTreeOpen
} from '@/pelago-shell/pelago-shell-preferences'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { createAppCommandHandlers, type AppShortcutState } from './app-command-handlers'

const initialStore = useAppStore.getState()

function makeShortcutState(overrides: Partial<AppShortcutState> = {}): AppShortcutState {
  const s = useAppStore.getState()
  return {
    activeView: s.activeView,
    activeWorktreeId: s.activeWorktreeId,
    rightSidebarOpen: s.rightSidebarOpen,
    rightSidebarTab: s.rightSidebarTab,
    actions: {
      toggleSidebar: vi.fn(() => useAppStore.getState().toggleSidebar()),
      toggleRightSidebar: vi.fn(() => useAppStore.getState().toggleRightSidebar()),
      showRightSidebarFiles: vi.fn(),
      showRightSidebarSearch: vi.fn(),
      openDiffNotesSendMenuForActiveWorktree: vi.fn(() => false)
    } as never,
    creationLayoutActive: false,
    floatingWorkspaceShortcutsActive: false,
    floatingTerminalOpen: false,
    floatingVisibleTabCount: 0,
    keybindings: s.keybindings,
    openFloatingWorkspaceMaximized: vi.fn(),
    pluginCommands: [],
    setFloatingTerminalOpen: vi.fn(),
    terminalShortcutPolicy: 'orca-first',
    workspaceChromeActive: true,
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState(initialStore, true)
  setPelagoExperienceMode('simple')
  setPelagoWorkspaceTier('simple')
  setPelagoProjectsTreeOpen(false)
  setPelagoIdeLeftOpen(false)
  setPelagoIdeLeftTab('explorer')
})

afterEach(() => {
  setPelagoExperienceMode('simple')
  setPelagoWorkspaceTier('simple')
  setPelagoProjectsTreeOpen(false)
  setPelagoIdeLeftOpen(false)
  setPelagoIdeLeftTab('explorer')
  useAppStore.setState(initialStore, true)
})

describe('app-command-handlers Company Mode projects tree, Engineering Mode IDE tree, and Vault right sidebar', () => {
  it('opens Company Mode projects tree when toggling sleeping workspaces while projects tree is closed', () => {
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: 'wt-1',
      sidebarOpen: false,
      showSleepingWorkspaces: false
    })
    setPelagoProjectsTreeOpen(false)

    const handlers = createAppCommandHandlers(makeShortcutState(), undefined, 'app', true)
    expect(handlers.get('sidebar.sleepingWorkspaces.toggle')?.()).toBe(true)

    expect(useAppStore.getState().showSleepingWorkspaces).toBe(true)
    expect(useAppStore.getState().sidebarOpen).toBe(true)
    expect(getPelagoProjectsTreeOpen()).toBe(true)
  })

  it('opens Engineering Mode left workspaces tree when toggling sleeping workspaces in pro tier', () => {
    setPelagoWorkspaceTier('pro')
    setPelagoIdeLeftOpen(false)
    setPelagoIdeLeftTab('explorer')
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: 'wt-1',
      showSleepingWorkspaces: false
    })

    const handlers = createAppCommandHandlers(makeShortcutState(), undefined, 'app', true)
    expect(handlers.get('sidebar.sleepingWorkspaces.toggle')?.()).toBe(true)

    expect(getPelagoIdeLayoutState().leftOpen).toBe(true)
    expect(getPelagoIdeLayoutState().leftTab).toBe('worktrees')
  })

  it('opens Company Mode projects tree when running workspace.rename and workspace.openBoard while tree is closed', () => {
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: 'wt-1',
      activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
      sidebarOpen: false
    })
    setPelagoProjectsTreeOpen(false)

    const handlers = createAppCommandHandlers(makeShortcutState(), undefined, 'app', true)
    expect(handlers.get('workspace.rename')?.()).toBe(true)
    expect(getPelagoProjectsTreeOpen()).toBe(true)
    expect(useAppStore.getState().sidebarOpen).toBe(true)

    setPelagoProjectsTreeOpen(false)
    useAppStore.setState({ sidebarOpen: false })
    expect(handlers.get('workspace.openBoard')?.()).toBe(true)
    expect(getPelagoProjectsTreeOpen()).toBe(true)
    expect(useAppStore.getState().sidebarOpen).toBe(true)
  })

  it('opens Engineering Mode workspaces pane when running workspace.rename in pro tier', () => {
    setPelagoWorkspaceTier('pro')
    setPelagoIdeLeftOpen(false)
    setPelagoIdeLeftTab('explorer')
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: 'wt-1',
      activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID
    })

    const handlers = createAppCommandHandlers(makeShortcutState(), undefined, 'app', true)
    expect(handlers.get('workspace.rename')?.()).toBe(true)
    expect(getPelagoIdeLayoutState().leftOpen).toBe(true)
    expect(getPelagoIdeLayoutState().leftTab).toBe('worktrees')
  })

  it('allows sidebar.right.toggle via useGlobalKeybindings to close an open Vault right sidebar when activeWorktreeId is null', () => {
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: null,
      rightSidebarOpen: true,
      rightSidebarTab: 'vault'
    })

    const { unmount } = renderHook(() =>
      useGlobalKeybindings({
        layout: {
          activeView: 'terminal',
          creationLayoutActive: false,
          workspaceChromeActive: true
        } as never,
        floatingWorkspace: {
          open: false,
          visibleTabCount: 0,
          openMaximized: vi.fn(),
          setOpenWithFocus: vi.fn()
        } as never
      })
    )

    try {
      expect(dispatchAppCommand('sidebar.right.toggle', 'plugin-keybinding')).toBe(true)
      expect(useAppStore.getState().rightSidebarOpen).toBe(false)
    } finally {
      unmount()
      cleanup()
    }
  })
})
