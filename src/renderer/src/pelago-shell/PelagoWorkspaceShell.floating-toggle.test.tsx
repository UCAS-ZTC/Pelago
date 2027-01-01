// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { useAppStore } from '@/store/index'

vi.mock('@/app-shell/appearance/pelago-experience-mode-store', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    usePelagoWorkspaceTier: () => 'pro'
  }
})

vi.mock('./pelago-stage-geometry', () => ({
  useActiveWorktreeHasVisibleBrowserPane: () => false,
  useCompanySidebarTreeAutoCollapse: () => {},
  useElementInnerWidth: () => 1280,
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
    activeBot: null,
    activeGroup: null,
    activeGroupRoom: null,
    activeGroupThreadId: null,
    activeWorktreeId: 'repo-1::/repo',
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
vi.mock('./PelagoPrimarySidebarSlot', () => ({ PelagoPrimarySidebarSlot: () => null }))
vi.mock('./PelagoTopBar', () => ({ PelagoTopBar: () => null }))
vi.mock('./PelagoContextDrawerSlot', () => ({ PelagoContextDrawerSlot: () => null }))
vi.mock('./PelagoIdeExplorerSidebar', () => ({ PelagoIdeExplorerSidebar: () => null }))
vi.mock('./PelagoIdeAgentPanel', () => ({ PelagoIdeAgentPanel: () => null }))
vi.mock('./PelagoIdeWorkbenchColumn', () => ({
  PelagoIdeWorkbenchColumn: () => <div data-testid="ide-workbench" />
}))
vi.mock('./PelagoNarrowOverlays', () => ({
  PelagoNarrowIdeSheets: () => null,
  PelagoNarrowProjectsTreeOverlay: () => null,
  PelagoNarrowSidebarDrawer: () => null,
  PelagoShellDialogs: () => null
}))

import { PelagoWorkspaceShell } from './PelagoWorkspaceShell'

const initialStore = useAppStore.getState()

beforeEach(() => {
  useAppStore.setState(initialStore, true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStore, true)
})

describe('PelagoWorkspaceShell floating toggle in Engineering Mode (Y12)', () => {
  it('renders the floating workspace toggle button in Engineering Mode when floatingWorkspace enables it', () => {
    const layout = {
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
      showRightSidebarControls: true,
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

    const { container } = render(
      <PelagoWorkspaceShell
        layout={layout}
        pageColumnRef={{ current: null }}
        worktreeSidebar={null}
        terminalWorkbench={null}
        activePage={null}
        floatingToggle={<button type="button" data-floating-terminal-toggle="">Floating</button>}
        rightSidebar={null}
      />
    )

    expect(container.querySelector('[data-floating-terminal-toggle]')).not.toBeNull()
  })
})
