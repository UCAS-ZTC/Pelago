// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { TooltipProvider } from '@/components/ui/tooltip'
import { TOGGLE_TERMINAL_PANE_EXPAND_EVENT } from '@/constants/terminal'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'

const workerMocks = vi.hoisted(() => ({
  workers: [] as { dispatchId: string; title: string; state: string; worktreeId: string }[]
}))

vi.mock('@/lib/focused-chat-workers', () => ({
  useFocusedChatWorkers: () => ({
    tab: workerMocks.workers.length > 0 ? { id: 'tab-1', label: 'Main' } : null,
    target: { kind: 'local' },
    workers: workerMocks.workers
  })
}))

vi.mock('@/components/app-rail/use-pelago-rail-attention', () => ({
  usePelagoPublishedAttention: () => ({
    homeNeedsYou: 0,
    teamPendingApprovals: 0,
    activeDelegations: 0,
    workingAgents: 0
  })
}))

import { PelagoTopBar } from './PelagoTopBar'
import { PelagoEngineeringTopBarStrip } from './PelagoEngineeringTopBarStrip'
import { computePelagoBaseVisibility } from './pelago-ide-shell-visibility'

const initialStore = useAppStore.getState()

function makeLayout(overrides: Partial<AppChromeLayout> = {}): AppChromeLayout {
  return {
    activeView: 'terminal',
    activePendingCreationId: null,
    activeTabCanExpand: true,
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
    sidebarOpen: true,
    savedSidebarOpen: true,
    sidebarWidth: 260,
    listHiddenByRailPage: false,
    stackedSidebarOpen: false,
    terminalWorkbenchVisible: true,
    titlebarLeftControlsRef: { current: null },
    workspaceChromeActive: true,
    zenMode: false,
    ...overrides
  } as unknown as AppChromeLayout
}

const budget = {
  headerInnerWidth: 1200,
  availableWidth: 960,
  showFullWhatsNew: false,
  showFullSearch: false,
  showWideHost: false,
  showEngineeringLabel: true,
  updateItemSize: null,
  extraRightReserve: 0,
  showInlineSubNav: false
}

beforeEach(() => {
  vi.clearAllMocks()
  workerMocks.workers = []
  useAppStore.setState(initialStore, true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStore, true)
})

describe('PelagoTopBar collapse-pane, narrow right sidebar, and Engineering workers access (Y10, Y13, Y28)', () => {
  it('shows Collapse pane button when a split pane is expanded and dispatches TOGGLE_TERMINAL_PANE_EXPAND_EVENT (Y10)', () => {
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      activeTabId: 'tab-1',
      tabsByWorktree: {
        'wt-1': [{ id: 'tab-1', worktreeId: 'wt-1' }] as never
      },
      canExpandPaneByTabId: { 'tab-1': true },
      expandedPaneByTabId: { 'tab-1': true }
    })

    const received: CustomEvent[] = []
    const onToggle = (event: Event) => received.push(event as CustomEvent)
    window.addEventListener(TOGGLE_TERMINAL_PANE_EXPAND_EVENT, onToggle)

    try {
      render(
        <TooltipProvider>
          <PelagoTopBar
            layout={makeLayout({ showTitlebarExpandButton: true, activeTabCanExpand: true })}
            sidebarVisible
            narrowMode={false}
            activeWorktreeId="wt-1"
            activeBot={null}
            activeGroup={null}
            activeHostId={LOCAL_EXECUTION_HOST_ID}
            hostOptions={[]}
            appVersion="0.1.30"
            showWhatsNewPill={false}
            onSelectHost={vi.fn()}
            onToggleSidebar={vi.fn()}
            onOpenWhatsNew={vi.fn()}
            onDismissWhatsNew={vi.fn()}
            budget={budget}
          />
        </TooltipProvider>
      )

      const collapseBtn = screen.getByRole('button', { name: 'Collapse pane' })
      fireEvent.click(collapseBtn)
      expect(received).toHaveLength(1)
      expect(received[0]!.detail).toEqual({ tabId: 'tab-1' })
    } finally {
      window.removeEventListener(TOGGLE_TERMINAL_PANE_EXPAND_EVENT, onToggle)
    }
  })

  it('keeps RightSidebarToggle accessible in narrow Company Mode and derives narrow right sidebar visibility (Y13)', () => {
    render(
      <TooltipProvider>
        <PelagoTopBar
          layout={makeLayout({ showRightSidebarControls: true })}
          isEngineeringMode={false}
          sidebarVisible={false}
          narrowMode
          activeWorktreeId="wt-1"
          activeBot={null}
          activeGroup={null}
          activeHostId={LOCAL_EXECUTION_HOST_ID}
          hostOptions={[]}
          appVersion="0.1.30"
          showWhatsNewPill={false}
          onSelectHost={vi.fn()}
          onToggleSidebar={vi.fn()}
          onOpenWhatsNew={vi.fn()}
          onDismissWhatsNew={vi.fn()}
          budget={budget}
        />
      </TooltipProvider>
    )

    expect(screen.getByRole('button', { name: 'Toggle right sidebar' })).toBeTruthy()

    const vis = computePelagoBaseVisibility({
      layout: {
        activeView: 'terminal',
        zenMode: false,
        sidebarOpen: false,
        creationLayoutActive: false,
        rightSidebarOpen: true,
        rightSidebarTab: 'explorer'
      } as never,
      isEngineeringMode: false,
      narrowMode: true,
      projectsTreeOpen: false,
      hasContextEntity: false,
      contextDrawerOpen: false,
      activeWorktreeId: 'wt-1',
      hasBotOrGroup: false,
      showVaultRightSidebar: false,
      sidebarMode: 'expanded'
    })
    expect((vis as Record<string, unknown>).showNarrowRightSidebar).toBe(true)
  })

  it('exposes ChatWorkersActivity toggle in Engineering Mode when workers exist and allows RightSidebar for bot-activity (Y28)', () => {
    workerMocks.workers = [
      { dispatchId: 'w-1', title: 'Run tests', state: 'working', worktreeId: 'wt-1' }
    ]
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      rightSidebarOpen: false,
      rightSidebarTab: 'explorer'
    })

    render(
      <TooltipProvider>
        <PelagoEngineeringTopBarStrip
          isCodeProjectView
          showLabel
          onOpenCodeWorkspace={vi.fn()}
        />
      </TooltipProvider>
    )

    const workersBtn = document.querySelector(
      '[data-pelago-eng-action="chat-workers"]'
    ) as HTMLButtonElement | null
    expect(workersBtn).not.toBeNull()
    fireEvent.click(workersBtn!)
    expect(useAppStore.getState().rightSidebarOpen).toBe(true)
    expect(useAppStore.getState().rightSidebarTab).toBe('bot-activity')

    const desktopVis = computePelagoBaseVisibility({
      layout: {
        activeView: 'terminal',
        zenMode: false,
        sidebarOpen: false,
        creationLayoutActive: false,
        rightSidebarOpen: true,
        rightSidebarTab: 'bot-activity'
      } as never,
      isEngineeringMode: true,
      narrowMode: false,
      projectsTreeOpen: false,
      hasContextEntity: false,
      contextDrawerOpen: false,
      activeWorktreeId: 'wt-1',
      hasBotOrGroup: false,
      showVaultRightSidebar: false,
      sidebarMode: 'expanded'
    })
    expect(desktopVis.showDesktopRightSidebar).toBe(true)
  })
})
