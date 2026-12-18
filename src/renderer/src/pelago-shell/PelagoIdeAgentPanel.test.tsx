// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'

const mocks = vi.hoisted(() => ({
  toastWarning: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  fabricState: {
    providers: [] as unknown[],
    routeGroups: [] as unknown[],
    loading: false
  }
}))

vi.mock('sonner', () => ({
  toast: {
    warning: mocks.toastWarning,
    error: mocks.toastError,
    success: mocks.toastSuccess,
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
import {
  getEffectivePelagoWorkspaceTier,
  setPelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { openPelagoIdeReviewChanges } from './pelago-ide-agent-review'
import {
  getPelagoIdeAgentComposerDraft,
  hydratePelagoIdeAgentComposerDraftsFromStorage,
  updatePelagoIdeAgentComposerDraft
} from './pelago-ide-agent-composer-drafts'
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
    mocks.toastError.mockClear()
    mocks.toastSuccess.mockClear()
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

  it('opens combined diff view via openAllDiffs for changes and preserves conflict editor for a single unresolved merge conflict', () => {
    const openAllDiffs = vi.fn()
    const openConflictFile = vi.fn()
    const trackConflictPath = vi.fn()
    useAppStore.setState({ openAllDiffs, openConflictFile, trackConflictPath })

    const singleStaged: GitStatusEntry[] = [
      { path: 'src/a.ts', status: 'modified', area: 'staged' }
    ]
    openPelagoIdeReviewChanges({
      worktreeId: 'wt-1',
      worktreePath: '/repo',
      gitEntries: singleStaged
    })
    expect(openAllDiffs).toHaveBeenCalledWith('wt-1', '/repo')
    expect(getPelagoIdeLayoutState().leftTab).toBe('explorer')

    // Multi-file changes open combined diff view and reveal Source Control sidebar.
    openAllDiffs.mockClear()
    const multiChanged: GitStatusEntry[] = [
      { path: 'src/new.ts', oldPath: 'src/old.ts', status: 'renamed', area: 'staged' },
      { path: 'src/b.ts', status: 'modified', area: 'unstaged' }
    ]
    openPelagoIdeReviewChanges({
      worktreeId: 'wt-1',
      worktreePath: '/repo',
      gitEntries: multiChanged
    })
    expect(openAllDiffs).toHaveBeenCalledWith('wt-1', '/repo')
    expect(getPelagoIdeLayoutState().leftOpen).toBe(true)
    expect(getPelagoIdeLayoutState().leftTab).toBe('source-control')

    // Single unresolved merge conflict still opens the conflict editor cleanly.
    openAllDiffs.mockClear()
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
    expect(openAllDiffs).not.toHaveBeenCalled()
  })

  it('inserts @activeFile reference on Turn 1, persists drafts across reloads, and prompts honestly on WSL when no external CLI is enabled', () => {
    useAppStore.setState({
      openFiles: [
        {
          id: 'file-app',
          worktreeId: 'wt-1',
          filePath: '/repo/src/app.ts',
          relativePath: 'src/app.ts',
          language: 'typescript',
          isDirty: false,
          mode: 'edit'
        }
      ],
      activeFileId: 'file-app',
      activeFileIdByWorktree: { 'wt-1': 'file-app' }
    })

    render(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={360} />
      </TooltipProvider>
    )

    const insertBtn = document.querySelector('[data-pelago-ide-insert-active-file]')
    expect(insertBtn).not.toBeNull()
    fireEvent.click(insertBtn as Element)

    const textarea = screen.getByLabelText(
      'Plan, Build, or describe a code change…'
    ) as HTMLTextAreaElement
    expect(textarea.value).toBe('@src/app.ts ')

    // Simulate reload: re-hydrate from localStorage and verify draft & mode survive.
    updatePelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, 'wt-1', { agentMode: 'ask' })
    hydratePelagoIdeAgentComposerDraftsFromStorage()
    const restored = getPelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, 'wt-1')
    expect(restored.draft).toBe('@src/app.ts ')
    expect(restored.agentMode).toBe('ask')

    cleanup()

    // On a WSL worktree with no external CLIs enabled, do not pretend Claude is available; show honest setup banner.
    const openSettingsPage = vi.fn()
    const openSettingsTarget = vi.fn()
    useAppStore.setState({
      openSettingsPage,
      openSettingsTarget,
      repos: [
        {
          id: 'repo-wsl',
          path: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\app',
          displayName: 'app',
          badgeColor: '#000',
          addedAt: 0,
          executionHostId: LOCAL_EXECUTION_HOST_ID
        }
      ],
      worktreesByRepo: {
        'repo-wsl': [
          {
            id: 'repo-wsl::\\\\wsl.localhost\\Ubuntu\\home\\dev\\app',
            repoId: 'repo-wsl',
            path: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\app',
            head: 'abc',
            branch: 'refs/heads/main',
            isBare: false,
            isMainWorktree: true,
            displayName: 'main',
            comment: '',
            linkedIssue: null,
            linkedPR: null,
            linkedLinearIssue: null,
            isArchived: false,
            isUnread: false,
            isPinned: false,
            sortOrder: 0,
            lastActivityAt: 0,
            hostId: LOCAL_EXECUTION_HOST_ID
          }
        ]
      }
    })
    const wslWorktreeId = 'repo-wsl::\\\\wsl.localhost\\Ubuntu\\home\\dev\\app'
    render(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId={wslWorktreeId} width={360} />
      </TooltipProvider>
    )

    const remoteBanner = document.querySelector('[data-pelago-ide-remote-cli-setup]')
    expect(remoteBanner).not.toBeNull()
    const openAgentsBtn = document.querySelector('[data-pelago-ide-open-agent-settings]')
    expect(openAgentsBtn).not.toBeNull()
    fireEvent.click(openAgentsBtn as Element)
    expect(openSettingsPage).toHaveBeenCalledTimes(1)
    expect(openSettingsTarget).toHaveBeenCalledWith({ pane: 'agents', repoId: null })
  })

  it('shows non-blocking Model Fabric setup warning banner for restored pelago-direct session when keys are missing and switches to Company Mode on Configure click', () => {
    setPelagoWorkspaceTier('pro')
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
    expect(getEffectivePelagoWorkspaceTier()).toBe('simple')
    expect(openZtcDashboardPage).toHaveBeenCalledWith('shared', { sharedTab: 'models' })
  })

  it('[P3-59a] hides Git diff quick prompt on plain non-Git local folders and shows general folder analysis prompts', () => {
    const folderWorktreeId = 'folder:/tmp/notes'
    useAppStore.setState({
      activeWorktreeId: folderWorktreeId,
      folderWorkspaces: [
        {
          id: folderWorktreeId,
          folderPath: '/tmp/notes',
          displayName: 'notes',
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          addedAt: 0
        } as never
      ]
    })

    const { rerender } = render(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId={folderWorktreeId} width={360} />
      </TooltipProvider>
    )

    expect(screen.queryByRole('button', { name: 'Review current Git changes for bugs' })).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Summarize the files and structure of this folder' })
    ).toBeTruthy()
    expect(
      screen.getByRole('button', {
        name: 'Find key issues, TODOs, or improvements in this workspace'
      })
    ).toBeTruthy()

    // Non-Git folder repo (repo.kind === 'folder') also hides the Git diff quick prompt.
    useAppStore.setState({
      activeWorktreeId: 'wt-folder-repo',
      repos: [
        {
          id: 'repo-folder',
          path: '/tmp/docs',
          displayName: 'docs',
          badgeColor: '#000',
          addedAt: 0,
          kind: 'folder',
          executionHostId: LOCAL_EXECUTION_HOST_ID
        }
      ],
      worktreesByRepo: {
        'repo-folder': [
          {
            id: 'wt-folder-repo',
            repoId: 'repo-folder',
            path: '/tmp/docs',
            head: '',
            branch: '',
            isBare: false,
            isMainWorktree: true,
            displayName: 'docs',
            comment: '',
            linkedIssue: null,
            linkedPR: null,
            linkedLinearIssue: null,
            isArchived: false,
            isUnread: false,
            isPinned: false,
            sortOrder: 0,
            lastActivityAt: 0,
            hostId: LOCAL_EXECUTION_HOST_ID
          }
        ]
      }
    })
    rerender(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-folder-repo" width={360} />
      </TooltipProvider>
    )
    expect(screen.queryByRole('button', { name: 'Review current Git changes for bugs' })).toBeNull()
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

  it('[E-03 + E-P2-4] copies @file reliably via Electron IPC or execCommand fallback and hides active-file chip for synthetic tabs', async () => {
    const writeClipboardText = vi.fn().mockResolvedValue(undefined)
    const originalApi = (window as unknown as { api?: unknown }).api
    Object.assign(window, { api: { ui: { writeClipboardText } } })
    try {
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
          },
          {
            id: 'wt-1::all-diffs::uncommitted',
            worktreeId: 'wt-1',
            filePath: '/repo',
            relativePath: 'All Changes',
            language: 'plaintext',
            isDirty: false,
            mode: 'diff',
            diffSource: 'combined-all'
          },
          {
            id: 'wt-1::git-graph',
            worktreeId: 'wt-1',
            filePath: '/repo',
            relativePath: 'Git Graph',
            language: 'plaintext',
            isDirty: false,
            mode: 'git-graph'
          }
        ],
        activeFileId: 'file-1',
        activeFileIdByWorktree: { 'wt-1': 'file-1' }
      })
      setPelagoIdeAgentSession({
        sessionId: 'sess-copy',
        tabId: 'tab-copy',
        agent: 'pelago-direct',
        title: 'Copy Test',
        hostId: LOCAL_EXECUTION_HOST_ID,
        worktreeId: 'wt-1'
      })

      const { rerender } = render(
        <TooltipProvider>
          <PelagoIdeAgentPanel worktreeId="wt-1" width={360} />
        </TooltipProvider>
      )

      fireEvent.click(document.querySelector('[data-pelago-ide-copy-file-ref]') as Element)
      await vi.waitFor(() => {
        expect(writeClipboardText).toHaveBeenCalledWith('@src/index.ts')
        expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
      })
      expect(mocks.toastError).not.toHaveBeenCalled()

      // Without window.api.ui.writeClipboardText and with rejecting navigator.clipboard, execCommand('copy') succeeds.
      Object.assign(window, { api: undefined })
      const execSpy = vi.fn(() => true)
      Object.defineProperty(document, 'execCommand', { value: execSpy, configurable: true })
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: vi.fn().mockRejectedValue(new DOMException('Not focused', 'NotAllowedError')) },
        configurable: true
      })
      fireEvent.click(document.querySelector('[data-pelago-ide-copy-file-ref]') as Element)
      await vi.waitFor(() => {
        expect(execSpy).toHaveBeenCalledWith('copy')
        expect(mocks.toastSuccess).toHaveBeenCalledTimes(2)
      })
      expect(mocks.toastError).not.toHaveBeenCalled()

      // Synthetic All Changes and Git Graph tabs must NOT render the active-file chip.
      useAppStore.setState({
        activeFileId: 'wt-1::all-diffs::uncommitted',
        activeFileIdByWorktree: { 'wt-1': 'wt-1::all-diffs::uncommitted' }
      })
      rerender(
        <TooltipProvider>
          <PelagoIdeAgentPanel worktreeId="wt-1" width={360} />
        </TooltipProvider>
      )
      expect(document.querySelector('[data-pelago-ide-active-file-chip]')).toBeNull()

      useAppStore.setState({
        activeFileId: 'wt-1::git-graph',
        activeFileIdByWorktree: { 'wt-1': 'wt-1::git-graph' }
      })
      rerender(
        <TooltipProvider>
          <PelagoIdeAgentPanel worktreeId="wt-1" width={360} />
        </TooltipProvider>
      )
      expect(document.querySelector('[data-pelago-ide-active-file-chip]')).toBeNull()
    } finally {
      Object.assign(window, { api: originalApi })
    }
  })

  it('[H-01] keeps Agent / Plan / Ask mode selector visible and interactive after Turn 1', () => {
    setPelagoIdeAgentSession({
      sessionId: 'sess-mode-1',
      tabId: 'tab-mode-1',
      agent: 'pelago-direct',
      title: 'Refactor Auth',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-1'
    })

    const { rerender } = render(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={340} />
      </TooltipProvider>
    )

    const modeBar = document.querySelector('[data-pelago-ide-active-mode-bar]')
    expect(modeBar).not.toBeNull()
    const trigger = modeBar?.querySelector('[data-pelago-ide-agent-mode-trigger]')
    expect(trigger).not.toBeNull()
    expect(trigger?.getAttribute('data-pelago-ide-agent-mode')).toBe('agent')

    updatePelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, 'wt-1', { agentMode: 'plan' })
    rerender(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={340} />
      </TooltipProvider>
    )
    expect(
      document
        .querySelector('[data-pelago-ide-active-mode-bar] [data-pelago-ide-agent-mode-trigger]')
        ?.getAttribute('data-pelago-ide-agent-mode')
    ).toBe('plan')

    updatePelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, 'wt-1', { agentMode: 'ask' })
    rerender(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={340} />
      </TooltipProvider>
    )
    const askTrigger = document.querySelector(
      '[data-pelago-ide-active-mode-bar] [data-pelago-ide-agent-mode-trigger]'
    )
    expect(askTrigger?.getAttribute('data-pelago-ide-agent-mode')).toBe('ask')
    expect(askTrigger?.textContent).toContain('Ask')
  })
})
