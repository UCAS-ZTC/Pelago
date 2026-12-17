// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { setPelagoIdeDedicatedEditorWorktree } from '@/pelago-shell/pelago-ide-layout-store'
import { publishFocusedLineBlame } from '@/components/editor/blame/git-blame-line-store'
import { GitBlameStatusSegment } from './GitBlameStatusSegment'
import { StatusBarUsageArea } from './StatusBarUsageArea'
import type { StatusBarController } from './composition/use-status-bar-controller'

const initialStoreState = useAppStore.getState()

function makeUsageController(overrides: Partial<StatusBarController> = {}): StatusBarController {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: focused controller stub for StatusBarUsageArea visibility tests.
  return {
    anyFetching: false,
    anyVisible: false,
    canSignInFromUsageRow: () => false,
    detectedAgentIds: [],
    enabledExternalAgents: [],
    floatingTerminalActionLabel: 'Show Floating Workspace',
    floatingTerminalShortcut: '',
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
    menuPoint: null,
    ownerUsage: {
      isLocal: true,
      ownerLabel: 'Local',
      claudeAccounts: [],
      codexAccounts: [],
      antigravityAccounts: []
    } as never,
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
    showGitBlame: true,
    showPorts: false,
    showResourceUsage: true,
    showSsh: false,
    statusBarItems: ['resource-usage', 'git-blame'],
    statusBarUsageMode: 'compact',
    toggleStatusBarItem: vi.fn(),
    usageMenuFocusHandoff: {
      reset: vi.fn(),
      onCloseAutoFocus: vi.fn()
    } as never,
    usageMenuOpen: false,
    usagePercentageDisplay: 'remaining',
    ...overrides
  } as StatusBarController
}

describe('[P2-51a] StatusBar Git Blame in Engineering Mode & zero-CLI orphan refresh button', () => {
  beforeEach(() => {
    useAppStore.setState(initialStoreState, true)
    publishFocusedLineBlame(null)
    setPelagoIdeDedicatedEditorWorktree(null, false)
  })

  afterEach(() => {
    cleanup()
    publishFocusedLineBlame(null)
    setPelagoIdeDedicatedEditorWorktree(null, false)
    useAppStore.setState(initialStoreState, true)
  })

  it('displays GitBlameStatusSegment in Engineering Mode even when activeTabType is terminal', () => {
    const wtId = 'repo-1::/repo'
    publishFocusedLineBlame({
      ownerId: 'editor-1',
      fileId: 'file-1',
      line: {
        kind: 'commit',
        commit: {
          oid: '1234567890abcdef',
          author: 'Alice',
          authorEmail: 'alice@example.com',
          authorTime: Date.now() - 3600_000,
          summary: 'feat: dedicated editor blame'
        }
      },
      stale: false,
      released: false,
      git: null
    })
    useAppStore.setState({
      activeWorktreeId: wtId,
      activeTabType: 'terminal',
      activeFileId: 'file-1',
      activeFileIdByWorktree: { [wtId]: 'file-1' }
    })

    // Outside Engineering Mode, terminal activeTabType hides Git Blame.
    const { rerender } = render(
      <TooltipProvider>
        <GitBlameStatusSegment />
      </TooltipProvider>
    )
    expect(screen.queryByRole('button', { name: /Git blame:/i })).toBeNull()

    // In Engineering Mode with dedicated editor active for the worktree, Git Blame shows cleanly.
    setPelagoIdeDedicatedEditorWorktree(wtId, true, LOCAL_EXECUTION_HOST_ID)
    rerender(
      <TooltipProvider>
        <GitBlameStatusSegment />
      </TooltipProvider>
    )
    expect(screen.getByRole('button', { name: /Git blame:.*Alice/i })).toBeTruthy()
  })

  it('omits the dead Refresh usage data button in zero-CLI mode even when showResourceUsage is true', () => {
    const zeroCliController = makeUsageController({
      showResourceUsage: true,
      hasEnabledExternalUsageProviders: false,
      hasVisibleUsageMeters: false,
      anyVisible: false,
      isEmptyUsageState: false
    })
    const { rerender } = render(
      <TooltipProvider>
        <StatusBarUsageArea controller={zeroCliController} />
      </TooltipProvider>
    )
    expect(document.querySelector('[data-usage-refresh]')).toBeNull()

    // Even if a caller passed anyVisible=true without enabled external usage providers, refresh stays hidden.
    rerender(
      <TooltipProvider>
        <StatusBarUsageArea
          controller={makeUsageController({
            anyVisible: true,
            hasEnabledExternalUsageProviders: false,
            hasVisibleUsageMeters: false
          })}
        />
      </TooltipProvider>
    )
    expect(document.querySelector('[data-usage-refresh]')).toBeNull()

    // When an external usage provider is enabled and visible, the refresh button renders normally.
    rerender(
      <TooltipProvider>
        <StatusBarUsageArea
          controller={makeUsageController({
            anyVisible: true,
            hasEnabledExternalUsageProviders: true,
            hasVisibleUsageMeters: true
          })}
        />
      </TooltipProvider>
    )
    expect(document.querySelector('[data-usage-refresh]')).not.toBeNull()
  })
})
