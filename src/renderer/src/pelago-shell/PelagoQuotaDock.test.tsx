// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyRateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type { PelagoStatusBarController } from './PelagoUsageRosterPanelContent'

const mocks = vi.hoisted(() => ({
  storeState: {
    activeView: 'settings' as string,
    sidebarOpen: true,
    sidebarWidth: 240,
    sshTargetLabels: new Map<string, string>(),
    runtimeEnvironments: [] as unknown[],
    settings: { pelagoEnabledExternalAgents: [] as string[] },
    groupsByWorktree: {}
  },
  statusBarStyle: 'floating' as 'dock' | 'floating' | 'compact',
  controller: null as PelagoStatusBarController | null
}))

vi.mock('@/store/index', () => {
  const useAppStore = Object.assign(
    (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
    { getState: () => mocks.storeState }
  )
  return { useAppStore }
})
vi.mock('@/app-shell/appearance/pelago-experience-mode-store', () => ({
  usePelagoZenHidesChrome: () => false,
  usePelagoWorkspaceTier: () => 'simple'
}))
vi.mock('@/components/app-rail/use-pelago-rail-attention', () => ({
  usePelagoPublishedAttention: () => ({ homeNeedsYou: 0, workingAgents: 0, activeDelegations: 0 })
}))
vi.mock('@/components/pelago-org/PelagoTeamChatSidebarSlot', () => ({
  useActiveTeamChatHostId: () => null
}))
vi.mock('@/components/status-bar/attention/StatusBarAttentionPill', () => ({
  StatusBarAttentionPill: () => null
}))
vi.mock('@/components/workspace-cleanup/removal/run/WorkspaceCleanupStatusChip', () => ({
  WorkspaceCleanupStatusChip: () => null
}))
vi.mock('@/components/status-bar/composition/StatusBarVisibilityMenu', () => ({
  StatusBarVisibilityMenu: () => null
}))
vi.mock('@/components/status-bar/PelagoStatusBarModeMenu', () => ({
  PelagoStatusBarModeMenu: () => <div data-testid="mode-menu" />
}))
vi.mock('@/components/status-bar/StatusBarUsageArea', () => ({
  StatusBarUsageArea: () => <div data-testid="usage-area" />
}))
vi.mock('@/components/status-bar/composition/use-status-bar-controller', () => ({
  useStatusBarController: () => mocks.controller
}))
vi.mock('./pelago-atelier-preferences', () => ({
  usePelagoSidebarMode: () => 'expanded',
  usePelagoStatusBarQuietMeta: () => false,
  usePelagoStatusBarStyle: () => mocks.statusBarStyle
}))
vi.mock('./pelago-stage-geometry', () => ({
  useNarrowShellViewport: () => false
}))
vi.mock('./pelago-sidebar-dock-slot', () => ({
  usePelagoSidebarDockSlot: () => null
}))

import { StatusBarSurface } from '@/components/status-bar/StatusBarSurface'
import { PelagoFloatingQuotaCapsule, PelagoQuotaDock } from './PelagoQuotaDock'

function makeController(): PelagoStatusBarController {
  return {
    anyFetching: false,
    anyVisible: false,
    canSignInFromUsageRow: () => false,
    detectedAgentIds: [],
    enabledExternalAgents: [],
    floatingTerminalActionLabel: 'Show Floating Workspace',
    floatingTerminalShortcut: null,
    handleManageAccounts: vi.fn(),
    handleOpenProviderAccounts: vi.fn(),
    handleRefresh: vi.fn(),
    handleUsageDetails: vi.fn(),
    handleUsageMenuOpenChange: vi.fn(),
    hasEnabledExternalUsageProviders: false,
    hasVisibleUsageMeters: false,
    isEmptyUsageState: false,
    isRefreshing: false,
    menuOpen: false,
    menuPoint: { x: 0, y: 0 },
    ownerUsage: {
      owner: null,
      rateLimits: createEmptyRateLimitState(),
      accounts: null,
      remoteOwner: null,
      refreshRemote: null
    },
    petEnabled: false,
    recordFeatureInteraction: vi.fn(),
    remoteOwner: null,
    rosterProviders: [],
    setMenuOpen: vi.fn(),
    setMenuPoint: vi.fn(),
    setStatusBarUsageMode: vi.fn(),
    showEmptyUsageCta: false,
    showFloatingTerminalToggle: false,
    showFloatingWorkspaceAttentionDot: false,
    showGitBlame: false,
    showPorts: false,
    showResourceUsage: false,
    showSsh: true,
    statusBarItems: [],
    statusBarUsageMode: 'verbose',
    toggleStatusBarItem: vi.fn(),
    usageMenuFocusHandoff: {
      reset: vi.fn(),
      onPointerDownOutside: vi.fn(),
      onCloseAutoFocus: vi.fn()
    },
    usageMenuOpen: false,
    usagePercentageDisplay: 'remaining'
  } as PelagoStatusBarController
}

describe('[R2-20] PelagoFloatingQuotaCapsule suppression in Settings', () => {
  beforeEach(() => {
    mocks.controller = makeController()
    mocks.storeState.activeView = 'settings'
    mocks.statusBarStyle = 'floating'
    document.body.innerHTML = ''
  })

  afterEach(() => {
    cleanup()
    document.body.innerHTML = ''
  })

  it('suppresses PelagoFloatingQuotaCapsule directly when activeView === "settings" and renders outside Settings', () => {
    const controller = makeController()
    const { rerender } = render(
      <PelagoFloatingQuotaCapsule controller={controller} onContextMenuCapture={vi.fn()} />
    )
    expect(document.querySelector('[data-pelago-status-bar="floating"]')).toBeNull()

    mocks.storeState.activeView = 'ztc-dashboard'
    rerender(<PelagoFloatingQuotaCapsule controller={controller} onContextMenuCapture={vi.fn()} />)
    expect(document.querySelector('[data-pelago-status-bar="floating"]')).not.toBeNull()
  })

  it('suppresses PelagoQuotaDock fallback floating capsule when company sidebar unmounts in Settings', () => {
    const shell = document.createElement('div')
    shell.setAttribute('data-pelago-shell', 'company-desk')
    document.body.appendChild(shell)

    const controller = makeController()
    mocks.storeState.activeView = 'settings'
    const { rerender } = render(
      <PelagoQuotaDock controller={controller} onContextMenuCapture={vi.fn()} />
    )
    expect(document.querySelector('[data-pelago-status-bar="floating"]')).toBeNull()

    mocks.storeState.activeView = 'ztc-dashboard'
    rerender(<PelagoQuotaDock controller={controller} onContextMenuCapture={vi.fn()} />)
    expect(document.querySelector('[data-pelago-status-bar="floating"]')).not.toBeNull()
  })

  it('suppresses floating capsule from StatusBarSurface in Settings under both floating and dock styles', () => {
    const shell = document.createElement('div')
    shell.setAttribute('data-pelago-shell', 'company-desk')
    document.body.appendChild(shell)

    mocks.storeState.activeView = 'settings'
    mocks.statusBarStyle = 'floating'
    const { rerender } = render(<StatusBarSurface floatingTerminalOpen={false} />)
    expect(document.querySelector('[data-pelago-status-bar="floating"]')).toBeNull()

    mocks.statusBarStyle = 'dock'
    rerender(<StatusBarSurface floatingTerminalOpen={false} />)
    expect(document.querySelector('[data-pelago-status-bar="floating"]')).toBeNull()
  })
})
