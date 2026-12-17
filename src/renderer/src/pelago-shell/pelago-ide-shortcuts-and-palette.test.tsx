// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import {
  formatPelagoIdeBottomTerminalShortcut,
  matchesPelagoIdeBottomTerminalShortcut
} from '../../../shared/keybindings/pelago-ide-shortcuts'
import { handleTerminalWorkspaceKeyDown } from '@/components/terminal/keyboard-shortcuts/terminal-workspace-keydown'
import type { TerminalActivationController } from '@/components/terminal/tab-lifecycle/use-terminal-activation-actions'
import { useTerminalBulkCloseActions } from '@/components/terminal/tab-lifecycle/use-terminal-bulk-close-actions'
import { activateTabNumberShortcut } from '@/lib/keyboard/tab-number-shortcuts'
import {
  handleSwitchRecentTab,
  handleSwitchTab,
  handleSwitchTabAcrossAllTypes
} from '@/lib/workspace/tabs/ipc-tab-switch'
import { buildSearchableWorkspaceTabEntries } from '@/lib/workspace/search/tabs/workspace-tab-palette-entry-builder'
import { resolveActiveEditorReloadFileId } from '@/components/cmd-j/editor-reload-quick-action'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeBottomOpen,
  setPelagoIdeBottomTab,
  setPelagoIdeDedicatedEditorWorktree
} from './pelago-ide-layout-store'

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => vi.fn().mockResolvedValue(true)
}))

const initialStoreState = useAppStore.getState()
const WT_ID = 'repo-1::/repo'

function makeFile(id: string, relativePath: string, isDirty = false): OpenFile {
  return {
    id,
    filePath: `/repo/${relativePath}`,
    relativePath,
    worktreeId: WT_ID,
    language: 'typescript',
    isDirty,
    mode: 'edit'
  }
}

describe('[P1-23] Engineering Mode shortcuts, bulk-close, tab switching, Ctrl+K search, and Reload File from Disk', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
    setPelagoIdeDedicatedEditorWorktree(WT_ID, true, LOCAL_EXECUTION_HOST_ID)
    setPelagoIdeBottomOpen(false)
    setPelagoIdeBottomTab('ports')
  })

  afterEach(() => {
    cleanup()
    document.body.replaceChildren()
    setPelagoIdeDedicatedEditorWorktree(null, false)
    useAppStore.setState(initialStoreState, true)
  })

  it('toggles Engineering Mode bottom integrated terminal with Ctrl+` / Cmd+` shortcut', () => {
    const winEvent = new KeyboardEvent('keydown', {
      key: '`',
      code: 'Backquote',
      ctrlKey: true,
      bubbles: true,
      cancelable: true
    })
    expect(matchesPelagoIdeBottomTerminalShortcut(winEvent, 'win32')).toBe(true)
    expect(formatPelagoIdeBottomTerminalShortcut('win32')).toContain('Ctrl')

    const macCtrlEvent = new KeyboardEvent('keydown', {
      key: '`',
      code: 'Backquote',
      ctrlKey: true,
      bubbles: true,
      cancelable: true
    })
    expect(matchesPelagoIdeBottomTerminalShortcut(macCtrlEvent, 'darwin')).toBe(true)

    const target = document.createElement('div')
    document.body.append(target)
    Object.defineProperty(winEvent, 'target', { configurable: true, value: target })

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal controller stub for shortcut test.
    const ctrl = {
      activeWorktreeId: WT_ID,
      terminalShortcutPolicy: 'orca-first'
    } as TerminalActivationController

    // Collapsed on 'ports' -> opens on 'terminal'.
    handleTerminalWorkspaceKeyDown(winEvent, ctrl, 'win32')
    expect(winEvent.defaultPrevented).toBe(true)
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('terminal')

    // Already open on 'terminal' -> collapses cleanly.
    const secondEvent = new KeyboardEvent('keydown', {
      key: '`',
      code: 'Backquote',
      ctrlKey: true,
      bubbles: true,
      cancelable: true
    })
    Object.defineProperty(secondEvent, 'target', { configurable: true, value: target })
    handleTerminalWorkspaceKeyDown(secondEvent, ctrl, 'win32')
    expect(secondEvent.defaultPrevented).toBe(true)
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(false)
  })

  it('closes all dedicated Engineering Mode openFiles via closeAllFiles and handleCloseAllFiles without stack pollution or deactivating worktree', async () => {
    const fileA = makeFile('file-a', 'src/a.ts')
    const fileB = makeFile('file-b', 'src/b.ts')
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: WT_ID,
      activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
      openFiles: [fileA, fileB],
      activeFileId: 'file-a',
      activeFileIdByWorktree: { [WT_ID]: 'file-a' },
      unifiedTabsByWorktree: { [WT_ID]: [] },
      tabsByWorktree: { [WT_ID]: [] },
      browserTabsByWorktree: { [WT_ID]: [] }
    })

    // 1) Store closeAllFiles truly removes dedicated openFiles, records them once, and keeps activeWorktreeId.
    useAppStore.getState().closeAllFiles()
    const afterCloseAll = useAppStore.getState()
    expect(afterCloseAll.openFiles).toHaveLength(0)
    expect(afterCloseAll.activeWorktreeId).toBe(WT_ID)
    expect(afterCloseAll.recentlyClosedEditorTabsByWorktree[WT_ID]?.map((f) => f.reopenId)).toEqual(
      ['file-a', 'file-b']
    )

    // 2) Ctrl+Alt+W bulk-close action closes clean dedicated files and queues dirty ones for save prompt.
    const cleanFile = makeFile('file-clean', 'src/clean.ts', false)
    const dirtyFile = makeFile('file-dirty', 'src/dirty.ts', true)
    useAppStore.setState({
      openFiles: [cleanFile, dirtyFile],
      activeFileId: 'file-clean',
      activeFileIdByWorktree: { [WT_ID]: 'file-clean' },
      unifiedTabsByWorktree: { [WT_ID]: [] }
    })
    const closeFile = vi.fn((id: string) => useAppStore.getState().closeFile(id))
    const queueEditorCloseRequests = vi.fn()
    const { result } = renderHook(() =>
      useTerminalBulkCloseActions({
        activeWorktreeId: WT_ID,
        closeBrowserTab: vi.fn(),
        closeFile,
        closeTab: vi.fn(),
        queueEditorCloseRequests
      })
    )

    await act(async () => {
      result.current.handleCloseAllFiles()
      await Promise.resolve()
    })

    expect(closeFile).toHaveBeenCalledWith('file-clean')
    expect(queueEditorCloseRequests).toHaveBeenCalledWith(['file-dirty'])
    expect(useAppStore.getState().activeWorktreeId).toBe(WT_ID)
  })

  it('switches dedicated Engineering Mode editor tabs via number shortcuts and tab-cycle commands', () => {
    const fileA = makeFile('file-a', 'src/a.ts')
    const fileB = makeFile('file-b', 'src/b.ts')
    const fileC = makeFile('file-c', 'src/c.ts')
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: WT_ID,
      activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
      activeTabType: 'terminal',
      openFiles: [fileA, fileB, fileC],
      activeFileId: 'file-a',
      activeFileIdByWorktree: { [WT_ID]: 'file-a' },
      unifiedTabsByWorktree: { [WT_ID]: [] }
    })

    expect(activateTabNumberShortcut(1)).toBe(true)
    expect(useAppStore.getState().activeFileIdByWorktree[WT_ID]).toBe('file-b')

    expect(handleSwitchTab(1)).toBe(true)
    expect(useAppStore.getState().activeFileIdByWorktree[WT_ID]).toBe('file-c')

    expect(handleSwitchTabAcrossAllTypes(1)).toBe(true)
    expect(useAppStore.getState().activeFileIdByWorktree[WT_ID]).toBe('file-a')

    expect(handleSwitchRecentTab()).toBe(true)
    expect(useAppStore.getState().activeFileIdByWorktree[WT_ID]).toBe('file-c')
  })

  it('indexes dedicated Engineering Mode openFiles in Ctrl+K tab search and resolves Reload File from Disk', () => {
    const fileA = makeFile('file-a', 'src/alpha.ts')
    const fileB = makeFile('file-b', 'src/beta.ts')
    const worktree = {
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
    }

    const entries = buildSearchableWorkspaceTabEntries({
      worktrees: [worktree as never],
      repoMap: new Map([['repo-1', { displayName: 'Pelago' }]]),
      worktreeOrder: new Map([[WT_ID, 0]]),
      unifiedTabsByWorktree: { [WT_ID]: [] },
      tabsByWorktree: { [WT_ID]: [] },
      openFiles: [fileA, fileB],
      activeGroupIdByWorktree: { [WT_ID]: 'grp-1' },
      groupsByWorktree: { [WT_ID]: [{ id: 'grp-1', worktreeId: WT_ID, activeTabId: null, tabOrder: [] }] },
      activeWorktreeId: WT_ID,
      activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
      activeTabType: 'terminal',
      activeTabId: null,
      activeTabIdByWorktree: {},
      activeFileId: 'file-b',
      activeFileIdByWorktree: { [WT_ID]: 'file-b' },
      activeTabTypeByWorktree: { [WT_ID]: 'terminal' },
      generatedTitlesEnabled: false,
      chatNames: new Map(),
      agentStatusByPaneKey: new Map() as never,
      sleepingAgentSessionsByPaneKey: {}
    })

    expect(entries.map((entry) => entry.tab.entityId)).toEqual(['file-a', 'file-b'])
    expect(entries.find((e) => e.tab.entityId === 'file-a')?.isCurrentTab).toBe(false)
    expect(entries.find((e) => e.tab.entityId === 'file-b')?.isCurrentTab).toBe(true)

    const reloadId = resolveActiveEditorReloadFileId(
      {
        activeView: 'terminal',
        groupsByWorktree: {},
        unifiedTabsByWorktree: {},
        openFiles: [fileA, fileB],
        activeFileId: 'file-b',
        activeFileIdByWorktree: { [WT_ID]: 'file-b' }
      },
      WT_ID,
      null
    )
    expect(reloadId).toBe('file-b')
  })
})
