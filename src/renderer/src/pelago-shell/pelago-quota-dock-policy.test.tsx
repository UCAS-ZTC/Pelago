// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyRateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { PelagoStatusBarController } from './PelagoUsageRosterPanelContent'

const mocks = vi.hoisted(() => ({
  storeState: {
    persistedUIReady: true,
    statusBarVisible: true,
    setStatusBarVisible: vi.fn(),
    settings: { pelagoEnabledExternalAgents: [] as string[] } as Record<string, unknown> | null,
    sshTargetLabels: new Map<string, string>(),
    runtimeEnvironments: [] as unknown[],
    sidebarOpen: true,
    sidebarWidth: 240,
    activeView: 'ztc-dashboard',
    rateLimits: null as RateLimitState | null,
    openSettingsTarget: vi.fn(),
    openSettingsPage: vi.fn()
  }
}))

vi.mock('@/store/index', () => {
  const useAppStore = Object.assign(
    (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
    { getState: () => mocks.storeState }
  )
  return { useAppStore }
})
vi.mock('@/components/app-rail/use-pelago-rail-attention', () => ({
  usePelagoPublishedAttention: () => ({ homeNeedsYou: 0 })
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
  StatusBarUsageArea: ({ controller }: { controller: PelagoStatusBarController }) => (
    <div data-testid="usage-area" data-count={controller.rosterProviders.length}>
      {controller.rosterProviders.map((p) => p.provider).join(',')}
    </div>
  )
}))
vi.mock('./pelago-atelier-preferences', () => ({
  setPelagoSidebarMode: vi.fn(),
  usePelagoSidebarMode: () => 'expanded',
  usePelagoStatusBarQuietMeta: () => false,
  usePelagoStatusBarStyle: () => 'dock'
}))
vi.mock('./pelago-stage-geometry', () => ({
  useNarrowShellViewport: () => false
}))
vi.mock('@/components/status-bar/usage/use-owner-usage-rate-limits', () => ({
  useAccountOwnerUsage: vi.fn(() => ({
    owner: null,
    rateLimits: mocks.storeState.rateLimits,
    accounts: null,
    remoteOwner: null,
    refreshRemote: null
  }))
}))
vi.mock('@/components/status-bar/composition/use-status-bar-controller', () => ({
  useStatusBarControllerWithOwner: vi.fn(() => null)
}))

import { setPelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import {
  getPelagoStatusBarMode,
  setPelagoStatusBarMode,
  shouldKeepPelagoQuotaPollingActive,
  shouldRenderPelagoStatusBar
} from './pelago-shell-preferences'
import { PelagoFloatingQuotaCapsule, PelagoQuotaDock } from './PelagoQuotaDock'
import { PelagoSidebarQuotasPill } from './PelagoSidebarQuotasPill'
import { PelagoStatusBarHost } from './PelagoStatusBarHost'

function makeController(
  overrides: Partial<PelagoStatusBarController> = {}
): PelagoStatusBarController {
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
    usagePercentageDisplay: 'remaining',
    ...overrides
  } as PelagoStatusBarController
}

describe('Pelago quota dock, sidebar pill, and shell preferences under Plan A', () => {
  beforeEach(() => {
    window.localStorage.clear()
    mocks.storeState.persistedUIReady = true
    mocks.storeState.statusBarVisible = true
    mocks.storeState.rateLimits = createEmptyRateLimitState()
    mocks.storeState.setStatusBarVisible = vi.fn((next: boolean) => {
      mocks.storeState.statusBarVisible = next
    })
    mocks.storeState.settings = { pelagoEnabledExternalAgents: [] }
    Object.assign(window, {
      api: { ui: { set: vi.fn().mockResolvedValue(undefined) } }
    })
  })

  afterEach(cleanup)

  it('never keeps external quota polling active when no external agents are enabled or when hidden', () => {
    expect(
      shouldKeepPelagoQuotaPollingActive({
        storeVisible: true,
        mode: 'always',
        enabledExternalAgents: []
      })
    ).toBe(false)
    expect(
      shouldKeepPelagoQuotaPollingActive({
        storeVisible: true,
        mode: 'hidden',
        enabledExternalAgents: ['claude']
      })
    ).toBe(false)
    expect(
      shouldKeepPelagoQuotaPollingActive({
        storeVisible: false,
        mode: 'always',
        enabledExternalAgents: ['claude']
      })
    ).toBe(false)
    expect(
      shouldKeepPelagoQuotaPollingActive({
        storeVisible: true,
        mode: 'always',
        enabledExternalAgents: ['claude']
      })
    ).toBe(true)

    expect(
      shouldRenderPelagoStatusBar({
        storeVisible: true,
        mode: 'hidden',
        activeView: 'terminal',
        isBotWorkspaceActive: false
      })
    ).toBe(false)

    setPelagoStatusBarMode('hidden')
    expect(mocks.storeState.setStatusBarVisible).toHaveBeenCalledWith(false)
    setPelagoStatusBarMode('always')
    expect(mocks.storeState.setStatusBarVisible).toHaveBeenCalledWith(true)
  })

  it('keeps PelagoQuotaDock, PelagoFloatingQuotaCapsule, and PelagoSidebarQuotasPill clean when pelagoEnabledExternalAgents is empty', () => {
    const emptyController = makeController()
    const { rerender } = render(
      <PelagoQuotaDock controller={emptyController} onContextMenuCapture={vi.fn()} />
    )
    expect(screen.getByTestId('usage-area').getAttribute('data-count')).toBe('0')
    expect(screen.queryByRole('button', { name: /Quota percentage display/i })).toBeNull()

    rerender(
      <PelagoFloatingQuotaCapsule controller={emptyController} onContextMenuCapture={vi.fn()} />
    )
    expect(screen.getByRole('button', { name: 'Model Routing Center' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Model Quotas' })).toBeNull()

    const { container } = render(<PelagoSidebarQuotasPill hostId="local" />)
    expect(container.firstChild).toBeNull()
  })

  it('offers the quota of a program an employee works with, though no switch in settings is on', () => {
    publishBots([makeTestBot({ id: 'chief', agent: 'antigravity' })])
    mocks.storeState.statusBarVisible = false
    const { unmount } = render(<PelagoSidebarQuotasPill hostId="local" />)
    expect(screen.getByRole('button', { name: /Model Quotas/i })).toBeTruthy()
    unmount()
    publishBots([])
    const { container } = render(<PelagoSidebarQuotasPill hostId="local" />)
    expect(container.firstChild).toBeNull()
  })

  it('renders enabled external providers in PelagoQuotaDock when opted in', () => {
    const claudeReading: ProviderRateLimits = {
      provider: 'claude',
      session: { usedPercent: 20, windowMinutes: 300, resetsAt: null, resetDescription: null },
      weekly: null,
      updatedAt: Date.now(),
      error: null,
      status: 'ok'
    }
    const claudeController = makeController({
      enabledExternalAgents: ['claude'],
      hasEnabledExternalUsageProviders: true,
      hasVisibleUsageMeters: true,
      rosterProviders: [claudeReading]
    })
    render(<PelagoQuotaDock controller={claudeController} onContextMenuCapture={vi.fn()} />)
    expect(screen.getByTestId('usage-area').textContent).toBe('claude')
  })

  it('[H-4 / Bug #1 & M-1] renders PelagoSidebarQuotasPill safely when pelagoEnabledExternalAgents is ["claude"] and fails closed on undefined', () => {
    mocks.storeState.settings = {}
    const { container, rerender } = render(<PelagoSidebarQuotasPill hostId="local" />)
    expect(container.firstChild).toBeNull()

    mocks.storeState.settings = { pelagoEnabledExternalAgents: ['claude'] }
    mocks.storeState.statusBarVisible = false
    rerender(<PelagoSidebarQuotasPill hostId="local" />)
    expect(screen.getByRole('button', { name: /Model Quotas/i })).toBeTruthy()

    mocks.storeState.statusBarVisible = true
    setPelagoStatusBarMode('always')
    rerender(<PelagoSidebarQuotasPill hostId="local" />)
    expect(screen.getByRole('button', { name: /Model Quotas/i })).toBeTruthy()
  })

  it('[Bug #5 / P1-13] promotes statusBarMode to "always" in PelagoStatusBarHost when statusBarVisible flips false -> true in both Company Mode and Engineering Mode', () => {
    for (const tier of ['simple', 'pro'] as const) {
      setPelagoWorkspaceTier(tier)
      mocks.storeState.settings = { pelagoEnabledExternalAgents: [] }
      mocks.storeState.statusBarVisible = false
      setPelagoStatusBarMode('hidden')
      mocks.storeState.setStatusBarVisible.mockClear()

      const { rerender, unmount } = render(
        <PelagoStatusBarHost activeView="terminal">
          <div data-testid="status-bar-child" />
        </PelagoStatusBarHost>
      )
      expect(getPelagoStatusBarMode()).toBe('hidden')
      expect(screen.queryByTestId('status-bar-child')).toBeNull()

      // Simulate native menu View -> Appearance -> Show Status Bar flipping statusBarVisible false -> true.
      mocks.storeState.statusBarVisible = true
      rerender(
        <PelagoStatusBarHost activeView="terminal">
          <div data-testid="status-bar-child" />
        </PelagoStatusBarHost>
      )

      expect(getPelagoStatusBarMode()).toBe('always')
      expect(mocks.storeState.setStatusBarVisible).not.toHaveBeenCalledWith(false)
      expect(screen.getByTestId('status-bar-child')).toBeTruthy()
      unmount()
    }
    setPelagoWorkspaceTier('simple')
  })

  it('[Bug #16] never overwrites mode="hidden" to "always" during persistedUIReady hydration', () => {
    mocks.storeState.persistedUIReady = false
    mocks.storeState.statusBarVisible = false
    setPelagoStatusBarMode('hidden')
    mocks.storeState.setStatusBarVisible.mockClear()

    const { rerender } = render(
      <PelagoStatusBarHost activeView="terminal">
        <div data-testid="status-bar-child" />
      </PelagoStatusBarHost>
    )
    expect(getPelagoStatusBarMode()).toBe('hidden')

    // Hydration completes with legacy persisted statusBarVisible=true while mode='hidden'.
    mocks.storeState.persistedUIReady = true
    mocks.storeState.statusBarVisible = true
    rerender(
      <PelagoStatusBarHost activeView="terminal">
        <div data-testid="status-bar-child" />
      </PelagoStatusBarHost>
    )

    expect(getPelagoStatusBarMode()).toBe('hidden')
    expect(mocks.storeState.setStatusBarVisible).toHaveBeenCalledWith(false)
  })
})
