// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setPelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { TooltipProvider } from '@/components/ui/tooltip'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { createEmptyRateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  getPelagoQuotaVisible,
  parsePelagoQuotaVisible,
  resetPelagoQuotaVisibleCacheForTesting,
  setPelagoQuotaVisible
} from './pelago-shell-preferences'
import type { PelagoStatusBarController } from './PelagoUsageRosterPanelContent'

const mocks = vi.hoisted(() => ({
  toastInfo: vi.fn(),
  shortWindow: false,
  controller: null as PelagoStatusBarController | null,
  storeState: {
    activeView: 'ztc-dashboard',
    statusBarVisible: true,
    setStatusBarVisible: vi.fn(),
    settingsSearchQuery: '',
    settings: {
      pelagoEnabledExternalAgents: ['claude', 'codex', 'antigravity'] as string[],
      floatingTerminalEnabled: false,
      floatingTerminalTriggerLocation: 'status-bar' as 'status-bar' | 'floating-button'
    } as Record<string, unknown> | null,
    statusBarItems: ['claude', 'codex', 'antigravity', 'ssh'] as string[],
    sshTargetLabels: new Map<string, string>(),
    runtimeEnvironments: [] as unknown[],
    floatingWorkspacePanelOpen: false,
    openSettingsTarget: vi.fn(),
    openSettingsPage: vi.fn(),
    closeSettingsPage: vi.fn(),
    openMobilePage: vi.fn(),
    openZtcDashboardPage: vi.fn()
  },
  floatingUnread: false,
  attentionVisible: false,
  ownServiceReady: false
}))

vi.mock('@/components/bots/use-model-fabric-providers', () => ({
  useModelFabricProviders: () => ({ providers: [], routeGroups: [], known: true })
}))
vi.mock('./pelago-ide-agent-readiness', async (original) => ({
  ...(await original<object>()),
  isModelFabricReady: () => mocks.ownServiceReady
}))
vi.mock('sonner', () => ({
  toast: { info: mocks.toastInfo, error: vi.fn(), success: vi.fn() }
}))
vi.mock('@/store/index', () => {
  const useAppStore = Object.assign(
    (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
    { getState: () => mocks.storeState }
  )
  return { useAppStore }
})
vi.mock('@/store/workspaces/floating/floating-workspace-unread-selector', () => ({
  selectFloatingWorkspaceHasUnread: () => mocks.floatingUnread
}))
vi.mock('@/components/status-bar/composition/use-status-bar-controller', () => ({
  useStatusBarController: () => mocks.controller
}))
vi.mock('./pelago-stage-geometry', () => ({
  useMediaQueryMatch: () => mocks.shortWindow
}))
vi.mock('@/components/status-bar/usage/UsageRosterPanel', () => ({
  UsageRosterPanel: ({
    providers,
    display,
    statusBarUsageMode,
    onStatusBarUsageModeChange
  }: {
    providers: readonly ProviderRateLimits[]
    display: string
    statusBarUsageMode: string
    onStatusBarUsageModeChange?: unknown
  }) => (
    <div
      data-testid="mock-usage-roster-panel"
      data-display={display}
      data-mode={statusBarUsageMode}
      data-has-picker={String(onStatusBarUsageModeChange !== undefined)}
    >
      {providers.map((p) => p.provider).join(',')}
    </div>
  )
}))
vi.mock('@/components/status-bar/attention/StatusBarAttentionPill', () => ({
  StatusBarAttentionPill: ({ variant }: { variant?: string }) =>
    mocks.attentionVisible ? (
      <button type="button" data-testid="mock-attention-row" data-variant={variant}>
        1 agent to resume
      </button>
    ) : null
}))
vi.mock('@/components/workspace-cleanup/removal/run/WorkspaceCleanupStatusChip', () => ({
  WorkspaceCleanupStatusChip: () => null
}))
vi.mock('@/components/status-bar/host-connections/SshStatusSegment', () => ({
  SshStatusSegment: () => <span data-testid="mock-ssh-segment">1</span>
}))
vi.mock('@/lib/keyboard/with-shortcut-hint', () => ({
  useFloatingWorkspaceShortcutLabel: () => null,
  withShortcutHint: (label: string) => label
}))

import { Home } from 'lucide-react'
import { PelagoStatusBarModeSetting } from './PelagoAppearanceShellControls'
import { PelagoCompanySidebarPinnedNav } from './PelagoCompanySidebarRoster'
import { PelagoSidebarFooter } from './PelagoSidebarFooter'
import { PelagoSidebarQuotaCard } from './PelagoSidebarQuotaCard'

function makeProvider(
  provider: ProviderRateLimits['provider'],
  overrides: Partial<ProviderRateLimits> = {}
): ProviderRateLimits {
  return {
    provider,
    session: null,
    weekly: null,
    updatedAt: Date.now(),
    error: null,
    status: 'ok',
    ...overrides
  }
}

function makeController(
  overrides: Partial<PelagoStatusBarController> = {}
): PelagoStatusBarController {
  return {
    anyFetching: false,
    anyVisible: true,
    canSignInFromUsageRow: () => true,
    detectedAgentIds: ['claude', 'codex', 'antigravity'],
    enabledExternalAgents: ['claude', 'codex', 'antigravity'],
    floatingTerminalActionLabel: 'Show Floating Workspace',
    floatingTerminalShortcut: null,
    handleManageAccounts: vi.fn(),
    handleOpenProviderAccounts: vi.fn(),
    handleRefresh: vi.fn().mockResolvedValue(undefined),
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
    statusBarItems: ['claude', 'codex', 'antigravity', 'ssh'],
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

describe('PelagoSidebarQuotaCard — 8 states, sorting, popover, hide/restore, rail/topbar & legacy storage', () => {
  const futureReset = Date.now() + 2 * 3_600_000

  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    resetPelagoQuotaVisibleCacheForTesting()
    publishBots([])
    setPelagoWorkspaceTier('simple')
    mocks.shortWindow = false
    mocks.floatingUnread = false
    mocks.attentionVisible = false
    mocks.storeState.activeView = 'ztc-dashboard'
    mocks.storeState.statusBarVisible = true
    mocks.storeState.settingsSearchQuery = ''
    mocks.storeState.setStatusBarVisible = vi.fn((next: boolean) => {
      mocks.storeState.statusBarVisible = next
    })
    Object.assign(window, {
      api: { ui: { set: vi.fn().mockResolvedValue(undefined) } }
    })
    mocks.storeState.settings = {
      pelagoEnabledExternalAgents: ['claude', 'codex', 'antigravity'],
      floatingTerminalEnabled: false,
      floatingTerminalTriggerLocation: 'status-bar'
    }
    mocks.storeState.statusBarItems = ['claude', 'codex', 'antigravity', 'ssh']
    mocks.storeState.sshTargetLabels = new Map()
    mocks.storeState.runtimeEnvironments = []
    mocks.storeState.floatingWorkspacePanelOpen = false
    mocks.controller = makeController()
  })

  afterEach(() => {
    cleanup()
    publishBots([])
    setPelagoWorkspaceTier('simple')
  })

  it('renders normal, low (<20%), exhausted (0%), loading, error (Retry, never 0%), sign-in, payg, and empty states', () => {
    const refresh = vi.fn().mockResolvedValue(undefined)
    const openProvider = vi.fn()

    // Normal + Low + Exhausted
    mocks.controller = makeController({
      handleRefresh: refresh,
      handleOpenProviderAccounts: openProvider,
      rosterProviders: [
        makeProvider('codex', {
          session: { usedPercent: 28, windowMinutes: 300, resetsAt: futureReset, resetDescription: null }
        }),
        makeProvider('antigravity', {
          session: { usedPercent: 88, windowMinutes: 300, resetsAt: futureReset, resetDescription: null }
        }),
        makeProvider('claude', {
          session: { usedPercent: 100, windowMinutes: 300, resetsAt: futureReset, resetDescription: null }
        })
      ]
    })

    const { rerender } = render(
      <TooltipProvider>
        <PelagoSidebarQuotaCard key="state-1" variant="card" />
      </TooltipProvider>
    )
    expect(document.querySelector('[data-pelago-quota-row="claude"]')?.getAttribute('data-pelago-quota-state')).toBe('exhausted')
    expect(document.querySelector('[data-pelago-quota-row="antigravity"]')?.getAttribute('data-pelago-quota-state')).toBe('low')
    expect(document.querySelector('[data-pelago-quota-row="codex"]')?.getAttribute('data-pelago-quota-state')).toBe('normal')
    expect(screen.getByText('Claude')).toBeTruthy()
    expect(screen.getByText('Antigravity')).toBeTruthy()
    expect(screen.getByText('Codex')).toBeTruthy()
    expect(screen.getByText('72%')).toBeTruthy()
    expect(screen.getByText('12%')).toBeTruthy()
    expect(screen.getByText('Limit reached')).toBeTruthy()

    // Loading + Error (real reason + Retry, NEVER 0%) + Sign-in
    mocks.controller = makeController({
      handleRefresh: refresh,
      handleOpenProviderAccounts: openProvider,
      rosterProviders: [
        makeProvider('claude', { status: 'fetching', updatedAt: undefined }),
        makeProvider('codex', { status: 'error', error: 'Service unreachable', updatedAt: undefined }),
        makeProvider('antigravity', {
          status: 'error',
          error: 'Not signed in',
          updatedAt: undefined,
          usageMetadata: { failureKind: 'missing-credentials' }
        })
      ]
    })
    rerender(
      <TooltipProvider>
        <PelagoSidebarQuotaCard key="state-2" variant="card" />
      </TooltipProvider>
    )
    expect(screen.getByText('Loading…')).toBeTruthy()
    const errorRow = document.querySelector('[data-pelago-quota-row="codex"]')!
    expect(errorRow.textContent).toContain('Service unreachable')
    expect(errorRow.textContent).not.toContain('0%')
    fireEvent.click(document.querySelector('[data-pelago-quota-retry="codex"]')!)
    expect(refresh).toHaveBeenCalledTimes(1)

    fireEvent.click(document.querySelector('[data-pelago-quota-signin="antigravity"]')!)
    expect(openProvider).toHaveBeenCalledWith('antigravity')

    // Pay-as-you-go (real balance, no fabricated spend)
    mocks.controller = makeController({
      rosterProviders: [
        makeProvider('deepseek', {
          prepaidBalance: {
            available: true,
            entries: [{ currencyCode: 'USD', total: 18.4, granted: 0, toppedUp: 18.4 }]
          }
        })
      ]
    })
    rerender(
      <TooltipProvider>
        <PelagoSidebarQuotaCard key="state-3" variant="card" />
      </TooltipProvider>
    )
    expect(screen.getByText('Pay as you go')).toBeTruthy()
    expect(screen.getByText(/\$18\.40/)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/spent today|今天已花/i)

    // Empty state (no external agents enabled)
    mocks.storeState.settings = { pelagoEnabledExternalAgents: [] }
    rerender(
      <TooltipProvider>
        <PelagoSidebarQuotaCard key="state-4" variant="card" />
      </TooltipProvider>
    )
    expect(screen.getByText('No model services yet')).toBeTruthy()
    fireEvent.click(document.querySelector('[data-pelago-quota-add-service]')!)
    expect(mocks.storeState.openSettingsTarget).toHaveBeenCalledWith({ pane: 'agents', repoId: null })
  })

  it('says it is still loading until the first reading is in, and only then that there is no service', () => {
    const view = (key: string): React.JSX.Element => (
      <TooltipProvider>
        <PelagoSidebarQuotaCard key={key} variant="card" />
      </TooltipProvider>
    )
    mocks.controller = makeController({ usageMenuOpen: true })
    const { rerender } = render(view('unread'))
    expect(screen.getAllByText('Loading…')).toHaveLength(2)
    expect(screen.queryByText('No model services yet')).toBeNull()
    expect(document.querySelector('[data-pelago-quota-add-service]')).toBeNull()
    expect(document.querySelector('[data-pelago-quota-popover-add]')).toBeNull()

    const read = createEmptyRateLimitState()
    read.codex = makeProvider('codex', { status: 'unavailable' })
    read.antigravity = makeProvider('antigravity', { status: 'unavailable' })
    const { ownerUsage } = makeController()
    mocks.controller = makeController({ ownerUsage: { ...ownerUsage, rateLimits: read } })
    rerender(view('read'))
    expect(screen.getByText('No model services yet')).toBeTruthy()
    expect(document.querySelector('[data-pelago-quota-add-service]')).toBeTruthy()

    mocks.ownServiceReady = true
    rerender(view('own service'))
    expect(screen.getByText('No quota info for your services')).toBeTruthy()
    expect(document.querySelector('[data-pelago-quota-add-service]')).toBeNull()
    mocks.ownServiceReady = false
  })

  it('shows top 3 + "2 more" for 5 services, collapses to 1 row on short windows (<=600px), and syncs Used vs Remaining in card & popover', () => {
    mocks.controller = makeController({
      usagePercentageDisplay: 'used',
      usageMenuOpen: true,
      rosterProviders: [
        makeProvider('kimi', { session: { usedPercent: 10, windowMinutes: 300, resetsAt: futureReset, resetDescription: null } }),
        makeProvider('codex', { session: { usedPercent: 85, windowMinutes: 300, resetsAt: futureReset, resetDescription: null } }),
        makeProvider('claude', { session: { usedPercent: 100, windowMinutes: 300, resetsAt: futureReset, resetDescription: null } }),
        makeProvider('antigravity', { session: { usedPercent: 40, windowMinutes: 300, resetsAt: futureReset, resetDescription: null } }),
        makeProvider('deepseek', { status: 'fetching', updatedAt: undefined })
      ]
    })

    const { rerender } = render(
      <TooltipProvider>
        <PelagoSidebarQuotaCard key="normal-height" variant="card" />
      </TooltipProvider>
    )
    expect(screen.getByText('Used quota')).toBeTruthy()
    expect(document.querySelectorAll('[data-pelago-quota-row]')).toHaveLength(3)
    expect(document.querySelector('[data-pelago-quota-more-count]')?.textContent).toContain('2 more')
    // Popover renders UsageRosterPanel with matching "used" display + Visible services submenu.
    expect(screen.getByTestId('mock-usage-roster-panel').getAttribute('data-display')).toBe('used')
    // The details always list every pool, whatever the engineering bar is set to.
    expect(screen.getByTestId('mock-usage-roster-panel').getAttribute('data-mode')).toBe('verbose')
    expect(screen.getByTestId('mock-usage-roster-panel').getAttribute('data-has-picker')).toBe('false')
    expect(document.querySelector('[data-pelago-quota-visible-services]')).not.toBeNull()

    // Short window (height <= 600px): only header + 1 tightest row (Claude).
    mocks.shortWindow = true
    rerender(
      <TooltipProvider>
        <PelagoSidebarQuotaCard key="short-height" variant="card" />
      </TooltipProvider>
    )
    const rows = document.querySelectorAll('[data-pelago-quota-row]')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.getAttribute('data-pelago-quota-row')).toBe('claude')
    expect(document.querySelector('[data-pelago-quota-more-count]')?.textContent).toContain('4 more')
  })

  it('hides via More menu, right-click, and Shift+F10 with restore toast, and restores via Settings switch', () => {
    mocks.controller = makeController({
      rosterProviders: [
        makeProvider('claude', {
          session: { usedPercent: 30, windowMinutes: 300, resetsAt: futureReset, resetDescription: null }
        })
      ]
    })

    const { rerender } = render(
      <TooltipProvider>
        <PelagoSidebarQuotaCard variant="card" />
        <PelagoStatusBarModeSetting />
      </TooltipProvider>
    )

    // Right-click opens actions menu with Hide model quota.
    fireEvent.contextMenu(document.querySelector('[data-pelago-quota-card]')!)
    expect(document.querySelector('[data-pelago-quota-hide]')).not.toBeNull()

    // Click Hide model quota -> hides card and fires toast pointing to Settings -> Appearance.
    fireEvent.click(document.querySelector('[data-pelago-quota-hide]')!)
    expect(getPelagoQuotaVisible()).toBe(false)
    expect(mocks.toastInfo).toHaveBeenCalledWith(expect.stringMatching(/Settings.*Appearance/i))

    rerender(
      <TooltipProvider>
        <PelagoSidebarQuotaCard variant="card" />
        <PelagoStatusBarModeSetting />
      </TooltipProvider>
    )
    expect(document.querySelector('[data-pelago-quota-card]')).toBeNull()

    // Restore via single Settings -> Appearance switch "Show model quota".
    const toggle = screen.getByRole('switch', { name: 'Show model quota' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(getPelagoQuotaVisible()).toBe(true)

    rerender(
      <TooltipProvider>
        <PelagoSidebarQuotaCard variant="card" />
        <PelagoStatusBarModeSetting />
      </TooltipProvider>
    )
    expect(document.querySelector('[data-pelago-quota-card]')).not.toBeNull()

    // Shift+F10 also opens the hide menu via keyboard.
    fireEvent.keyDown(document.querySelector('[data-pelago-quota-card]')!, {
      key: 'F10',
      shiftKey: true
    })
    expect(document.querySelector('[data-pelago-quota-hide]')).not.toBeNull()
  })

  it('renders rail and topbar compact entries with alert triangles when low/exhausted and hides all variants on Settings page', () => {
    mocks.controller = makeController({
      rosterProviders: [
        makeProvider('claude', {
          session: { usedPercent: 90, windowMinutes: 300, resetsAt: futureReset, resetDescription: null }
        })
      ]
    })

    const { rerender } = render(
      <TooltipProvider>
        <PelagoSidebarQuotaCard variant="rail" />
        <PelagoSidebarQuotaCard variant="topbar" />
      </TooltipProvider>
    )
    const railBtn = document.querySelector('[data-pelago-rail-quota]')!
    const topbarBtn = document.querySelector('[data-pelago-topbar-quota]')!
    expect(railBtn.querySelector('[data-pelago-quota-alert]')).not.toBeNull()
    expect(topbarBtn.querySelector('[data-pelago-quota-alert]')).not.toBeNull()
    expect(topbarBtn.textContent).toContain('Quota')

    // Never shown on Settings page.
    mocks.storeState.activeView = 'settings'
    rerender(
      <TooltipProvider>
        <PelagoSidebarQuotaCard key="settings-card" variant="card" />
        <PelagoSidebarQuotaCard key="settings-rail" variant="rail" />
        <PelagoSidebarQuotaCard key="settings-topbar" variant="topbar" />
      </TooltipProvider>
    )
    expect(document.querySelector('[data-pelago-quota-card]')).toBeNull()
    expect(document.querySelector('[data-pelago-rail-quota]')).toBeNull()
    expect(document.querySelector('[data-pelago-topbar-quota]')).toBeNull()
  })

  it('handles legacy localStorage saved values cleanly without throwing', () => {
    expect(parsePelagoQuotaVisible('hidden')).toBe(false)
    expect(parsePelagoQuotaVisible('always')).toBe(true)
    expect(parsePelagoQuotaVisible('projects-only')).toBe(true)
    expect(parsePelagoQuotaVisible(null)).toBe(true)
    expect(parsePelagoQuotaVisible('unknown-garbage')).toBe(true)

    window.localStorage.setItem('pelago.statusBarStyle.v1', 'floating')
    window.localStorage.setItem('pelago.statusBarQuietMeta.v1', 'true')
    window.localStorage.setItem('pelago.statusBarMode.v1', 'projects-only')
    resetPelagoQuotaVisibleCacheForTesting()
    expect(getPelagoQuotaVisible()).toBe(true)

    window.localStorage.setItem('pelago.statusBarMode.v1', 'hidden')
    resetPelagoQuotaVisibleCacheForTesting()
    expect(getPelagoQuotaVisible()).toBe(false)

    act(() => {
      setPelagoQuotaVisible(true)
    })
    expect(window.localStorage.getItem('pelago.statusBarMode.v1')).toBe('always')
  })

  it('wires sidebar footer (no standalone Gauge menu, floating terminal dot, remote aux row, Zen Focus in More) and Briefing attention row', async () => {
    mocks.storeState.settings = {
      pelagoEnabledExternalAgents: [],
      floatingTerminalEnabled: true,
      floatingTerminalTriggerLocation: 'status-bar'
    }
    mocks.storeState.sshTargetLabels = new Map([['ssh-host-1', 'GPU-CRSC']])
    mocks.floatingUnread = true
    mocks.attentionVisible = true

    render(
      <TooltipProvider>
        <PelagoCompanySidebarPinnedNav
          primaryItems={[
            { id: 'briefing', label: 'Briefing', icon: Home, active: true, onClick: vi.fn() }
          ]}
          showSearch={false}
          searchQuery=""
          onSearchChange={vi.fn()}
        />
        <PelagoSidebarFooter
          activeView="ztc-dashboard"
          appVersion="0.1.0"
          showRailOptions
          onChangeSidebarMode={vi.fn()}
          onOpenWhatsNew={vi.fn()}
          onOpenFeedback={vi.fn()}
        />
      </TooltipProvider>
    )

    // Attention row sits right beneath Briefing nav item.
    const briefingBtn = document.querySelector('[data-pelago-nav="briefing"]')!
    expect(briefingBtn.nextElementSibling?.getAttribute('data-testid')).toBe('mock-attention-row')
    expect(briefingBtn.nextElementSibling?.getAttribute('data-variant')).toBe('sidebar-row')

    // Standalone Gauge status-bar menu button is deleted.
    expect(document.querySelector('[data-pelago-statusbar-menu]')).toBeNull()

    // Floating terminal entry with unread attention dot appears in bottom utility row.
    expect(document.querySelector('[data-floating-terminal-attention]')).not.toBeNull()

    // Aux row mounts remote host indicator above the quota card.
    expect(await screen.findByTestId('mock-ssh-segment')).toBeTruthy()

    // More menu has Zen Focus and omits duplicate "Switch to Engineering Mode" in Company Mode.
    const moreBtn = screen.getByRole('button', { name: 'Help and shell options' })
    fireEvent.pointerDown(moreBtn)
    fireEvent.click(moreBtn)
    expect(document.querySelector('[data-pelago-toggle-zen-menu]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-toggle-tier-menu]')).toBeNull()
  })
})
