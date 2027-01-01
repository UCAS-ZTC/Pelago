// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { useAppStore } from '@/store/index'

vi.mock('@/components/ztc-dashboard/ZtcDashboardPage', () => ({
  default: () => <div data-testid="briefing-page">Briefing Page</div>
}))
vi.mock('@/pelago-shell/PelagoWorkspaceShell', () => ({
  PelagoWorkspaceShell: ({ activePage }: { activePage: React.ReactNode }) => (
    <div data-testid="shell-stage">{activePage}</div>
  )
}))
vi.mock('@/components/sidebar/index', () => ({ default: () => null }))
vi.mock('@/components/ztc-dashboard/PelagoWelcomeDialog', () => ({
  PelagoAutoWelcomeMount: () => null
}))
vi.mock('@/components/ztc-dashboard/PelagoModelConnectMount', () => ({
  PelagoModelConnectMount: () => null
}))
vi.mock('@/components/bots/github/GitHubInstallMount', () => ({
  GitHubInstallMount: () => null
}))

import { AppWorkspaceShell } from '@/app-shell/AppWorkspaceShell'

const initialStore = useAppStore.getState()

beforeEach(() => {
  useAppStore.setState(initialStore, true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStore, true)
})

describe('Retired activity view redirects to Briefing (Y11)', () => {
  it('routes openActivityPage() straight to Briefing instead of setting activeView to blank activity', () => {
    useAppStore.setState({ activeView: 'terminal', ztcDashboardSection: 'org' })
    useAppStore.getState().openActivityPage()
    expect(useAppStore.getState().activeView).toBe('ztc-dashboard')
    expect(useAppStore.getState().ztcDashboardSection).toBe('cards')
  })

  it('renders Briefing instead of a blank screen if activeView is ever set to activity directly', async () => {
    const layout = {
      activeView: 'activity',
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
      rightSidebarOpen: false,
      rightSidebarTab: 'explorer',
      shouldMountTerminalWorkbench: false,
      showSidebar: false,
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
      zenMode: false
    } as unknown as AppChromeLayout

    render(
      <AppWorkspaceShell
        layout={layout}
        floatingWorkspace={{ open: false, showToggleButton: false, setOpenWithFocus: vi.fn() } as never}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('briefing-page')).toBeTruthy()
    })
  })
})
