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
import { resetDelayedUndoDeletesForTests } from '@/lib/agent-session/chat-deletion/use-delayed-undo-chat-delete'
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
  getPelagoIdeAgentThreads,
  resetPelagoIdeAgentSessionRegistryForTest,
  setPelagoIdeAgentSession,
  updatePelagoIdeAgentThread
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
    resetDelayedUndoDeletesForTests()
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

  it('inserts @activeFile reference on Turn 1, persists drafts across reloads, and enables pelago-direct on WSL and SSH without external CLI prompts', () => {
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

    // On a WSL 2 or SSH worktree with no external CLIs enabled, pelago-direct is available via local Model Routing Center BYOK.
    useAppStore.setState({
      repos: [
        {
          id: 'repo-wsl',
          path: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\app',
          displayName: 'app',
          badgeColor: '#000',
          addedAt: 0,
          executionHostId: LOCAL_EXECUTION_HOST_ID
        },
        {
          id: 'repo-ssh',
          path: '/home/dev/remote-app',
          displayName: 'remote-app',
          badgeColor: '#000',
          addedAt: 0,
          connectionId: 'prod-box',
          executionHostId: 'ssh:prod-box'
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
        ],
        'repo-ssh': [
          {
            id: 'repo-ssh::/home/dev/remote-app',
            repoId: 'repo-ssh',
            path: '/home/dev/remote-app',
            head: 'def',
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
            hostId: 'ssh:prod-box'
          }
        ]
      }
    })
    const wslWorktreeId = 'repo-wsl::\\\\wsl.localhost\\Ubuntu\\home\\dev\\app'
    const { rerender } = render(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId={wslWorktreeId} width={360} />
      </TooltipProvider>
    )

    expect(document.querySelector('[data-pelago-ide-remote-cli-setup]')).toBeNull()
    expect(document.querySelector('[data-pelago-ide-direct-setup]')).not.toBeNull()

    // Once Model Routing Center is configured, WSL and SSH worktrees run pelago-direct with zero setup prompts.
    mocks.fabricState = {
      providers: [
        {
          id: 'ztc-fuse',
          label: 'ZTC Fuse',
          presetId: 'openai',
          protocol: 'openai-chat',
          enabled: true,
          baseUrl: 'http://127.0.0.1:18923/v1',
          authHeaderMode: 'bearer',
          keys: [{ keyId: 'k1', label: 'Primary', maskedTail: '...1234', enabled: true, order: 0, addedAt: 0 }],
          models: [{ id: 'group/gm', enabled: true }],
          failover: { cooldownMs: 60_000, maxAttempts: 3 },
          createdAt: 0,
          updatedAt: 0
        }
      ],
      routeGroups: [],
      loading: false
    }

    rerender(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId={wslWorktreeId} width={360} />
      </TooltipProvider>
    )
    expect(document.querySelector('[data-pelago-ide-remote-cli-setup]')).toBeNull()
    expect(document.querySelector('[data-pelago-ide-direct-setup]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Send to AI Agent' })).toBeTruthy()

    const sshWorktreeId = 'repo-ssh::/home/dev/remote-app'
    rerender(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId={sshWorktreeId} width={360} />
      </TooltipProvider>
    )
    expect(document.querySelector('[data-pelago-ide-remote-cli-setup]')).toBeNull()
    expect(document.querySelector('[data-pelago-ide-direct-setup]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Send to AI Agent' })).toBeTruthy()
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
      screen.getByRole('button', { name: "Summarize this folder's file and directory structure" })
    ).toBeTruthy()
    expect(
      screen.getByRole('button', {
        name: 'Check key issues, TODOs, or improvements in this workspace'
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

  it('creates new independent threads via + without wiping history and supports switching, renaming, and deleting threads', () => {
    setPelagoIdeAgentSession({
      sessionId: 'sess-thread-1',
      tabId: 'tab-thread-1',
      agent: 'pelago-direct',
      title: 'Thread One',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-1'
    })

    render(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={360} />
      </TooltipProvider>
    )

    expect(screen.getByTestId('mock-native-chat-view')).toBeTruthy()
    expect(document.querySelector('[data-pelago-ide-unified-composer]')).not.toBeNull()

    // Clicking + creates a new empty thread without wiping Thread One from history
    const newThreadBtn = document.querySelector('[data-pelago-ide-agent-new-thread]')
    expect(newThreadBtn).not.toBeNull()
    fireEvent.click(newThreadBtn as Element)
    expect(screen.queryByTestId('mock-native-chat-view')).toBeNull()
    expect(document.querySelector('[data-pelago-ide-unified-composer]')).not.toBeNull()

    // Open thread switcher dropdown and verify both threads exist, then switch back to Thread One
    fireEvent.click(document.querySelector('[data-pelago-ide-thread-switcher]') as Element)
    const threadList = document.querySelector('[data-pelago-ide-thread-list]')
    expect(threadList).not.toBeNull()
    expect(threadList?.textContent).toContain('Thread One')

    const threadOneBtn = Array.from(threadList?.querySelectorAll('button') ?? []).find((btn) =>
      btn.textContent?.includes('Thread One')
    )
    expect(threadOneBtn).toBeTruthy()
    fireEvent.click(threadOneBtn as Element)
    expect(screen.getByTestId('mock-native-chat-view')).toBeTruthy()

    // Rename Thread One and verify new title persists in switcher
    fireEvent.click(document.querySelector('[data-pelago-ide-thread-switcher]') as Element)
    const threadOneItem = Array.from(
      document.querySelectorAll('[data-pelago-ide-thread-item]')
    ).find((el) => el.textContent?.includes('Thread One'))
    const renameBtn = threadOneItem?.querySelector('[data-pelago-ide-thread-rename]')
    expect(renameBtn).not.toBeNull()
    fireEvent.click(renameBtn as Element)
    const renameInput = document.querySelector('[data-pelago-ide-thread-rename-input]') as HTMLInputElement
    expect(renameInput).not.toBeNull()
    fireEvent.change(renameInput, { target: { value: 'Renamed Thread' } })
    fireEvent.keyDown(renameInput, { key: 'Enter' })
    expect(document.querySelector('[data-pelago-ide-thread-switcher]')?.textContent).toContain(
      'Renamed Thread'
    )

    // Delete Renamed Thread and verify UI drops cleanly
    const renamedItem = Array.from(
      document.querySelectorAll('[data-pelago-ide-thread-item]')
    ).find((el) => el.textContent?.includes('Renamed Thread'))
    const deleteBtn = renamedItem?.querySelector('[data-pelago-ide-thread-delete]')
    expect(deleteBtn).not.toBeNull()
    fireEvent.click(deleteBtn as Element)
    expect(document.querySelector('[data-pelago-ide-thread-switcher]')?.textContent).not.toContain(
      'Renamed Thread'
    )
  })

  it('hides active-file auto capsule for synthetic diff/git-graph tabs and supports @ context popover + transactional review bar scoped to targetWorktreeId', () => {
    const openAllDiffs = vi.fn()
    useAppStore.setState({
      openAllDiffs,
      repos: [
        {
          id: 'repo-1',
          path: '/repo',
          displayName: 'repo',
          badgeColor: '#000',
          addedAt: 0,
          executionHostId: LOCAL_EXECUTION_HOST_ID
        }
      ],
      worktreesByRepo: {
        'repo-1': [
          {
            id: 'wt-1',
            repoId: 'repo-1',
            path: '/repo',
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
          },
          {
            id: 'wt-iso',
            repoId: 'repo-1',
            path: '/repo-iso',
            head: 'def',
            branch: 'refs/heads/ai-fix',
            isBare: false,
            isMainWorktree: false,
            displayName: 'ai-fix',
            comment: '',
            linkedIssue: null,
            linkedPR: null,
            linkedLinearIssue: null,
            isArchived: false,
            isUnread: false,
            isPinned: false,
            sortOrder: 1,
            lastActivityAt: 0,
            hostId: LOCAL_EXECUTION_HOST_ID
          }
        ]
      },
      gitStatusByWorktree: {
        'wt-1': [],
        'wt-iso': [{ path: 'src/fix.ts', status: 'modified', area: 'unstaged' }]
      },
      openFiles: [
        {
          id: 'wt-1::all-diffs::uncommitted',
          worktreeId: 'wt-1',
          filePath: '/repo',
          relativePath: 'All Changes',
          language: 'plaintext',
          isDirty: false,
          mode: 'diff',
          diffSource: 'combined-all'
        }
      ],
      activeFileId: 'wt-1::all-diffs::uncommitted',
      activeFileIdByWorktree: { 'wt-1': 'wt-1::all-diffs::uncommitted' }
    })

    setPelagoIdeAgentSession({
      sessionId: 'sess-iso',
      tabId: 'tab-iso',
      agent: 'pelago-direct',
      executionTarget: 'worktree',
      targetWorktreeId: 'wt-iso',
      targetBranch: 'ai-fix',
      title: 'Fix in worktree',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-1'
    })

    render(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={360} />
      </TooltipProvider>
    )

    // Synthetic tab does not render active-file capsule
    expect(document.querySelector('[data-pelago-ide-insert-active-file]')).toBeNull()

    // Transactional review bar scopes to targetWorktreeId ('wt-iso') even while main worktree ('wt-1') has 0 changes
    const reviewBar = document.querySelector('[data-pelago-ide-transaction-review-bar]')
    expect(reviewBar).not.toBeNull()
    expect(reviewBar?.getAttribute('data-pelago-ide-review-worktree')).toBe('wt-iso')
    expect(document.querySelector('[data-pelago-ide-worktree-apply]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-ide-worktree-discard]')).not.toBeNull()

    fireEvent.click(document.querySelector('[data-pelago-ide-review-all-diff]') as Element)
    expect(openAllDiffs).toHaveBeenCalledWith(
      'wt-iso',
      '/repo-iso',
      undefined,
      undefined,
      undefined,
      { placementWorkspaceId: 'wt-1' }
    )

    // @ Context trigger opens mention popover
    fireEvent.click(document.querySelector('[data-pelago-ide-context-trigger]') as Element)
    expect(document.querySelector('[data-pelago-ide-context-popover]')).not.toBeNull()
  })

  it('[H-01] keeps unified composer card and Agent / Plan / Ask mode selector visible and interactive per thread after Turn 1', () => {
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

    const composerCard = document.querySelector('[data-pelago-ide-unified-composer]')
    expect(composerCard).not.toBeNull()
    const trigger = composerCard?.querySelector('[data-pelago-ide-agent-mode-trigger]')
    expect(trigger).not.toBeNull()
    expect(trigger?.getAttribute('data-pelago-ide-agent-mode')).toBe('agent')

    const activeThread = getPelagoIdeAgentThreads(LOCAL_EXECUTION_HOST_ID, 'wt-1')[0]
    expect(activeThread).toBeDefined()

    updatePelagoIdeAgentThread(LOCAL_EXECUTION_HOST_ID, 'wt-1', activeThread!.threadId, {
      agentMode: 'plan'
    })
    rerender(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={340} />
      </TooltipProvider>
    )
    expect(
      document
        .querySelector('[data-pelago-ide-unified-composer] [data-pelago-ide-agent-mode-trigger]')
        ?.getAttribute('data-pelago-ide-agent-mode')
    ).toBe('plan')

    updatePelagoIdeAgentThread(LOCAL_EXECUTION_HOST_ID, 'wt-1', activeThread!.threadId, {
      agentMode: 'ask'
    })
    rerender(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={340} />
      </TooltipProvider>
    )
    const askTrigger = document.querySelector(
      '[data-pelago-ide-unified-composer] [data-pelago-ide-agent-mode-trigger]'
    )
    expect(askTrigger?.getAttribute('data-pelago-ide-agent-mode')).toBe('ask')
    expect(askTrigger?.textContent).toContain('Ask')
  })

  it('switches cross-engine sessions by starting a new thread with preserved draft while hot-switching same-engine pelago-direct models (R1-29 + R1-45)', () => {
    mocks.fabricState = {
      providers: [
        {
          id: 'deepseek',
          label: 'DeepSeek',
          presetId: 'deepseek',
          protocol: 'openai-chat',
          enabled: true,
          baseUrl: 'http://127.0.0.1:18923/v1',
          authHeaderMode: 'bearer',
          keys: [{ keyId: 'k1', label: 'Primary', maskedTail: '...1234', enabled: true, order: 0, addedAt: 0 }],
          models: [
            { id: 'deepseek-chat', enabled: true },
            { id: 'deepseek-reasoner', enabled: true }
          ],
          failover: { cooldownMs: 60_000, maxAttempts: 3 },
          createdAt: 0,
          updatedAt: 0
        }
      ],
      routeGroups: [],
      loading: false
    }
    useAppStore.setState({
      detectedAgentIds: ['claude', 'codex'],
      settings: {
        ...useAppStore.getState().settings,
        pelagoEnabledExternalAgents: ['claude']
      } as never
    })
    setPelagoIdeAgentSession({
      sessionId: 'sess-claude-1',
      tabId: 'tab-claude-1',
      agent: 'claude',
      title: 'Claude Session',
      hostId: LOCAL_EXECUTION_HOST_ID,
      worktreeId: 'wt-1'
    })

    render(
      <TooltipProvider>
        <PelagoIdeAgentPanel worktreeId="wt-1" width={360} />
      </TooltipProvider>
    )

    // R1-45: textarea uses CSS field-sizing: content instead of sync scrollHeight layout thrashing.
    const textarea = document.querySelector('[data-pelago-ide-agent-input]') as HTMLTextAreaElement
    expect(textarea.className).toContain('[field-sizing:content]')

    // Draft text typed before switching engine must survive into the new thread!
    fireEvent.change(textarea, { target: { value: 'Keep this unsent draft' } })

    // Open model routing picker and pick a Model Routing Center model (cross-engine claude -> pelago-direct).
    fireEvent.click(document.querySelector('[data-pelago-ide-model-picker]') as HTMLButtonElement)
    const modelBtn = document.querySelector('[data-pelago-ide-model-option="deepseek/deepseek-reasoner"]') as HTMLButtonElement
    expect(modelBtn).toBeTruthy()
    fireEvent.click(modelBtn)

    // A brand-new unstarted thread is created for pelago-direct, original claude thread stays untouched, draft is preserved!
    const threads = getPelagoIdeAgentThreads(LOCAL_EXECUTION_HOST_ID, 'wt-1')
    expect(threads.length).toBe(2)
    const claudeThread = threads.find((th) => th.sessionId === 'sess-claude-1')
    const directThread = threads.find((th) => th.sessionId === null)
    expect(claudeThread?.agent).toBe('claude')
    expect(directThread?.agent).toBe('pelago-direct')
    expect(directThread?.modelSelection).toEqual({
      providerId: 'deepseek',
      modelId: 'deepseek-reasoner'
    })
    const nextTextarea = document.querySelector('[data-pelago-ide-agent-input]') as HTMLTextAreaElement
    expect(nextTextarea.value).toBe('Keep this unsent draft')
  })
})
