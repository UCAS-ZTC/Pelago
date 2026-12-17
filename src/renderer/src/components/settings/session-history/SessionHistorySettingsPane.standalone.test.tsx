// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { canShowRightSidebarForState } from '@/components/right-sidebar/visibility/right-sidebar-visibility'
import { getDefaultRightSidebarActivityItems } from '@/components/right-sidebar/activity-bar/right-sidebar-default-activity-items'
import { getVisibleRightSidebarActivityItems } from '@/components/right-sidebar/activity-bar/right-sidebar-activity-visibility'
import { resolveRightSidebarEffectiveTab } from '@/components/right-sidebar/activity-bar/right-sidebar-effective-tab'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SessionHistorySettingsPane } from './SessionHistorySettingsPane'

const mocks = vi.hoisted(() => ({
  bots: [] as { id: string; paused: boolean; folderWorkspaceId?: string; hostId: string }[],
  switchTier: vi.fn(),
  localStatus: null as {
    enabled: boolean
    phase: string
    filesIndexed: number
    filesDue: number
    filesFailed: number
    degradedRoots: string[]
    lastSweepCompletedAt: number | null
  } | null
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => mocks.bots
}))

vi.mock('@/pelago-shell/pelago-mode-workspace-memory', () => ({
  switchPelagoWorkspaceTier: (...args: unknown[]) => mocks.switchTier(...args)
}))

vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => false
}))

vi.mock('../runtime-environments/catalog/use-runtime-environment-catalog', () => ({
  useRuntimeEnvironmentCatalog: () => ({ environments: [], detailsByEnvironmentId: {} })
}))

vi.mock('../../session-search/use-session-search-status', () => ({
  useSessionSearchStatus: () => ({ status: mocks.localStatus, failed: false })
}))

vi.mock('./SessionSearchAdvancedSection', () => ({
  SessionSearchAdvancedSection: () => <div data-testid="session-search-advanced" />
}))

const initialStoreState = useAppStore.getState()

function makeSettings(): GlobalSettings {
  return {
    pelagoEnabledExternalAgents: [],
    aiVaultSearch: { enabled: true }
  } as unknown as GlobalSettings
}

describe('SessionHistorySettingsPane pure company mode & Vault sidebar visibility (P1-1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
    mocks.bots = []
    mocks.localStatus = null
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('opens Vault sidebar in pure Company mode from a suppressed view without switching to pro tier', () => {
    mocks.bots = [
      {
        id: 'bot-chief',
        paused: false,
        folderWorkspaceId: 'fw-chief',
        hostId: LOCAL_EXECUTION_HOST_ID
      }
    ]
    useAppStore.setState({
      activeView: 'settings',
      previousViewBeforeSettings: 'ztc-dashboard',
      activeWorktreeId: null
    })
    render(
      <TooltipProvider>
        <SessionHistorySettingsPane settings={makeSettings()} updateSettings={vi.fn(async () => {})} />
      </TooltipProvider>
    )

    expect(
      screen.getByText(/Session History indexes Pelago Direct & external CLI sessions/i)
    ).toBeTruthy()
    const openBtn = screen.getByRole('button', { name: /^Open$/i }) as HTMLButtonElement
    expect(openBtn.disabled).toBe(false)

    fireEvent.click(openBtn)
    const state = useAppStore.getState()
    expect(mocks.switchTier).not.toHaveBeenCalled()
    expect(state.activeView).toBe('terminal')
    expect(state.rightSidebarTab).toBe('vault')
    expect(state.rightSidebarOpen).toBe(true)
    expect(
      canShowRightSidebarForState({
        activeView: state.activeView,
        hasActiveWorktree: state.activeWorktreeId !== null,
        rightSidebarOpen: state.rightSidebarOpen,
        rightSidebarTab: state.rightSidebarTab
      })
    ).toBe(true)
  })

  it('keeps current bot workspace active when opening Vault sidebar from Settings in Company mode', () => {
    mocks.bots = [
      {
        id: 'bot-chief',
        paused: false,
        folderWorkspaceId: 'fw-chief',
        hostId: LOCAL_EXECUTION_HOST_ID
      }
    ]
    useAppStore.setState({
      activeView: 'settings',
      previousViewBeforeSettings: 'terminal',
      activeWorktreeId: 'folder:fw-chief'
    })
    render(
      <TooltipProvider>
        <SessionHistorySettingsPane settings={makeSettings()} updateSettings={vi.fn(async () => {})} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: /^Open$/i }))
    const state = useAppStore.getState()
    expect(mocks.switchTier).not.toHaveBeenCalled()
    expect(state.activeView).toBe('terminal')
    expect(state.activeWorktreeId).toBe('folder:fw-chief')
    expect(state.rightSidebarOpen).toBe(true)
    expect(state.rightSidebarTab).toBe('vault')
  })

  it('allows Vault right sidebar without an active worktree and keeps Vault routable on bot pages', () => {
    expect(
      canShowRightSidebarForState({
        activeView: 'terminal',
        hasActiveWorktree: false,
        rightSidebarOpen: false,
        rightSidebarTab: 'vault'
      })
    ).toBe(false)
    expect(
      canShowRightSidebarForState({
        activeView: 'terminal',
        hasActiveWorktree: false,
        rightSidebarOpen: true,
        rightSidebarTab: 'explorer'
      })
    ).toBe(false)
    expect(
      canShowRightSidebarForState({
        activeView: 'terminal',
        hasActiveWorktree: false,
        rightSidebarOpen: true,
        rightSidebarTab: 'vault'
      })
    ).toBe(true)

    const defaults = getDefaultRightSidebarActivityItems({
      t: translate,
      explorerShortcut: '',
      sourceControlShortcut: '',
      checksShortcut: '',
      portsShortcut: '',
      isBot: true
    })
    const botItemsWithVault = getVisibleRightSidebarActivityItems(defaults, {
      isFolder: true,
      isFolderWorkspace: true,
      hasRemoteHost: false,
      isBot: true,
      includeVault: true
    })
    expect(botItemsWithVault.some((item) => item.id === 'vault')).toBe(true)
    expect(
      resolveRightSidebarEffectiveTab({
        normalizedActiveTab: 'vault',
        visibleItems: botItemsWithVault,
        activeFolderWorkspaceKey: 'folder:fw-chief',
        rememberedFolderTab: 'vault',
        leadWithFirstTab: true
      })
    ).toBe('vault')
  })
})
