// @vitest-environment happy-dom
// Verifies Engineering Mode Ctrl+K bidirectional bottom-dock reveal & unmaximize on tab activation (P1-2).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeBottomMaximized,
  setPelagoIdeBottomOpen,
  setPelagoIdeBottomTab,
  setPelagoIdeDedicatedEditorWorktree
} from '@/pelago-shell/pelago-ide-layout-store'
import { activateWorkspaceTabPaletteResult } from './workspace-tab-palette-activation'

const paletteMocks = vi.hoisted(() => ({
  activateAndRevealWorkspace: vi.fn((..._args: unknown[]) => true),
  activateStructuredAgentSessionTab: vi.fn((..._args: unknown[]) => true),
  focusTerminalTabSurface: vi.fn((..._args: unknown[]) => {})
}))

vi.mock('../../activation/worktree-activation', () => ({
  activateAndRevealWorkspace: (...args: unknown[]) =>
    paletteMocks.activateAndRevealWorkspace(...args)
}))

vi.mock('../../../agent-session/structured-agent-session-tab-activation', () => ({
  activateStructuredAgentSessionTab: (...args: unknown[]) =>
    paletteMocks.activateStructuredAgentSessionTab(...args)
}))

vi.mock('@/components/terminal-pane/input/focus/focus-terminal-tab-surface', () => ({
  focusTerminalTabSurface: (...args: unknown[]) => paletteMocks.focusTerminalTabSurface(...args)
}))

const initialStoreState = useAppStore.getState()
const WT_ID = 'repo-1::/repo'
const GROUP_ID = 'grp-1'

function seedWorkspaceState() {
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: WT_ID,
    activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
    repos: [{ id: 'repo-1', path: '/repo', displayName: 'Repo', hostId: LOCAL_EXECUTION_HOST_ID } as never],
    worktreesByRepo: {
      'repo-1': [
        {
          id: WT_ID,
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
        } as never
      ]
    },
    groupsByWorktree: {
      [WT_ID]: [{ id: GROUP_ID, worktreeId: WT_ID, activeTabId: 'tab-term', tabOrder: ['tab-term', 'tab-chat', 'tab-diff'] }]
    },
    unifiedTabsByWorktree: {
      [WT_ID]: [
        {
          id: 'tab-term',
          entityId: 'term-1',
          groupId: GROUP_ID,
          worktreeId: WT_ID,
          contentType: 'terminal',
          title: 'bash',
          customTitle: null,
          order: 0
        },
        {
          id: 'tab-chat',
          entityId: 'chat-1',
          groupId: GROUP_ID,
          worktreeId: WT_ID,
          contentType: 'agent-session',
          title: 'Agent Chat',
          customTitle: null,
          order: 1
        },
        {
          id: 'tab-diff',
          entityId: 'diff-file-1',
          groupId: GROUP_ID,
          worktreeId: WT_ID,
          contentType: 'diff',
          title: 'app.ts (Diff)',
          customTitle: null,
          order: 2
        }
      ] as never
    },
    openFiles: [
      {
        id: 'file-1',
        filePath: '/repo/src/index.ts',
        relativePath: 'src/index.ts',
        worktreeId: WT_ID,
        language: 'typescript',
        isDirty: false,
        mode: 'edit'
      },
      {
        id: 'diff-file-1',
        filePath: '/repo/src/app.ts',
        relativePath: 'src/app.ts',
        worktreeId: WT_ID,
        language: 'typescript',
        isDirty: false,
        mode: 'diff'
      }
    ]
  })
}

describe('[P1-2] activateWorkspaceTabPaletteResult Engineering IDE bottom-dock transitions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
    seedWorkspaceState()
    setPelagoIdeDedicatedEditorWorktree(WT_ID, true, LOCAL_EXECUTION_HOST_ID)
    setPelagoIdeBottomMaximized(false)
    setPelagoIdeBottomTab('ports')
    setPelagoIdeBottomOpen(false)
  })

  afterEach(() => {
    setPelagoIdeBottomMaximized(false)
    setPelagoIdeDedicatedEditorWorktree(null, false)
    useAppStore.setState(initialStoreState, true)
  })

  it('reveals bottom terminal dock when activating a terminal or agent-session tab in Engineering mode', () => {
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(false)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('ports')

    const termRes = activateWorkspaceTabPaletteResult({
      worktreeId: WT_ID,
      groupId: GROUP_ID,
      tabId: 'tab-term',
      entityId: 'term-1',
      contentType: 'terminal',
      executionHostId: LOCAL_EXECUTION_HOST_ID
    })
    expect(termRes).toEqual({ status: 'activated' })
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('terminal')

    setPelagoIdeBottomTab('checks')
    setPelagoIdeBottomOpen(false)
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(false)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('checks')

    const chatRes = activateWorkspaceTabPaletteResult({
      worktreeId: WT_ID,
      groupId: GROUP_ID,
      tabId: 'tab-chat',
      entityId: 'chat-1',
      contentType: 'agent-session',
      executionHostId: LOCAL_EXECUTION_HOST_ID
    })
    expect(chatRes).toEqual({ status: 'activated' })
    expect(paletteMocks.activateStructuredAgentSessionTab).toHaveBeenCalledWith({
      worktreeId: WT_ID,
      tabId: 'tab-chat'
    })
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('terminal')
  })

  it('unmaximizes bottom dock when jumping to a dedicated editor file or diff tab in Engineering mode', () => {
    setPelagoIdeBottomMaximized(true)
    expect(getPelagoIdeLayoutState().bottomMaximized).toBe(true)

    const editorRes = activateWorkspaceTabPaletteResult({
      worktreeId: WT_ID,
      groupId: GROUP_ID,
      tabId: 'pelago-ide-file:file-1',
      entityId: 'file-1',
      contentType: 'editor',
      executionHostId: LOCAL_EXECUTION_HOST_ID
    })
    expect(editorRes).toEqual({ status: 'activated' })
    expect(getPelagoIdeLayoutState().bottomMaximized).toBe(false)
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)
    expect(useAppStore.getState().activeFileId).toBe('file-1')

    setPelagoIdeBottomMaximized(true)
    expect(getPelagoIdeLayoutState().bottomMaximized).toBe(true)

    const diffRes = activateWorkspaceTabPaletteResult({
      worktreeId: WT_ID,
      groupId: GROUP_ID,
      tabId: 'tab-diff',
      entityId: 'diff-file-1',
      contentType: 'diff',
      executionHostId: LOCAL_EXECUTION_HOST_ID
    })
    expect(diffRes).toEqual({ status: 'activated' })
    expect(getPelagoIdeLayoutState().bottomMaximized).toBe(false)
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)
    expect(useAppStore.getState().activeFileId).toBe('diff-file-1')
  })

  it('does not touch IDE bottom dock layout outside Engineering mode', () => {
    setPelagoIdeDedicatedEditorWorktree(null, false)
    setPelagoIdeBottomTab('ports')
    setPelagoIdeBottomOpen(false)
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(false)

    const res = activateWorkspaceTabPaletteResult({
      worktreeId: WT_ID,
      groupId: GROUP_ID,
      tabId: 'tab-term',
      entityId: 'term-1',
      contentType: 'terminal',
      executionHostId: LOCAL_EXECUTION_HOST_ID
    })
    expect(res).toEqual({ status: 'activated' })
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(false)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('ports')
  })
})
