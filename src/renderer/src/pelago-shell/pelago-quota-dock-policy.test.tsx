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
  },
  useStatusBarController: vi.fn<() => PelagoStatusBarController | null>(() => null)
}))

vi.mock('@/store/index', () => {
  const useAppStore = Object.assign(
    (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
    { getState: () => mocks.storeState }
  )
  return { useAppStore }
})
vi.mock('@/components/status-bar/composition/use-status-bar-controller', () => ({
  useStatusBarController: () => mocks.useStatusBarController()
}))
vi.mock('./PelagoUsageRosterPanelContent', () => ({
  PelagoUsageRosterPanelContent: () => <div data-testid="usage-roster-panel" />
}))

import { setPelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { TooltipProvider } from '@/components/ui/tooltip'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import {
  getPelagoQuotaVisible,
  resetPelagoQuotaVisibleCacheForTesting,
  setPelagoQuotaVisible,
  shouldKeepPelagoQuotaPollingActive,
  shouldRenderPelagoStatusBar
} from './pelago-shell-preferences'
import { PelagoSidebarQuotaCard } from './PelagoSidebarQuotaCard'
import { PelagoStatusBarHost } from './PelagoStatusBarHost'

function makeController(
  overrides: Partial<PelagoStatusBarController> = {}
): PelagoStatusBarController {
  return {
    anyFetching: false,
    anyVisible: false,
    canSignInFromUsageRow: () => false,
    detectedAgentIds: [],
    enabledExternalAgents: ['claude'],
    floatingTerminalActionLabel: 'Show Floating Workspace',
    floatingTerminalShortcut: null,
    handleManageAccounts: vi.fn(),
    handleOpenProviderAccounts: vi.fn(),
    handleRefresh: vi.fn(),
    handleUsageDetails: vi.fn(),
    handleUsageMenuOpenChange: vi.fn(),
    hasEnabledExternalUsageProviders: true,
    hasVisibleUsageMeters: true,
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

describe('Pelago quota card polling, hide persistence, and startup hydration invariants', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetPelagoQuotaVisibleCacheForTesting()
    publishBots([])
    setPelagoWorkspaceTier('simple')
    mocks.storeState.persistedUIReady = true
    mocks.storeState.statusBarVisible = true
    mocks.storeState.activeView = 'ztc-dashboard'
    mocks.storeState.rateLimits = createEmptyRateLimitState()
    mocks.storeState.setStatusBarVisible = vi.fn((next: boolean) => {
      mocks.storeState.statusBarVisible = next
    })
    mocks.storeState.settings = { pelagoEnabledExternalAgents: [] }
    mocks.useStatusBarController.mockReset()
    mocks.useStatusBarController.mockReturnValue(makeController())
    Object.assign(window, {
      api: { ui: { set: vi.fn().mockResolvedValue(undefined) } }
    })
  })

  afterEach(() => {
    cleanup()
    publishBots([])
    setPelagoWorkspaceTier('simple')
  })

  it('never keeps external quota polling active when no external agents are enabled or when hidden', () => {
    expect(
      shouldKeepPelagoQuotaPollingActive({
        storeVisible: true,
        quotaVisible: true,
        enabledExternalAgents: []
      })
    ).toBe(false)
    expect(
      shouldKeepPelagoQuotaPollingActive({
        storeVisible: true,
        quotaVisible: false,
        enabledExternalAgents: ['claude']
      })
    ).toBe(false)
    expect(
      shouldKeepPelagoQuotaPollingActive({
        storeVisible: false,
        quotaVisible: true,
        enabledExternalAgents: ['claude']
      })
    ).toBe(false)
    expect(
      shouldKeepPelagoQuotaPollingActive({
        storeVisible: true,
        quotaVisible: true,
        enabledExternalAgents: ['claude']
      })
    ).toBe(true)

    expect(
      shouldRenderPelagoStatusBar({
        storeVisible: true,
        quotaVisible: false
      })
    ).toBe(false)

    setPelagoQuotaVisible(false)
    expect(getPelagoQuotaVisible()).toBe(false)
    expect(mocks.storeState.setStatusBarVisible).toHaveBeenCalledWith(false)

    setPelagoQuotaVisible(true)
    expect(getPelagoQuotaVisible()).toBe(true)
    expect(mocks.storeState.setStatusBarVisible).toHaveBeenCalledWith(true)
  })

  it('does not mount useStatusBarController or poll when no external agent is enabled and no employee uses one', () => {
    render(
      <TooltipProvider>
        <PelagoSidebarQuotaCard />
      </TooltipProvider>
    )
    expect(document.querySelector('[data-pelago-quota-empty]')).not.toBeNull()
    expect(mocks.useStatusBarController).not.toHaveBeenCalled()
  })

  it('activates live quota fetching when an employee uses an external agent even if the settings switch is off', () => {
    const antigravityReading: ProviderRateLimits = {
      provider: 'antigravity',
      session: { usedPercent: 25, windowMinutes: 300, resetsAt: null, resetDescription: null },
      weekly: null,
      updatedAt: Date.now(),
      error: null,
      status: 'ok'
    }
    mocks.useStatusBarController.mockReturnValue(
      makeController({
        enabledExternalAgents: ['antigravity'],
        rosterProviders: [antigravityReading]
      })
    )
    publishBots([makeTestBot({ id: 'chief', agent: 'antigravity' })])

    const { unmount } = render(
      <TooltipProvider>
        <PelagoSidebarQuotaCard />
      </TooltipProvider>
    )
    expect(mocks.useStatusBarController).toHaveBeenCalled()
    expect(document.querySelector('[data-pelago-quota-row="antigravity"]')).not.toBeNull()
    unmount()

    mocks.useStatusBarController.mockClear()
    publishBots([])
    render(
      <TooltipProvider>
        <PelagoSidebarQuotaCard />
      </TooltipProvider>
    )
    expect(mocks.useStatusBarController).not.toHaveBeenCalled()
  })

  it('stays hidden once hidden and does not self-restore on rerenders', () => {
    mocks.storeState.settings = { pelagoEnabledExternalAgents: ['claude'] }
    setPelagoQuotaVisible(false)

    const { rerender } = render(
      <TooltipProvider>
        <PelagoSidebarQuotaCard />
      </TooltipProvider>
    )
    expect(document.querySelector('[data-pelago-quota-card]')).toBeNull()
    expect(mocks.useStatusBarController).not.toHaveBeenCalled()

    rerender(
      <TooltipProvider>
        <PelagoSidebarQuotaCard />
      </TooltipProvider>
    )
    expect(getPelagoQuotaVisible()).toBe(false)
    expect(document.querySelector('[data-pelago-quota-card]')).toBeNull()
    expect(mocks.useStatusBarController).not.toHaveBeenCalled()
  })

  it('re-enables quota visibility in PelagoStatusBarHost when statusBarVisible flips false -> true in both Company and Engineering Mode', () => {
    for (const tier of ['simple', 'pro'] as const) {
      setPelagoWorkspaceTier(tier)
      mocks.storeState.settings = { pelagoEnabledExternalAgents: [] }
      mocks.storeState.statusBarVisible = false
      setPelagoQuotaVisible(false)
      mocks.storeState.setStatusBarVisible.mockClear()

      const { rerender, unmount } = render(
        <PelagoStatusBarHost activeView="terminal">
          <div data-testid="status-bar-child" />
        </PelagoStatusBarHost>
      )
      expect(getPelagoQuotaVisible()).toBe(false)
      expect(screen.queryByTestId('status-bar-child')).toBeNull()

      // Simulate native menu View -> Appearance -> Show Status Bar flipping statusBarVisible false -> true.
      mocks.storeState.statusBarVisible = true
      rerender(
        <PelagoStatusBarHost activeView="terminal">
          <div data-testid="status-bar-child" />
        </PelagoStatusBarHost>
      )

      expect(getPelagoQuotaVisible()).toBe(true)
      expect(mocks.storeState.setStatusBarVisible).not.toHaveBeenCalledWith(false)
      // Engineering Mode mounts the bottom status bar; Company Mode uses the sidebar quota card instead.
      if (tier === 'pro') {
        expect(screen.getByTestId('status-bar-child')).toBeTruthy()
      } else {
        expect(screen.queryByTestId('status-bar-child')).toBeNull()
      }
      unmount()
    }
  })

  it('never overwrites hidden state during persistedUIReady hydration', () => {
    mocks.storeState.persistedUIReady = false
    mocks.storeState.statusBarVisible = false
    setPelagoQuotaVisible(false)
    mocks.storeState.setStatusBarVisible.mockClear()

    const { rerender } = render(
      <PelagoStatusBarHost activeView="terminal">
        <div data-testid="status-bar-child" />
      </PelagoStatusBarHost>
    )
    expect(getPelagoQuotaVisible()).toBe(false)

    // Hydration completes with persisted statusBarVisible=true while user had hidden quota.
    mocks.storeState.persistedUIReady = true
    mocks.storeState.statusBarVisible = true
    rerender(
      <PelagoStatusBarHost activeView="terminal">
        <div data-testid="status-bar-child" />
      </PelagoStatusBarHost>
    )

    expect(getPelagoQuotaVisible()).toBe(false)
    expect(mocks.storeState.setStatusBarVisible).toHaveBeenCalledWith(false)
  })
})
