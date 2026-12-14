// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'

const mocks = vi.hoisted(() => ({
  toastWarning: vi.fn(),
  fabricState: {
    providers: [] as unknown[],
    routeGroups: [] as unknown[],
    loading: false
  }
}))

vi.mock('sonner', () => ({
  toast: {
    warning: mocks.toastWarning,
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn()
  }
}))

vi.mock('@/components/bots/use-model-fabric-providers', () => ({
  useModelFabricProviders: () => mocks.fabricState
}))

vi.mock('@/components/native-chat/NativeChatView', () => ({
  default: () => <div data-testid="mock-native-chat-view">Mock NativeChatView</div>
}))

vi.mock('@/components/native-chat/composer/editor/native-chat-composer-editor-owner', () => ({
  NativeChatComposerEditorOwner: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

vi.mock('@/components/native-chat/host-access/native-chat-host-outage-owner', () => ({
  NativeChatHostOutageOwner: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

vi.mock('@/components/native-chat/pane/ownership/native-chat-pane-lifetime', () => ({
  NativeChatPaneLifetime: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

vi.mock('@/components/native-chat/pane/ownership/native-chat-view-memory', () => ({
  NativeChatViewTabContext: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

vi.mock('@/components/ui/activity-portal-container', () => ({
  ActivityPortalContainer: ({ children }: { children: React.ReactNode }) => <>{children}</>
}))

import { PelagoIdeAgentPanel } from './PelagoIdeAgentPanel'
import { openPelagoIdeReviewChanges } from './pelago-ide-agent-review'
import {
  resetPelagoIdeAgentSessionRegistryForTest,
  setPelagoIdeAgentSession
} from './pelago-ide-agent-session-registry'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeLeftOpen,
  setPelagoIdeLeftTab
} from './pelago-ide-layout-store'

const initialStoreState = useAppStore.getState()

describe('PelagoIdeAgentPanel', () => {
  beforeEach(() => {
    mocks.toastWarning.mockClear()
    mocks.fabricState = { providers: [], routeGroups: [], loading: false }
    resetPelagoIdeAgentSessionRegistryForTest()
    useAppStore.setState(initialStoreState, true)
    setPelagoIdeLeftOpen(false)
    setPelagoIdeLeftTab('explorer')
  })

  afterEach(() => {
    cleanup()
    resetPelagoIdeAgentSessionRegistryForTest()
    useAppStore.setState(initialStoreState, true)
  })

  it('surfaces visible toast + highlighted alert CTA and focuses Configure Model Fabric when sending while unconfigured', () => {
    render(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={360} />
      </TooltipProvider>
    )

    const quickPromptBtn = screen.getByRole('button', {
      name: 'Summarize this repository structure'
    })
    fireEvent.click(quickPromptBtn)

    expect(mocks.toastWarning).toHaveBeenCalledTimes(1)
    const setupBanner = document.querySelector('[data-pelago-ide-direct-setup]')
    expect(setupBanner?.getAttribute('data-pelago-ide-setup-attention')).toBe('true')
    expect(setupBanner?.getAttribute('role')).toBe('alert')
    const configureBtn = document.querySelector('[data-pelago-ide-open-model-fabric]')
    expect(document.activeElement).toBe(configureBtn)

    // Typing and clicking Send also provides visible feedback rather than swallowing the click.
    const textarea = screen.getByLabelText('Plan, Build, or describe a code change…')
    fireEvent.change(textarea, { target: { value: 'Fix tests' } })
    const sendBtn = screen.getByRole('button', { name: 'Send to AI Agent' })
    fireEvent.click(sendBtn)
    expect(mocks.toastWarning).toHaveBeenCalledTimes(2)
  })

  it('passes staged area, staged rename oldPath, and unresolved conflicts through openUncommittedEntry and reveals Source Control on multi-file diffs', () => {
    const openDiff = vi.fn()
    const openConflictFile = vi.fn()
    const trackConflictPath = vi.fn()
    useAppStore.setState({ openDiff, openConflictFile, trackConflictPath })

    const singleStaged: GitStatusEntry[] = [
      { path: 'src/a.ts', status: 'modified', area: 'staged' }
    ]
    openPelagoIdeReviewChanges({
      worktreeId: 'wt-1',
      worktreePath: '/repo',
      gitEntries: singleStaged
    })
    expect(openDiff).toHaveBeenCalledWith(
      'wt-1',
      '/repo/src/a.ts',
      'src/a.ts',
      'typescript',
      true,
      {}
    )
    expect(getPelagoIdeLayoutState().leftTab).toBe('explorer')

    // Staged rename preserves oldPath and reveals Source Control when multiple files changed
    openDiff.mockClear()
    const multiChanged: GitStatusEntry[] = [
      { path: 'src/new.ts', oldPath: 'src/old.ts', status: 'renamed', area: 'staged' },
      { path: 'src/b.ts', status: 'modified', area: 'unstaged' }
    ]
    openPelagoIdeReviewChanges({
      worktreeId: 'wt-1',
      worktreePath: '/repo',
      gitEntries: multiChanged
    })
    expect(openDiff).toHaveBeenCalledWith(
      'wt-1',
      '/repo/src/new.ts',
      'src/new.ts',
      'typescript',
      true,
      { oldPath: 'src/old.ts' }
    )
    expect(getPelagoIdeLayoutState().leftOpen).toBe(true)
    expect(getPelagoIdeLayoutState().leftTab).toBe('source-control')

    // Unresolved merge conflict opens the conflict editor instead of plain diff
    openDiff.mockClear()
    const conflictEntry: GitStatusEntry = {
      path: 'src/conflict.ts',
      status: 'modified',
      area: 'unstaged',
      conflictKind: 'both_modified',
      conflictStatus: 'unresolved'
    }
    openPelagoIdeReviewChanges({
      worktreeId: 'wt-1',
      worktreePath: '/repo',
      gitEntries: [conflictEntry]
    })
    expect(trackConflictPath).toHaveBeenCalledWith('wt-1', 'src/conflict.ts', 'both_modified')
    expect(openConflictFile).toHaveBeenCalledWith('wt-1', '/repo', conflictEntry, 'typescript', {})
    expect(openDiff).not.toHaveBeenCalled()
  })

  it('shows non-blocking Model Fabric setup warning banner for restored pelago-direct session when keys are missing', () => {
    const openZtcDashboardPage = vi.fn()
    useAppStore.setState({ openZtcDashboardPage })
    setPelagoIdeAgentSession({
      sessionId: 'sess-restored',
      tabId: 'tab-restored',
      agent: 'pelago-direct',
      title: 'Restored Chat',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-1'
    })

    render(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={360} />
      </TooltipProvider>
    )

    const activeBanner = document.querySelector('[data-pelago-ide-active-direct-setup]')
    expect(activeBanner).not.toBeNull()
    expect(activeBanner?.getAttribute('role')).toBe('alert')

    const configureBtn = activeBanner?.querySelector('[data-pelago-ide-open-model-fabric]')
    expect(configureBtn).not.toBeNull()
    fireEvent.click(configureBtn as Element)
    expect(openZtcDashboardPage).toHaveBeenCalledWith('shared', { sharedTab: 'models' })
  })

  it('requires 2-step confirmation before resetting an active session and shows an active-file context chip', () => {
    useAppStore.setState({
      openFiles: [
        {
          id: 'file-1',
          worktreeId: 'wt-1',
          filePath: '/repo/src/index.ts',
          relativePath: 'src/index.ts',
          language: 'typescript',
          isDirty: false,
          mode: 'edit'
        }
      ],
      activeFileId: 'file-1',
      activeFileIdByWorktree: { 'wt-1': 'file-1' }
    })
    setPelagoIdeAgentSession({
      sessionId: 'sess-active',
      tabId: 'tab-active',
      agent: 'claude',
      title: 'Live Refactor',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-1'
    })

    render(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={360} />
      </TooltipProvider>
    )

    // Active file context chip is visible during live chat
    const chip = document.querySelector('[data-pelago-ide-active-file-chip]')
    expect(chip).not.toBeNull()
    expect(chip?.textContent).toContain('index.ts')
    expect(document.querySelector('[data-pelago-ide-copy-file-ref]')).not.toBeNull()

    // First click on "+ New agent chat" does NOT destroy the session; shows inline confirmation
    const newChatBtn = document.querySelector('[data-pelago-ide-agent-new]')
    expect(newChatBtn).not.toBeNull()
    fireEvent.click(newChatBtn as Element)
    expect(screen.getByTestId('mock-native-chat-view')).toBeTruthy()
    expect(document.querySelector('[data-pelago-ide-agent-new-confirm]')).not.toBeNull()

    // Clicking Cancel aborts reset and keeps the live session intact
    fireEvent.click(document.querySelector('[data-pelago-ide-agent-new-cancel]') as Element)
    expect(screen.getByTestId('mock-native-chat-view')).toBeTruthy()
    expect(document.querySelector('[data-pelago-ide-agent-new-confirm]')).toBeNull()

    // Confirming on second click actually resets the session
    fireEvent.click(document.querySelector('[data-pelago-ide-agent-new]') as Element)
    fireEvent.click(document.querySelector('[data-pelago-ide-agent-new-confirm]') as Element)
    expect(screen.queryByTestId('mock-native-chat-view')).toBeNull()
  })
})
