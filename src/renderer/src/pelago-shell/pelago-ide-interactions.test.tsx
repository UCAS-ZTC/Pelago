// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { combinedUncommittedDiffId } from '@/store/slices/editor/git/open-combined-diff'
import { editorOpenOwner } from '@/store/slices/editor/git/editor-open-owner'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import {
  getPelagoIdeLayoutState,
  isPelagoIdeDedicatedEditorActive,
  revealPelagoIdeBottomTerminal,
  setPelagoIdeBottomOpen,
  setPelagoIdeBottomTab,
  setPelagoIdeDedicatedEditorWorktree,
  setPelagoIdeLeftOpen,
  setPelagoIdeLeftTab,
  subscribePelagoIdeNarrowSheetRequests
} from './pelago-ide-layout-store'
import {
  resolvePelagoIdeAgentPanelMount,
  syncDedicatedIdeOpenFilesToUnifiedTabs
} from './pelago-ide-editor-continuity'
import { PelagoIdeWorkbenchColumn } from './PelagoIdeWorkbenchColumn'

const htmlMocks = vi.hoisted(() => ({
  openFileInBrowserTab: vi.fn(),
  flushEditorFrames: vi.fn().mockResolvedValue(true),
  resolveFileBrowserLinkExecutionHostId: vi.fn(() => 'local' as const)
}))

vi.mock('@/lib/browser/documents/file-preview', () => ({
  openFileInBrowserTab: (...args: unknown[]) => htmlMocks.openFileInBrowserTab(...args)
}))
vi.mock('@/components/editor/save/flush/editor-pending-flush', () => ({
  flushEditorFrames: (...args: unknown[]) => htmlMocks.flushEditorFrames(...args)
}))
vi.mock('@/lib/browser/documents/file-preview-link-open', () => ({
  resolveFileBrowserLinkExecutionHostId: () => htmlMocks.resolveFileBrowserLinkExecutionHostId()
}))
vi.mock('./PelagoIdeEditorStage', () => ({
  PelagoIdeEditorStage: () => <div data-testid="mock-ide-editor-stage" />
}))
vi.mock('./PelagoIdeBottomDock', () => ({
  PelagoIdeBottomDockHeader: () => <div data-testid="mock-ide-bottom-header" />,
  PelagoIdeBottomAuxPanel: () => <div data-testid="mock-ide-bottom-aux" />
}))

import { openEditorHtmlPreview } from '@/components/editor/panel/open-editor-html-preview'
import { openWorkspacePortInBrowser } from '@/lib/workspace-ports/workspace-port-actions'

const initialStoreState = useAppStore.getState()

function seedLocalWorktree(diffComments: Record<string, unknown>[] = []) {
  useAppStore.setState({
    activeWorktreeId: 'wt-1',
    activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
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
          hostId: LOCAL_EXECUTION_HOST_ID,
          diffComments: diffComments as never
        }
      ]
    }
  })
}

describe('Engineering Mode IDE interactions (Item 1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
    setPelagoIdeDedicatedEditorWorktree(null, false)
    setPelagoIdeLeftOpen(true)
    setPelagoIdeLeftTab('explorer')
    setPelagoIdeBottomOpen(true)
    setPelagoIdeBottomTab('terminal')
  })

  afterEach(() => {
    cleanup()
    setPelagoIdeDedicatedEditorWorktree(null, false)
    useAppStore.setState(initialStoreState, true)
  })

  it('scopes isPelagoIdeDedicatedEditorActive strictly to the active worktree without short-circuiting', () => {
    expect(isPelagoIdeDedicatedEditorActive()).toBe(false)
    expect(isPelagoIdeDedicatedEditorActive('wt-1')).toBe(false)

    setPelagoIdeDedicatedEditorWorktree('wt-1', true)
    expect(isPelagoIdeDedicatedEditorActive()).toBe(true)
    expect(isPelagoIdeDedicatedEditorActive(null)).toBe(true)
    expect(isPelagoIdeDedicatedEditorActive('wt-1')).toBe(true)
    expect(isPelagoIdeDedicatedEditorActive('wt-2')).toBe(false)

    // Chrome enabled without an active worktree does not falsely claim ownership of another worktree.
    setPelagoIdeDedicatedEditorWorktree(null, true)
    expect(isPelagoIdeDedicatedEditorActive()).toBe(true)
    expect(isPelagoIdeDedicatedEditorActive('wt-1')).toBe(false)
  })

  it('syncs Engineering Mode left sidebar tab to search/files without flipping legacy rightSidebarOpen and requests narrow left sheet', () => {
    setPelagoIdeDedicatedEditorWorktree('wt-1', true)
    setPelagoIdeLeftTab('explorer')
    setPelagoIdeLeftOpen(false)
    useAppStore.setState({ activeWorktreeId: 'wt-1', rightSidebarOpen: false })

    const narrowRequests: ('left' | 'right' | null)[] = []
    const unsub = subscribePelagoIdeNarrowSheetRequests((side) => narrowRequests.push(side))
    try {
      useAppStore.getState().showRightSidebarSearch({ query: 'needle' })

      expect(getPelagoIdeLayoutState().leftOpen).toBe(true)
      expect(getPelagoIdeLayoutState().leftTab).toBe('search')
      expect(useAppStore.getState().rightSidebarOpen).toBe(false)
      expect(useAppStore.getState().rightSidebarExplorerView).toBe('search')
      expect(useAppStore.getState().fileSearchStateByWorktree['wt-1']?.query).toBe('needle')
      expect(narrowRequests).toEqual(['left'])

      // showRightSidebarFiles keeps legacy rightSidebarOpen false and requests narrow left sheet.
      setPelagoIdeLeftOpen(false)
      useAppStore.getState().showRightSidebarFiles()
      expect(getPelagoIdeLayoutState().leftOpen).toBe(true)
      expect(getPelagoIdeLayoutState().leftTab).toBe('explorer')
      expect(useAppStore.getState().rightSidebarOpen).toBe(false)
      expect(narrowRequests).toEqual(['left', 'left'])

      // Switching back to Explorer succeeds cleanly (no stuck Explorer tab).
      setPelagoIdeLeftTab('explorer')
      expect(getPelagoIdeLayoutState().leftTab).toBe('explorer')

      // For a worktree not owned by the dedicated editor, left IDE state is untouched and legacy rightSidebarOpen opens.
      setPelagoIdeDedicatedEditorWorktree('wt-2', true)
      setPelagoIdeLeftTab('source-control')
      setPelagoIdeLeftOpen(false)
      useAppStore.getState().showRightSidebarSearch({ query: 'other' })
      expect(getPelagoIdeLayoutState().leftOpen).toBe(false)
      expect(getPelagoIdeLayoutState().leftTab).toBe('source-control')
      expect(useAppStore.getState().rightSidebarOpen).toBe(true)
      expect(narrowRequests).toEqual(['left', 'left'])
    } finally {
      unsub()
    }
  })

  it('opens HTML preview from the dedicated top editor even without a unified editor tab and reveals bottom dock', async () => {
    setPelagoIdeDedicatedEditorWorktree('wt-1', true)
    setPelagoIdeBottomTab('ports')
    setPelagoIdeBottomOpen(false)
    seedLocalWorktree()

    useAppStore.setState({
      activeFileId: 'file-html',
      activeFileIdByWorktree: { 'wt-1': 'file-html' },
      openFiles: [
        {
          id: 'file-html',
          filePath: '/repo/index.html',
          relativePath: 'index.html',
          worktreeId: 'wt-1',
          language: 'html',
          isDirty: false,
          mode: 'edit'
        }
      ],
      unifiedTabsByWorktree: { 'wt-1': [] }
    })

    htmlMocks.openFileInBrowserTab.mockImplementation(
      (params: { onLinkOutcome?: (outcome: { status: string }) => void }) => {
        params.onLinkOutcome?.({ status: 'opened' })
        return { status: 'browser-tab', url: 'file:///repo/index.html', title: 'index.html' }
      }
    )

    await openEditorHtmlPreview('file-html', 'file-html')

    expect(htmlMocks.openFileInBrowserTab).toHaveBeenCalledTimes(1)
    expect(htmlMocks.openFileInBrowserTab).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: '/repo/index.html',
        worktreeId: 'wt-1',
        fileExecutionHostId: LOCAL_EXECUTION_HOST_ID
      })
    )
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('terminal')
  })

  it('allows opening and consuming Diff Review Notes Send Menu for the dedicated combined diff view', () => {
    const wtId = 'repo-1::/repo'
    setPelagoIdeDedicatedEditorWorktree(wtId, true)
    useAppStore.setState({
      activeWorktreeId: wtId,
      activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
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
            id: wtId,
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
            hostId: LOCAL_EXECUTION_HOST_ID,
            diffComments: [
              {
                id: 'note-1',
                worktreeId: wtId,
                filePath: 'src/a.ts',
                lineNumber: 3,
                body: 'Fix null check',
                createdAt: 1,
                side: 'modified'
              }
            ]
          }
        ]
      }
    })
    const owner = editorOpenOwner(useAppStore.getState(), wtId)
    const changesId = combinedUncommittedDiffId(wtId, owner)
    useAppStore.setState({
      activeFileId: changesId,
      activeFileIdByWorktree: { [wtId]: changesId },
      openFiles: [
        {
          id: changesId,
          filePath: '/repo',
          relativePath: 'Changes',
          worktreeId: wtId,
          language: 'plaintext',
          isDirty: false,
          mode: 'diff',
          diffSource: 'combined-uncommitted'
        }
      ],
      unifiedTabsByWorktree: { [wtId]: [] }
    })

    const opened = useAppStore.getState().openDiffNotesSendMenuForActiveWorktree()
    expect(opened).toBe(true)
    const request = useAppStore.getState().diffNotesSendMenuOpenRequest
    expect(request).not.toBeNull()
    expect(request?.fileId).toBe(changesId)
    expect(request?.tabId).toBe(changesId)

    const consumed = useAppStore.getState().consumeDiffNotesSendMenuOpenRequest(request!)
    expect(consumed).toBe(true)
    expect(useAppStore.getState().diffNotesSendMenuOpenRequest).toBeNull()
  })

  it('reveals bottom dock on explicit port/reveal actions without popping open on async tab hydration', async () => {
    setPelagoIdeDedicatedEditorWorktree('wt-1', true)
    setPelagoIdeBottomTab('ports')
    setPelagoIdeBottomOpen(false)

    const createBrowserTab = vi.fn()
    const result = await openWorkspacePortInBrowser({
      port: {
        id: 'tcp:3000',
        kind: 'workspace',
        port: 3000,
        bindHost: '127.0.0.1',
        connectHost: '127.0.0.1',
        protocol: 'http',
        pid: 123,
        processName: 'node',
        owner: {
          worktreeId: 'wt-1',
          repoId: 'repo-1',
          displayName: 'main',
          path: '/repo',
          confidence: 'cwd'
        }
      },
      activeWorktreeId: 'wt-1',
      runtimeTarget: { kind: 'local' },
      createBrowserTab,
      setRemoteBrowserPageHandle: vi.fn(),
      openInOrcaBrowser: true
    })
    expect(result).toEqual({ ok: true })
    expect(createBrowserTab).toHaveBeenCalledWith('wt-1', 'http://127.0.0.1:3000', {
      activate: true
    })
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('terminal')

    // Async tab snapshot hydration / tab-ID churn must NOT pop open a collapsed bottom dock.
    setPelagoIdeBottomTab('checks')
    setPelagoIdeBottomOpen(false)
    useAppStore.setState({
      unifiedTabsByWorktree: { 'wt-1': [] },
      browserTabsByWorktree: { 'wt-1': [] },
      tabsByWorktree: { 'wt-1': [] }
    })
    const ref = { current: null }
    render(
      <PelagoIdeWorkbenchColumn
        pageColumnRef={ref}
        showCursorIdeLayout
        activeWorktreeId="wt-1"
        ideLayout={getPelagoIdeLayoutState()}
        terminalWorkbench={<div />}
        activePage={null}
      />
    )
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(false)

    useAppStore.setState({
      tabsByWorktree: {
        'wt-1': [{ id: 'term-hydrated', ptyId: 'pty-1', worktreeId: 'wt-1', title: 'bash' } as never]
      }
    })
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(false)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('checks')

    // Explicit revealPelagoIdeBottomTerminal respects worktree scoping and reveals when matching.
    expect(revealPelagoIdeBottomTerminal('wt-other')).toBe(false)
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(false)
    expect(revealPelagoIdeBottomTerminal('wt-1')).toBe(true)
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('terminal')
  })

  it('[P1-21] preserves dedicated editor in Engineering Zen Mode, syncs open files into Company Code View, and keeps PelagoIdeAgentPanel mounted across mode switches', () => {
    seedLocalWorktree()
    setPelagoIdeDedicatedEditorWorktree('wt-1', true, LOCAL_EXECUTION_HOST_ID)
    useAppStore.setState({
      activeWorktreeId: 'wt-1',
      activeFileId: 'file-zen',
      activeFileIdByWorktree: { 'wt-1': 'file-zen' },
      openFiles: [
        {
          id: 'file-zen',
          filePath: '/repo/src/main.ts',
          relativePath: 'src/main.ts',
          worktreeId: 'wt-1',
          language: 'typescript',
          isDirty: false,
          mode: 'edit'
        }
      ],
      unifiedTabsByWorktree: { 'wt-1': [] },
      groupsByWorktree: {
        'wt-1': [{ id: 'grp-1', worktreeId: 'wt-1', activeTabId: null, tabOrder: [] }]
      },
      activeGroupIdByWorktree: { 'wt-1': 'grp-1' }
    })

    // 1) Engineering Zen Mode (showCursorIdeLayout=false, showDedicatedIdeEditor=true) keeps PelagoIdeEditorStage visible and hides terminalWorkbench without unmounting.
    const ref = { current: null }
    const { getByTestId } = render(
      <PelagoIdeWorkbenchColumn
        pageColumnRef={ref}
        showCursorIdeLayout={false}
        showDedicatedIdeEditor
        activeWorktreeId="wt-1"
        ideLayout={getPelagoIdeLayoutState()}
        terminalWorkbench={<div data-testid="mock-terminal-workbench" />}
        activePage={null}
      />
    )
    const editorStage = getByTestId('mock-ide-editor-stage')
    expect(editorStage.closest('.hidden')).toBeNull()
    const terminalNode = getByTestId('mock-terminal-workbench')
    expect(terminalNode.closest('.hidden')).not.toBeNull()

    // 2) Switching to Company Mode Code View disables dedicated editor and projects open files into unifiedTabsByWorktree.
    setPelagoIdeDedicatedEditorWorktree(null, false)
    syncDedicatedIdeOpenFilesToUnifiedTabs('wt-1')
    const syncedTabs = useAppStore.getState().unifiedTabsByWorktree['wt-1'] ?? []
    expect(syncedTabs.some((tab) => tab.entityId === 'file-zen')).toBe(true)

    // 3) resolvePelagoIdeAgentPanelMount keeps PelagoIdeAgentPanel CSS-mounted with hidden=true when switching to Company Mode or Zen Mode.
    const keptAlive = resolvePelagoIdeAgentPanelMount({
      narrowMode: false,
      showCursorIdeLayout: false,
      rightAgentOpen: true,
      activeWorktreeId: 'wt-1',
      activeHostId: LOCAL_EXECUTION_HOST_ID,
      keepAliveTarget: { worktreeId: 'wt-1', hostId: LOCAL_EXECUTION_HOST_ID }
    })
    expect(keptAlive).toEqual({
      key: `${LOCAL_EXECUTION_HOST_ID}:wt-1`,
      worktreeId: 'wt-1',
      hidden: true
    })

    // Unmounts cleanly when no workspace exists or in narrowMode.
    expect(
      resolvePelagoIdeAgentPanelMount({
        narrowMode: false,
        showCursorIdeLayout: false,
        rightAgentOpen: true,
        activeWorktreeId: null,
        activeHostId: LOCAL_EXECUTION_HOST_ID,
        keepAliveTarget: null
      })
    ).toBeNull()
    expect(
      resolvePelagoIdeAgentPanelMount({
        narrowMode: true,
        showCursorIdeLayout: true,
        rightAgentOpen: true,
        activeWorktreeId: 'wt-1',
        activeHostId: LOCAL_EXECUTION_HOST_ID,
        keepAliveTarget: { worktreeId: 'wt-1', hostId: LOCAL_EXECUTION_HOST_ID }
      })
    ).toBeNull()
  })
})
