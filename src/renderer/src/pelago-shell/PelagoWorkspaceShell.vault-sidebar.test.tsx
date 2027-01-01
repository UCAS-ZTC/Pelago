// @vitest-environment happy-dom
// Verifies AppWorkspaceShell + PelagoWorkspaceShell actually render the right Vault sidebar in pure Company, Company employee, and Engineering modes.
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppWorkspaceShell } from '@/app-shell/AppWorkspaceShell'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'

const shellMocks = vi.hoisted(() => ({
  tier: 'simple' as 'simple' | 'pro',
  narrowMode: false,
  activeBot: null as { id: string; hostId: string; name: string } | null,
  activeGroup: null as { id: string; hostId: string; name: string } | null,
  activeWorktreeId: null as string | null
}))

vi.mock('@/app-shell/appearance/pelago-experience-mode-store', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    usePelagoWorkspaceTier: () => shellMocks.tier
  }
})

vi.mock('./pelago-stage-geometry', () => ({
  useActiveWorktreeHasVisibleBrowserPane: () => false,
  useCompanySidebarTreeAutoCollapse: () => {},
  useElementInnerWidth: () => 1200,
  useNarrowShellDrawers: () => ({
    drawerOpen: false,
    setDrawerOpen: vi.fn(),
    narrowContextDrawerOpen: false,
    setNarrowContextDrawerOpen: vi.fn(),
    closeAllNarrowDrawers: vi.fn()
  }),
  useNarrowShellEscape: () => {},
  useNarrowShellViewport: () => shellMocks.narrowMode,
  useSyncFitPanesOnGeometryChange: () => {},
  useWideDrawerViewport: () => false
}))

vi.mock('./use-pelago-shell-context', () => ({
  usePelagoShellContext: () => ({
    activeBot: shellMocks.activeBot,
    activeGroup: shellMocks.activeGroup,
    activeGroupRoom: null,
    activeGroupThreadId: null,
    activeWorktreeId: shellMocks.activeWorktreeId,
    activeHost: { hostId: 'local', label: 'Local' },
    hosts: [{ hostId: 'local', label: 'Local' }],
    hostOptions: [{ hostId: 'local', label: 'Local' }],
    hostBots: [],
    hostGroups: [],
    deptNameById: new Map(),
    activeEntitySameHostBots: [],
    activeEntityDepartments: [],
    activeEntityGroupMeta: [],
    activeEntityHostLabel: 'Local',
    activeBotTarget: null,
    setSelectedHostId: vi.fn(),
    orgContextValue: { hostId: 'local', departments: [], bots: [] }
  })
}))

vi.mock('@/components/app-rail/use-pelago-rail-attention', () => ({
  PelagoRailAttentionPublisher: () => null
}))
vi.mock('./PelagoPrimarySidebarSlot', () => ({ PelagoPrimarySidebarSlot: () => null }))
vi.mock('./PelagoTopBar', () => ({ PelagoTopBar: () => null }))
vi.mock('./PelagoIdeExplorerSidebar', () => ({ PelagoIdeExplorerSidebar: () => null }))
vi.mock('./PelagoIdeAgentPanel', () => ({ PelagoIdeAgentPanel: () => null }))
vi.mock('./PelagoIdeWorkbenchColumn', () => ({
  PelagoIdeWorkbenchColumn: ({ activePage }: { activePage: React.ReactNode }) => <div>{activePage}</div>
}))
vi.mock('./PelagoNarrowOverlays', () => ({
  PelagoNarrowIdeSheets: () => null,
  PelagoNarrowProjectsTreeOverlay: () => null,
  PelagoNarrowSidebarDrawer: () => null,
  PelagoShellDialogs: () => null
}))
vi.mock('./PelagoContextDrawerSlot', () => ({ PelagoContextDrawerSlot: () => null }))
vi.mock('@/components/sidebar/index', () => ({ default: () => null }))
vi.mock('@/components/onboarding/landing/Landing', () => ({ default: () => <div data-testid="landing" /> }))
vi.mock('@/components/right-sidebar/RightSidebar', () => ({
  default: () => <aside data-testid="mock-vault-right-sidebar">Vault Sidebar</aside>
}))

const initialStoreState = useAppStore.getState()

function makeLayout(overrides: Partial<AppChromeLayout> = {}): AppChromeLayout {
  return {
    activeView: 'terminal',
    activePendingCreationId: null,
    activeTabCanExpand: false,
    appRailVisible: false,
    collapsedSidebarHeaderWidth: 0,
    creationLayoutActive: false,
    hasActiveWorktree: false,
    isFullScreen: false,
    leftSidebarStyle: {},
    leftTitlebarChromeLayout: { shouldMount: false, isFloating: false, showToggle: false },
    rightSidebarExplorerView: 'files',
    rightSidebarOpen: true,
    rightSidebarTab: 'vault',
    shouldMountTerminalWorkbench: false,
    showSidebar: true,
    showRightSidebarControls: false,
    showTitlebarAppName: true,
    showTitlebarExpandButton: false,
    sidebarOpen: false,
    savedSidebarOpen: false,
    sidebarWidth: 260,
    listHiddenByRailPage: false,
    stackedSidebarOpen: false,
    terminalWorkbenchVisible: false,
    titlebarLeftControlsRef: { current: null },
    workspaceChromeActive: false,
    zenMode: false,
    ...overrides
  } as unknown as AppChromeLayout
}

const floatingWorkspaceStub = {
  open: false,
  showToggleButton: false,
  setOpenWithFocus: vi.fn()
} as unknown as Parameters<typeof AppWorkspaceShell>[0]['floatingWorkspace']

describe('[P1-1] AppWorkspaceShell & PelagoWorkspaceShell Vault right sidebar mounting', () => {
  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    shellMocks.tier = 'simple'
    shellMocks.narrowMode = false
    shellMocks.activeBot = null
    shellMocks.activeGroup = null
    shellMocks.activeWorktreeId = null
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('mounts Vault right sidebar in pure Company mode with zero code repositories', async () => {
    const { container } = render(
      <AppWorkspaceShell
        layout={makeLayout({ hasActiveWorktree: false, rightSidebarOpen: true, rightSidebarTab: 'vault' })}
        floatingWorkspace={floatingWorkspaceStub}
      />
    )
    await waitFor(() => expect(screen.getByTestId('mock-vault-right-sidebar')).toBeTruthy())
    expect(container.querySelector('[data-pelago-right-sidebar-slot]')).not.toBeNull()
  })

  it('mounts Vault right sidebar on Company mode employee view', async () => {
    shellMocks.activeBot = { id: 'bot-chief', hostId: 'local', name: 'Chief' }
    shellMocks.activeWorktreeId = 'folder:fw-chief'
    const { container } = render(
      <AppWorkspaceShell
        layout={makeLayout({
          hasActiveWorktree: true,
          showRightSidebarControls: true,
          rightSidebarOpen: true,
          rightSidebarTab: 'vault'
        })}
        floatingWorkspace={floatingWorkspaceStub}
      />
    )
    await waitFor(() => expect(screen.getByTestId('mock-vault-right-sidebar')).toBeTruthy())
    expect(container.querySelector('[data-pelago-right-sidebar-slot]')).not.toBeNull()
  })

  it('mounts Vault right sidebar in Engineering mode and hides it when closed or switched off Vault', async () => {
    shellMocks.tier = 'pro'
    shellMocks.activeWorktreeId = 'repo-1::/repo'
    const { container, rerender } = render(
      <AppWorkspaceShell
        layout={makeLayout({
          hasActiveWorktree: true,
          showRightSidebarControls: true,
          rightSidebarOpen: true,
          rightSidebarTab: 'vault'
        })}
        floatingWorkspace={floatingWorkspaceStub}
      />
    )
    await waitFor(() => expect(screen.getByTestId('mock-vault-right-sidebar')).toBeTruthy())
    expect(container.querySelector('[data-pelago-right-sidebar-slot]')).not.toBeNull()

    rerender(
      <AppWorkspaceShell
        layout={makeLayout({
          hasActiveWorktree: true,
          showRightSidebarControls: true,
          rightSidebarOpen: false,
          rightSidebarTab: 'vault'
        })}
        floatingWorkspace={floatingWorkspaceStub}
      />
    )
    expect(container.querySelector('[data-pelago-right-sidebar-slot]')).toBeNull()

    rerender(
      <AppWorkspaceShell
        layout={makeLayout({
          hasActiveWorktree: true,
          showRightSidebarControls: true,
          rightSidebarOpen: true,
          rightSidebarTab: 'explorer'
        })}
        floatingWorkspace={floatingWorkspaceStub}
      />
    )
    expect(container.querySelector('[data-pelago-right-sidebar-slot]')).toBeNull()
  })

  it('does not mount desktop right sidebar slot in narrow viewport mode', () => {
    shellMocks.narrowMode = true
    const { container } = render(
      <AppWorkspaceShell
        layout={makeLayout({ hasActiveWorktree: false, rightSidebarOpen: true, rightSidebarTab: 'vault' })}
        floatingWorkspace={floatingWorkspaceStub}
      />
    )
    expect(container.querySelector('[data-pelago-right-sidebar-slot]')).toBeNull()
  })

  it('[H-04 / Y12] honors FloatingTerminalToggleButton visibility in both Engineering IDE pro mode and Company simple mode', () => {
    const visibleFloatingStub = {
      open: false,
      showToggleButton: true,
      setOpenWithFocus: vi.fn()
    } as unknown as Parameters<typeof AppWorkspaceShell>[0]['floatingWorkspace']
    const hiddenFloatingStub = {
      open: false,
      showToggleButton: false,
      setOpenWithFocus: vi.fn()
    } as unknown as Parameters<typeof AppWorkspaceShell>[0]['floatingWorkspace']

    shellMocks.tier = 'pro'
    shellMocks.activeWorktreeId = 'repo-1::/repo'
    const { container, rerender } = render(
      <TooltipProvider>
        <AppWorkspaceShell
          layout={makeLayout({ hasActiveWorktree: true, rightSidebarOpen: false })}
          floatingWorkspace={visibleFloatingStub}
        />
      </TooltipProvider>
    )
    expect(container.querySelector('[data-floating-terminal-toggle]')).not.toBeNull()

    rerender(
      <TooltipProvider>
        <AppWorkspaceShell
          layout={makeLayout({ hasActiveWorktree: true, rightSidebarOpen: false })}
          floatingWorkspace={hiddenFloatingStub}
        />
      </TooltipProvider>
    )
    expect(container.querySelector('[data-floating-terminal-toggle]')).toBeNull()

    shellMocks.tier = 'simple'
    rerender(
      <TooltipProvider>
        <AppWorkspaceShell
          layout={makeLayout({ hasActiveWorktree: true, rightSidebarOpen: false })}
          floatingWorkspace={visibleFloatingStub}
        />
      </TooltipProvider>
    )
    expect(container.querySelector('[data-floating-terminal-toggle]')).not.toBeNull()
  })
})
