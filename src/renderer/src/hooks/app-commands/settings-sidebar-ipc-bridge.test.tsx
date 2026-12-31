// @vitest-environment happy-dom
import { useRef } from 'react'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { useAppStore } from '../../store/index'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeDedicatedEditorWorktree,
  setPelagoIdeLeftOpen,
  setPelagoIdeRightAgentOpen
} from '@/pelago-shell/pelago-ide-layout-store'
import { usePelagoShellChromeActions } from '@/pelago-shell/pelago-ide-pane-budget'
import {
  getPelagoSidebarMode,
  setPelagoSidebarMode
} from '@/pelago-shell/pelago-atelier-preferences'

const mocks = vi.hoisted(() => ({
  toastInfo: vi.fn(),
  openPluginInstallLink: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    info: mocks.toastInfo,
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn()
  }
}))

vi.mock('../../store/plugins/navigation/plugin-preview-request', () => ({
  openPluginInstallLink: mocks.openPluginInstallLink
}))

import { registerSettingsAndSidebarIpcBridge } from './settings-sidebar-ipc-bridge'

const initialStoreState = useAppStore.getState()
const noop = (): void => {}

type IpcListeners = {
  toggleLeft: (() => void) | null
  toggleRight: ((options?: { preferBrowserAddressBar?: boolean }) => void) | null
  openPluginInstallLink: ((link: string) => void) | null
}

function installWindowApi(opts?: { pendingPluginLink?: string | null }): IpcListeners {
  const listeners: IpcListeners = {
    toggleLeft: null,
    toggleRight: null,
    openPluginInstallLink: null
  }
  const api = {
    ui: {
      onOpenSettings: () => noop,
      onOpenSkillShare: () => noop,
      consumePendingOpenSettings: async () => false,
      consumePendingSkillShare: async () => null,
      onOpenPluginInstallLink: (cb: (link: string) => void) => {
        listeners.openPluginInstallLink = cb
        return () => {
          listeners.openPluginInstallLink = null
        }
      },
      consumePendingPluginInstallLink: async () => opts?.pendingPluginLink ?? null,
      onOpenSetupGuide: () => noop,
      onOpenFeatureTour: () => noop,
      onStateChanged: () => noop,
      onToggleLeftSidebar: (cb: () => void) => {
        listeners.toggleLeft = cb
        return () => {
          listeners.toggleLeft = null
        }
      },
      onToggleRightSidebar: (cb: (options?: { preferBrowserAddressBar?: boolean }) => void) => {
        listeners.toggleRight = cb
        return () => {
          listeners.toggleRight = null
        }
      },
      onToggleWorktreePalette: () => noop,
      onToggleFloatingTerminal: () => noop
    },
    mobile: {
      onUnpairedDeviceAuth: () => noop,
      onPairingNotification: () => noop,
      revokeDevice: vi.fn(),
      revokeRuntimeAccess: vi.fn()
    },
    settings: {
      onChanged: () => noop
    }
  }
  Object.defineProperty(window, 'api', { value: api, configurable: true, writable: true })
  return listeners
}

const unsubs: (() => void)[] = []

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState(initialStoreState, true)
  setPelagoIdeDedicatedEditorWorktree(null, false)
  setPelagoIdeLeftOpen(true, false)
  setPelagoIdeRightAgentOpen(true)
  setPelagoSidebarMode('expanded')
})

afterEach(() => {
  while (unsubs.length > 0) {
    unsubs.pop()?.()
  }
  cleanup()
  useAppStore.setState(initialStoreState, true)
  setPelagoIdeDedicatedEditorWorktree(null, false)
  setPelagoIdeLeftOpen(true, false)
  setPelagoIdeRightAgentOpen(true)
  setPelagoSidebarMode('expanded')
})

describe('registerSettingsAndSidebarIpcBridge', () => {
  it('waits for cold-start settings to load before evaluating a pending plugin install link', async () => {
    useAppStore.setState({ settings: null })
    installWindowApi({ pendingPluginLink: 'orca://plugin-install?slug=demo' })

    registerSettingsAndSidebarIpcBridge(unsubs)

    // Let consumePendingPluginInstallLink microtasks settle while settings are still null.
    await Promise.resolve()
    await Promise.resolve()

    expect(mocks.toastInfo).not.toHaveBeenCalled()
    expect(mocks.openPluginInstallLink).not.toHaveBeenCalled()

    act(() => {
      useAppStore.setState({
        settings: {
          ...getDefaultSettings('/fixture-home'),
          pelagoCloudCompatEnabled: true
        }
      })
    })

    await waitFor(() =>
      expect(mocks.openPluginInstallLink).toHaveBeenCalledWith('orca://plugin-install?slug=demo')
    )
    expect(mocks.toastInfo).not.toHaveBeenCalled()
  })

  it('blocks a pending plugin install link after cold-start settings load with Cloud Compatibility off', async () => {
    useAppStore.setState({ settings: null })
    installWindowApi({ pendingPluginLink: 'orca://plugin-install?slug=blocked' })

    registerSettingsAndSidebarIpcBridge(unsubs)
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.toastInfo).not.toHaveBeenCalled()

    act(() => {
      useAppStore.setState({
        settings: {
          ...getDefaultSettings('/fixture-home'),
          pelagoCloudCompatEnabled: false
        }
      })
    })

    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledTimes(1))
    expect(mocks.openPluginInstallLink).not.toHaveBeenCalled()
  })

  it('returns to workspaces from Settings on Cmd/Ctrl+B in wide Company Mode instead of flipping hidden sidebar state', () => {
    const listeners = installWindowApi()
    useAppStore.setState({
      settings: { ...getDefaultSettings('/fixture-home'), experimentalAppRail: true },
      activeView: 'settings',
      sidebarOpen: false,
      sidebarBody: 'workspaces'
    })

    function CompanyShell(): null {
      usePelagoShellChromeActions({
        narrowMode: false,
        zenMode: false,
        wideDrawerViewport: false,
        isEngineeringMode: false,
        sidebarMode: 'expanded',
        desktopContextDrawerOpen: false,
        showCursorIdeChrome: false,
        drawerOpen: false,
        narrowContextDrawerOpen: false,
        autoCollapsedForTreeRef: useRef(false),
        setDrawerOpen: noop,
        setNarrowContextDrawerOpen: noop
      })
      return null
    }

    render(<CompanyShell />)
    registerSettingsAndSidebarIpcBridge(unsubs)

    act(() => {
      listeners.toggleLeft?.()
    })

    expect(useAppStore.getState().activeView).toBe('terminal')
    expect(useAppStore.getState().sidebarOpen).toBe(true)
    expect(getPelagoSidebarMode()).toBe('expanded')
  })

  it('returns to workspaces from Settings on Cmd/Ctrl+B in wide Engineering Mode instead of flipping hidden IDE left pane', () => {
    const listeners = installWindowApi()
    useAppStore.setState({
      settings: { ...getDefaultSettings('/fixture-home'), experimentalAppRail: true },
      activeView: 'settings',
      sidebarOpen: false,
      sidebarBody: 'workspaces'
    })

    function EngineeringShell(): null {
      usePelagoShellChromeActions({
        narrowMode: false,
        zenMode: false,
        wideDrawerViewport: false,
        isEngineeringMode: true,
        sidebarMode: 'expanded',
        desktopContextDrawerOpen: false,
        showCursorIdeChrome: true,
        drawerOpen: false,
        narrowContextDrawerOpen: false,
        autoCollapsedForTreeRef: useRef(false),
        setDrawerOpen: noop,
        setNarrowContextDrawerOpen: noop
      })
      return null
    }

    render(<EngineeringShell />)
    registerSettingsAndSidebarIpcBridge(unsubs)

    act(() => {
      listeners.toggleLeft?.()
    })

    expect(useAppStore.getState().activeView).toBe('terminal')
    expect(useAppStore.getState().sidebarOpen).toBe(true)
    expect(getPelagoIdeLayoutState().leftOpen).toBe(true)
  })

  it('toggles the narrow Engineering Mode right sheet open and closed on Cmd/Ctrl+J', () => {
    const listeners = installWindowApi()
    setPelagoIdeDedicatedEditorWorktree('wt-1', true)
    useAppStore.setState({
      settings: getDefaultSettings('/fixture-home'),
      activeView: 'terminal',
      activeWorktreeId: 'wt-1',
      rightSidebarOpen: false,
      rightSidebarTab: 'explorer'
    })

    let latestSheet: 'left' | 'right' | null = null
    function NarrowEngineeringShell(): null {
      const actions = usePelagoShellChromeActions({
        narrowMode: true,
        zenMode: false,
        wideDrawerViewport: false,
        isEngineeringMode: true,
        sidebarMode: 'expanded',
        desktopContextDrawerOpen: false,
        showCursorIdeChrome: true,
        drawerOpen: false,
        narrowContextDrawerOpen: false,
        autoCollapsedForTreeRef: useRef(false),
        setDrawerOpen: noop,
        setNarrowContextDrawerOpen: noop
      })
      latestSheet = actions.narrowIdeSheet
      return null
    }

    render(<NarrowEngineeringShell />)
    registerSettingsAndSidebarIpcBridge(unsubs)

    expect(latestSheet).toBeNull()
    act(() => {
      listeners.toggleRight?.()
    })
    expect(latestSheet).toBe('right')

    act(() => {
      listeners.toggleRight?.()
    })
    expect(latestSheet).toBeNull()
  })

  it('closes an open Vault right sidebar in Engineering Mode instead of flipping the IDE right agent pane', () => {
    const listeners = installWindowApi()
    setPelagoIdeDedicatedEditorWorktree('wt-1', true)
    setPelagoIdeRightAgentOpen(true)
    useAppStore.setState({
      settings: getDefaultSettings('/fixture-home'),
      activeView: 'terminal',
      activeWorktreeId: 'wt-1',
      rightSidebarOpen: true,
      rightSidebarTab: 'vault'
    })

    registerSettingsAndSidebarIpcBridge(unsubs)

    act(() => {
      listeners.toggleRight?.()
    })

    expect(useAppStore.getState().rightSidebarOpen).toBe(false)
    expect(getPelagoIdeLayoutState().rightAgentOpen).toBe(true)
  })
})
