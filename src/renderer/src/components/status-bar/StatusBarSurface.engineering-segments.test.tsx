// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getEffectivePelagoWorkspaceTier,
  setPelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { createEmptyRateLimitState } from '../../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type { ProviderRateLimits } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { DEFAULT_STATUS_BAR_ITEMS } from '../../../../shared/status-bar/status-bar-defaults'
import { AppearanceStatusBarSection } from '../settings/appearance/AppearanceStatusBarSection'
import { StatusBarVisibilityMenu } from './composition/StatusBarVisibilityMenu'
import { useStatusBarController } from './composition/use-status-bar-controller'
import { StatusBarSurface } from './StatusBarSurface'

const segmentMocks = vi.hoisted(() => ({
  pairedWebClient: false
}))

vi.mock('@/app-shell/chrome/desktop-window-chrome', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isPairedWebClientWindow: () => segmentMocks.pairedWebClient
}))
vi.mock('./plugins/PluginStatusBarItems', () => ({
  PluginStatusBarItems: () => <span data-testid="plugin-status-bar-items" />
}))
vi.mock('./CaffeinateStatusSegment', () => ({
  CaffeinateStatusSegment: () => <span data-testid="caffeinate-status-segment" />
}))
vi.mock('./GitBlameStatusSegment', () => ({
  GitBlameStatusSegment: () => <span data-testid="git-blame-status-segment" />
}))
vi.mock('./resources/ResourceUsageStatusSegment', () => ({
  ResourceUsageStatusSegment: () => <span data-testid="resource-usage-status-segment" />
}))
vi.mock('./host-connections/PortsStatusSegment', () => ({
  PortsStatusSegment: () => <span data-testid="ports-status-segment" />
}))
vi.mock('./host-connections/SshStatusSegment', () => ({
  SshStatusSegment: () => <span data-testid="ssh-status-segment" />
}))
vi.mock('../workspace-cleanup/removal/run/WorkspaceCleanupStatusChip', () => ({
  WorkspaceCleanupStatusChip: () => <span data-testid="workspace-cleanup-status-chip" />
}))
vi.mock('./attention/StatusBarAttentionPill', () => ({
  StatusBarAttentionPill: () => <span data-testid="status-bar-attention-pill" />
}))
vi.mock('./PelagoIdeStatusBarRemoteMenu', () => ({
  PelagoIdeStatusBarRemoteMenu: () => <span data-testid="ide-remote-menu" />
}))

const initialStoreState = useAppStore.getState()

function okLimit(provider: ProviderRateLimits['provider']): ProviderRateLimits {
  return {
    provider,
    session: { usedPercent: 35, windowMinutes: 300, resetsAt: null, resetDescription: null },
    weekly: null,
    updatedAt: Date.now(),
    error: null,
    status: 'ok'
  }
}

describe('Engineering Mode status bar segments, wheel scrolling, and trigger defaults', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    segmentMocks.pairedWebClient = false
    useAppStore.setState(initialStoreState, true)
    setPelagoWorkspaceTier('pro')
  })

  afterEach(() => {
    cleanup()
    setPelagoWorkspaceTier('simple')
    useAppStore.setState(initialStoreState, true)
  })

  it('mounts usage (for enabled external agents), Git Blame, Resource Manager, Ports, SSH, Caffeinate, Plugins, Cleanup, Attention, and Floating Terminal toggle in Engineering Mode', async () => {
    const settings = {
      ...getDefaultSettings('/tmp/pelago'),
      pelagoEnabledExternalAgents: ['claude'] as const,
      floatingTerminalEnabled: true,
      floatingTerminalTriggerLocation: 'status-bar' as const
    }
    useAppStore.setState({
      statusBarVisible: true,
      statusBarItems: [...DEFAULT_STATUS_BAR_ITEMS],
      detectedAgentIds: ['claude'],
      ensureDetectedAgents: vi.fn().mockResolvedValue(undefined),
      settings: settings as never,
      rateLimits: createEmptyRateLimitState({ claude: okLimit('claude') })
    })

    render(
      <TooltipProvider>
        <StatusBarSurface floatingTerminalOpen={false} />
      </TooltipProvider>
    )

    expect(document.querySelector('[data-pelago-status-bar="pro"]')).not.toBeNull()
    expect(document.querySelector('[data-usage-area]')).not.toBeNull()
    expect(screen.getByTestId('plugin-status-bar-items')).toBeTruthy()
    expect(screen.getByTestId('caffeinate-status-segment')).toBeTruthy()
    expect(screen.getByTestId('git-blame-status-segment')).toBeTruthy()
    expect(screen.getByTestId('workspace-cleanup-status-chip')).toBeTruthy()
    expect(screen.getByTestId('status-bar-attention-pill')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Show Floating Workspace/i })).toBeTruthy()

    await waitFor(() => {
      expect(screen.getByTestId('resource-usage-status-segment')).toBeTruthy()
      expect(screen.getByTestId('ports-status-segment')).toBeTruthy()
      expect(screen.getByTestId('ssh-status-segment')).toBeTruthy()
    })

    // Turning off user switches hides those segments immediately.
    act(() => {
      useAppStore.setState({ statusBarItems: [] })
    })
    expect(screen.queryByTestId('git-blame-status-segment')).toBeNull()
    expect(screen.queryByTestId('resource-usage-status-segment')).toBeNull()
    expect(screen.queryByTestId('ports-status-segment')).toBeNull()
    expect(screen.queryByTestId('ssh-status-segment')).toBeNull()
  })

  it('keeps external usage hidden and does not probe external agents when none are enabled', () => {
    const ensureDetectedAgents = vi.fn().mockResolvedValue(undefined)
    useAppStore.setState({
      statusBarVisible: true,
      statusBarItems: [...DEFAULT_STATUS_BAR_ITEMS],
      detectedAgentIds: ['claude'],
      ensureDetectedAgents,
      settings: {
        ...getDefaultSettings('/tmp/pelago'),
        pelagoEnabledExternalAgents: []
      },
      rateLimits: createEmptyRateLimitState({ claude: okLimit('claude') })
    })

    render(
      <TooltipProvider>
        <StatusBarSurface floatingTerminalOpen={false} />
      </TooltipProvider>
    )

    expect(document.querySelector('[data-usage-area]')).toBeNull()
    expect(ensureDetectedAgents).not.toHaveBeenCalled()
  })

  it('scrolls the Engineering Mode status bar strip horizontally on vertical wheel input', () => {
    useAppStore.setState({
      statusBarVisible: true,
      statusBarItems: [...DEFAULT_STATUS_BAR_ITEMS],
      settings: { ...getDefaultSettings('/tmp/pelago'), pelagoEnabledExternalAgents: [] }
    })

    render(
      <TooltipProvider>
        <StatusBarSurface floatingTerminalOpen={false} />
      </TooltipProvider>
    )

    const strip = document.querySelector('[data-pelago-ide-status-strip]') as HTMLDivElement | null
    expect(strip).not.toBeNull()
    const event = new WheelEvent('wheel', { deltaY: 60, deltaX: 0, cancelable: true })
    strip!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(strip!.scrollLeft).toBe(60)
  })

  it('defaults undefined floatingTerminalTriggerLocation to status-bar so the toggle never vanishes on both ends', () => {
    const settingsWithoutLocation = {
      ...getDefaultSettings('/tmp/pelago'),
      floatingTerminalEnabled: true,
      floatingTerminalTriggerLocation: undefined
    }
    useAppStore.setState({
      statusBarVisible: true,
      statusBarItems: [...DEFAULT_STATUS_BAR_ITEMS],
      settings: settingsWithoutLocation as never
    })

    const { result } = renderHook(() => useStatusBarController(false))
    expect(result.current?.showFloatingTerminalToggle).toBe(true)
  })

  it('marks Engineering-only switches clearly in Company Mode Settings and allows Remote Hosts toggle without switching modes', () => {
    setPelagoWorkspaceTier('simple')
    const settings = {
      ...getDefaultSettings('/tmp/pelago'),
      pelagoEnabledExternalAgents: []
    }
    useAppStore.setState({
      statusBarVisible: true,
      statusBarItems: ['git-blame', 'ports', 'resource-usage'],
      settings,
      settingsSearchQuery: ''
    })

    render(
      <TooltipProvider>
        <AppearanceStatusBarSection settings={settings} forceVisiblePrimary />
      </TooltipProvider>
    )

    // Resource Manager, Ports, and Git Blame only appear in Engineering Mode.
    expect(screen.getAllByText(/Only takes effect in Engineering Mode/i).length).toBeGreaterThanOrEqual(3)

    cleanup()

    const { result } = renderHook(() => useStatusBarController(false))
    Object.defineProperty(window, 'api', {
      value: { ui: { set: vi.fn().mockResolvedValue(undefined) } },
      configurable: true,
      writable: true
    })
    render(
      <TooltipProvider>
        <StatusBarVisibilityMenu controller={{ ...result.current!, menuOpen: true }} />
      </TooltipProvider>
    )
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Remote Hosts' }))
    expect(useAppStore.getState().statusBarItems).toContain('ssh')
    expect(getEffectivePelagoWorkspaceTier()).toBe('simple')

    // Engineering-only items still promote to Engineering Mode when turned on.
    useAppStore.setState({ statusBarItems: [] })
    cleanup()
    const { result: fresh } = renderHook(() => useStatusBarController(false))
    render(
      <TooltipProvider>
        <StatusBarVisibilityMenu controller={{ ...fresh.current!, menuOpen: true }} />
      </TooltipProvider>
    )
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: /Ports/i }))
    expect(useAppStore.getState().statusBarItems).toContain('ports')
    expect(getEffectivePelagoWorkspaceTier()).toBe('pro')
  })
})
