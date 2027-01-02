// @vitest-environment happy-dom
// R1-21 & R1-07 regression tests: Company-Mode shell slot ErrorBoundary isolation & resetKey recovery without unmounting terminal or sidebar.
import { useEffect } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { useAppStore } from '@/store/index'

const shellTestState = vi.hoisted(() => ({
  activeBot: { id: 'bot-a', hostId: 'local', name: 'Analyst' } as {
    id: string
    hostId: string
    name: string
  } | null,
  throwInDrawer: false,
  throwInTopBar: false,
  throwInSidebar: false,
  terminalUnmounts: 0,
  sidebarUnmounts: 0
}))

vi.mock('@/app-shell/appearance/pelago-experience-mode-store', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    usePelagoWorkspaceTier: () => 'simple'
  }
})

vi.mock('@/diagnostics/crash-reporting/react-error-boundary-reporting', () => ({
  reportReactErrorBoundaryCrash: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('./pelago-stage-geometry', () => ({
  useActiveWorktreeHasVisibleBrowserPane: () => false,
  useCompanySidebarTreeAutoCollapse: () => {},
  useElementInnerWidth: () => 1280,
  useMediaQueryMatch: () => false,
  useNarrowShellDrawers: () => ({
    drawerOpen: false,
    setDrawerOpen: vi.fn(),
    narrowContextDrawerOpen: false,
    setNarrowContextDrawerOpen: vi.fn(),
    closeAllNarrowDrawers: vi.fn()
  }),
  useNarrowShellEscape: () => {},
  useNarrowShellViewport: () => false,
  useSyncFitPanesOnGeometryChange: () => {},
  useWideDrawerViewport: () => true
}))

vi.mock('./use-pelago-shell-context', () => ({
  usePelagoShellContext: () => ({
    activeBot: shellTestState.activeBot,
    activeGroup: null,
    activeGroupRoom: null,
    activeGroupThreadId: null,
    activeWorktreeId: 'folder:fw-bot',
    activeHost: { hostId: 'local', label: 'Local' },
    hosts: [{ hostId: 'local', label: 'Local' }],
    hostOptions: [{ hostId: 'local', label: 'Local' }],
    hostBots: [],
    hostGroups: [],
    deptNameById: new Map(),
    activeEntitySameHostBots: [],
    activeEntityDepartments: [],
    activeEntityGroupMeta: [],
    activeEntityOrgLoaded: true,
    activeEntityHostLabel: 'Local',
    activeBotTarget: { kind: 'local' },
    setSelectedHostId: vi.fn(),
    orgContextValue: { hostId: 'local', departments: [], bots: [] }
  })
}))

vi.mock('@/components/app-rail/use-pelago-rail-attention', () => ({
  PelagoRailAttentionPublisher: () => null
}))

vi.mock('./PelagoPrimarySidebarSlot', () => ({
  PelagoPrimarySidebarSlot: () => {
    useEffect(
      () => () => {
        shellTestState.sidebarUnmounts += 1
      },
      []
    )
    if (shellTestState.throwInSidebar) {
      throw new Error('sidebar render boom')
    }
    return <aside data-testid="company-sidebar-ok">Company Sidebar</aside>
  }
}))

vi.mock('./PelagoTopBar', () => ({
  PelagoTopBar: () => {
    if (shellTestState.throwInTopBar) {
      throw new Error('topbar render boom')
    }
    return <header data-testid="topbar-ok">Top Bar</header>
  }
}))

vi.mock('./PelagoContextDrawerSlot', () => ({
  PelagoContextDrawerSlot: ({ activeBot }: { activeBot: { id: string; name: string } | null }) => {
    if (shellTestState.throwInDrawer) {
      throw new Error('drawer render boom')
    }
    return <aside data-testid="context-drawer-ok">{activeBot?.name ?? 'none'}</aside>
  }
}))

import { setPelagoDrawerOverride } from './pelago-atelier-preferences'
import { PelagoWorkspaceShell } from './PelagoWorkspaceShell'

const initialStoreState = useAppStore.getState()

function makeLayout(): AppChromeLayout {
  return {
    activeView: 'terminal',
    activePendingCreationId: null,
    activeTabCanExpand: false,
    appRailVisible: false,
    collapsedSidebarHeaderWidth: 0,
    creationLayoutActive: false,
    hasActiveWorktree: true,
    isFullScreen: false,
    leftSidebarStyle: {},
    leftTitlebarChromeLayout: { shouldMount: false, isFloating: false, showToggle: false },
    rightSidebarExplorerView: 'files',
    rightSidebarOpen: false,
    rightSidebarTab: 'explorer',
    shouldMountTerminalWorkbench: true,
    showSidebar: true,
    showRightSidebarControls: false,
    showTitlebarAppName: true,
    showTitlebarExpandButton: false,
    sidebarOpen: false,
    savedSidebarOpen: false,
    sidebarWidth: 260,
    listHiddenByRailPage: false,
    stackedSidebarOpen: false,
    terminalWorkbenchVisible: true,
    titlebarLeftControlsRef: { current: null },
    workspaceChromeActive: true,
    zenMode: false
  } as unknown as AppChromeLayout
}

function TerminalProbe(): React.JSX.Element {
  useEffect(
    () => () => {
      shellTestState.terminalUnmounts += 1
    },
    []
  )
  return <div data-testid="terminal-workbench-live">Terminal Live</div>
}

describe('R1-21 PelagoWorkspaceShell slot ErrorBoundary isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
    setPelagoDrawerOverride('open')
    shellTestState.activeBot = { id: 'bot-a', hostId: 'local', name: 'Analyst' }
    shellTestState.throwInDrawer = false
    shellTestState.throwInTopBar = false
    shellTestState.throwInSidebar = false
    shellTestState.terminalUnmounts = 0
    shellTestState.sidebarUnmounts = 0
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    cleanup()
    setPelagoDrawerOverride('auto')
    vi.restoreAllMocks()
    useAppStore.setState(initialStoreState, true)
  })

  it('contains context drawer crashes without unmounting terminal or sidebar, and recovers on entity switch resetKey', async () => {
    shellTestState.throwInDrawer = true
    const pageColumnRef = { current: null }
    const terminalNode = <TerminalProbe />
    const layout = makeLayout()

    const { rerender } = render(
      <PelagoWorkspaceShell
        layout={layout}
        pageColumnRef={pageColumnRef}
        worktreeSidebar={null}
        terminalWorkbench={terminalNode}
        activePage={<div data-testid="active-page-ok" />}
        floatingToggle={null}
        rightSidebar={null}
      />
    )

    await waitFor(() =>
      expect(document.querySelector('[data-pelago-context-drawer-fallback]')).not.toBeNull()
    )
    // Terminal workbench & company sidebar stayed mounted with ZERO unmounts!
    expect(screen.getByTestId('terminal-workbench-live')).toBeTruthy()
    expect(screen.getByTestId('company-sidebar-ok')).toBeTruthy()
    expect(shellTestState.terminalUnmounts).toBe(0)
    expect(shellTestState.sidebarUnmounts).toBe(0)

    // Switching to another employee changes resetKey -> boundary auto-recovers!
    shellTestState.throwInDrawer = false
    shellTestState.activeBot = { id: 'bot-b', hostId: 'local', name: 'Counsel' }
    rerender(
      <PelagoWorkspaceShell
        layout={layout}
        pageColumnRef={pageColumnRef}
        worktreeSidebar={null}
        terminalWorkbench={terminalNode}
        activePage={<div data-testid="active-page-ok" />}
        floatingToggle={null}
        rightSidebar={null}
      />
    )

    await waitFor(() => expect(screen.getByTestId('context-drawer-ok').textContent).toBe('Counsel'))
    expect(document.querySelector('[data-pelago-context-drawer-fallback]')).toBeNull()
    expect(shellTestState.terminalUnmounts).toBe(0)
    expect(shellTestState.sidebarUnmounts).toBe(0)
  })

  it('contains PelagoTopBar and PelagoPrimarySidebarSlot crashes independently without tearing down the workspace stage', () => {
    shellTestState.throwInTopBar = true
    const pageColumnRef = { current: null }
    const terminalNode = <TerminalProbe />
    const layout = makeLayout()

    const { rerender } = render(
      <PelagoWorkspaceShell
        layout={layout}
        pageColumnRef={pageColumnRef}
        worktreeSidebar={null}
        terminalWorkbench={terminalNode}
        activePage={<div data-testid="active-page-ok" />}
        floatingToggle={null}
        rightSidebar={null}
      />
    )

    expect(document.querySelector('[data-pelago-topbar-fallback]')).not.toBeNull()
    expect(screen.getByTestId('terminal-workbench-live')).toBeTruthy()
    expect(screen.getByTestId('company-sidebar-ok')).toBeTruthy()

    // Retry recovers TopBar when error clears.
    shellTestState.throwInTopBar = false
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    expect(screen.getByTestId('topbar-ok')).toBeTruthy()

    // Sidebar crash is also isolated from TopBar & terminal workbench.
    shellTestState.throwInSidebar = true
    rerender(
      <PelagoWorkspaceShell
        layout={{ ...layout }}
        pageColumnRef={pageColumnRef}
        worktreeSidebar={null}
        terminalWorkbench={terminalNode}
        activePage={<div data-testid="active-page-ok" />}
        floatingToggle={null}
        rightSidebar={null}
      />
    )
    expect(screen.getByTestId('topbar-ok')).toBeTruthy()
    expect(screen.getByTestId('terminal-workbench-live')).toBeTruthy()
    expect(shellTestState.terminalUnmounts).toBe(0)
  })
})
