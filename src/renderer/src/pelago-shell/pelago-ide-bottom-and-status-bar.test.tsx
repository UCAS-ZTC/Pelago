// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { setPelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { StatusBarSurface } from '@/components/status-bar/StatusBarSurface'
import { TerminalSplitWorkspaceSurfaces } from '@/components/terminal/workbench/TerminalSplitWorkspaceSurfaces'
import { TerminalTitlebarTabs } from '@/components/terminal/workbench/TerminalTitlebarTabs'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { PelagoIdeBottomAuxPanel, PelagoIdeBottomDockHeader } from './PelagoIdeBottomDock'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeBottomOpen,
  setPelagoIdeBottomTab,
  setPelagoIdeDedicatedEditorWorktree
} from './pelago-ide-layout-store'
import { PelagoIdeWorkbenchColumn } from './PelagoIdeWorkbenchColumn'
import { usePelagoSuppressDeskTabStrip } from './use-pelago-desk-tab-strip'

const capturedChatHostProps: { activeWorktreeId: string | null }[] = []

vi.mock('./PelagoIdeEditorStage', () => ({
  PelagoIdeEditorStage: () => <div data-testid="mock-ide-editor-stage" />
}))
vi.mock('../components/native-chat/pane/routing/NativeChatSurfaceHost', () => ({
  NativeChatSurfaceHost: (props: { activeWorktreeId: string | null }) => {
    capturedChatHostProps.push({ activeWorktreeId: props.activeWorktreeId })
    return null
  }
}))
vi.mock('../components/terminal/workbench/TerminalWorktreeSplitSurface', () => ({
  WorktreeSplitSurface: () => <div data-testid="mock-worktree-split-surface" />
}))

const initialStoreState = useAppStore.getState()

function seedEngineeringWorkspace() {
  const wtId = 'repo-1::/repo'
  useAppStore.setState({
    activeView: 'terminal',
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
          head: 'abc1234',
          branch: 'refs/heads/feat/ide-shell',
          isBare: false,
          isMainWorktree: false,
          displayName: 'feat/ide-shell',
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
    },
    tabsByWorktree: {
      [wtId]: [
        { id: 'term-1', ptyId: 'pty-1', worktreeId: wtId, title: 'zsh' } as never,
        { id: 'term-2', ptyId: 'pty-2', worktreeId: wtId, title: 'node' } as never
      ]
    },
    activeTabId: 'term-1',
    activeTabIdByWorktree: { [wtId]: 'term-1' },
    activeTabType: 'terminal',
    activeTabTypeByWorktree: { [wtId]: 'terminal' },
    unifiedTabsByWorktree: {
      [wtId]: [
        {
          id: 'u-term-1',
          entityId: 'term-1',
          worktreeId: wtId,
          groupId: 'grp-1',
          contentType: 'terminal',
          label: 'zsh'
        } as never,
        {
          id: 'u-ed-1',
          entityId: 'file-1',
          worktreeId: wtId,
          groupId: 'grp-1',
          contentType: 'editor',
          label: 'index.ts'
        } as never
      ]
    },
    groupsByWorktree: {
      [wtId]: [{ id: 'grp-1', worktreeId: wtId, activeTabId: 'u-term-1', tabOrder: ['u-term-1', 'u-ed-1'] }]
    },
    activeGroupIdByWorktree: { [wtId]: 'grp-1' },
    openFiles: [
      {
        id: 'file-1',
        filePath: '/repo/src/index.ts',
        relativePath: 'src/index.ts',
        worktreeId: wtId,
        language: 'typescript',
        isDirty: false,
        mode: 'edit'
      }
    ],
    activeFileId: 'file-1',
    activeFileIdByWorktree: { [wtId]: 'file-1' }
  })
  return wtId
}

function DeskStripProbe({ worktreeId }: { worktreeId: string }) {
  const suppressed = usePelagoSuppressDeskTabStrip(worktreeId, {
    type: 'split',
    direction: 'horizontal',
    ratio: 0.5,
    first: { type: 'leaf', groupId: 'grp-1' },
    second: { type: 'leaf', groupId: 'grp-2' }
  })
  return <div data-testid="desk-strip-suppressed" data-suppressed={String(suppressed)} />
}

describe('M1B-2 Single-Layer Bottom Panel, Strict Tab Isolation & Cursor Status Bar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
    setPelagoWorkspaceTier('pro')
    setPelagoIdeDedicatedEditorWorktree(null, false)
    setPelagoIdeBottomOpen(true)
    setPelagoIdeBottomTab('terminal')
  })

  afterEach(() => {
    cleanup()
    setPelagoIdeDedicatedEditorWorktree(null, false)
    useAppStore.setState(initialStoreState, true)
  })

  it('renders single-layer 30px bottom header with 4 tabs, inline terminal tabs, and Problems panel', () => {
    const wtId = seedEngineeringWorkspace()
    setPelagoIdeDedicatedEditorWorktree(wtId, true, LOCAL_EXECUTION_HOST_ID)
    useAppStore.setState({
      gitStatusByWorktree: {
        [wtId]: [
          {
            path: 'src/conflict.ts',
            status: 'modified',
            area: 'unstaged',
            conflictKind: 'both_modified',
            conflictStatus: 'unresolved'
          }
        ]
      }
    })

    const { rerender } = render(
      <TooltipProvider>
        <PelagoIdeBottomDockHeader activeTab="terminal" height={236} maximized={false} />
        <PelagoIdeBottomAuxPanel activeTab="terminal" />
      </TooltipProvider>
    )

    expect(document.querySelector('[data-pelago-ide-bottom-tab="terminal"]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-ide-bottom-tab="problems"]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-ide-bottom-tab="ports"]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-ide-bottom-tab="checks"]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-ide-bottom-terminal-tab="term-1"]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-ide-bottom-terminal-tab="term-2"]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-ide-split-terminal]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-ide-new-terminal]')).not.toBeNull()

    // Clicking term-2 activates term-2 and keeps activeTabType = 'terminal'.
    fireEvent.click(
      document.querySelector('[data-pelago-ide-bottom-terminal-tab="term-2"] button')!
    )
    expect(useAppStore.getState().activeTabId).toBe('term-2')
    expect(useAppStore.getState().activeTabType).toBe('terminal')

    // Double-clicking term-2 opens inline rename input and Enter commits customTitle.
    fireEvent.doubleClick(
      document.querySelector('[data-pelago-ide-bottom-terminal-tab="term-2"] button')!
    )
    const renameInput = document.querySelector(
      '[data-pelago-ide-terminal-rename-input="term-2"]'
    ) as HTMLInputElement | null
    expect(renameInput).not.toBeNull()
    fireEvent.change(renameInput!, { target: { value: 'build-watch' } })
    fireEvent.keyDown(renameInput!, { key: 'Enter' })
    expect(
      useAppStore.getState().tabsByWorktree[wtId]?.find((t) => t.id === 'term-2')?.customTitle
    ).toBe('build-watch')

    // Shell-picker dropdown trigger exists alongside "+" button.
    expect(document.querySelector('[data-pelago-ide-new-terminal-shell-menu]')).not.toBeNull()

    // Switching to Problems tab renders conflict item.
    fireEvent.click(document.querySelector('[data-pelago-ide-bottom-tab="problems"]')!)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('problems')
    rerender(
      <TooltipProvider>
        <PelagoIdeBottomDockHeader activeTab="problems" height={236} maximized={false} />
        <PelagoIdeBottomAuxPanel activeTab="problems" />
      </TooltipProvider>
    )
    expect(screen.getByText(/src\/conflict\.ts/)).toBeTruthy()

    // Clearing conflicts shows clean zero-problems state.
    act(() => {
      useAppStore.setState({ gitStatusByWorktree: { [wtId]: [] } })
    })
    expect(document.querySelector('[data-pelago-ide-problems-empty]')).not.toBeNull()
  })

  it('suppresses inner desk tab strip & legacy titlebar tabs and restores terminal tab after Company->Engineering switch', () => {
    const wtId = seedEngineeringWorkspace()
    setPelagoIdeDedicatedEditorWorktree(wtId, true, LOCAL_EXECUTION_HOST_ID)

    // Simulate returning from Company Mode where an editor tab became active in the group & activeTabType.
    useAppStore.setState({
      activeTabType: 'editor',
      activeTabTypeByWorktree: { [wtId]: 'editor' },
      groupsByWorktree: {
        [wtId]: [{ id: 'grp-1', worktreeId: wtId, activeTabId: 'u-ed-1', tabOrder: ['u-term-1', 'u-ed-1'] }]
      }
    })

    const targetEl = document.createElement('div')
    targetEl.id = 'titlebar-tabs'
    document.body.appendChild(targetEl)
    try {
      const ref = { current: null }
      capturedChatHostProps.length = 0
      const { getByTestId } = render(
        <TooltipProvider>
          <DeskStripProbe worktreeId={wtId} />
          <TerminalTitlebarTabs
            controller={{
              renderedActiveWorktreeId: wtId,
              effectiveActiveLayout: undefined,
              titlebarTabsTarget: targetEl,
              activeTabType: 'editor',
              worktreeFiles: [],
              worktreeBrowserTabs: [],
              worktreeClientHostedBrowserRows: []
            } as never}
          />
          <TerminalSplitWorkspaceSurfaces
            controller={{
              activationDeferredMountTabIdsByWorktreeRef: { current: new Map() },
              activeGroupIdByWorktree: { [wtId]: 'grp-1' },
              activeView: 'terminal',
              activityTerminalPortals: [],
              anyMountedWorktreeHasLayout: true,
              backgroundMountTabIdsByWorktreeRef: { current: new Map() },
              effectiveActiveLayout: { type: 'leaf', groupId: 'grp-1' },
              effectiveParkedTerminalWorktreeIds: new Set(),
              forceParkedTerminalWorktreeIds: new Set(),
              getEffectiveLayoutForWorktree: () => ({ type: 'leaf', groupId: 'grp-1' }),
              prewarmLeasesRef: { current: new Map() },
              measurableBackgroundWorktreeIdsRef: { current: new Set() },
              mountedWorktreeIdsRef: { current: new Set([wtId]) },
              renderedActiveWorktreeId: wtId,
              startupTerminalTabHold: null,
              workspaceSurfaces: [{ id: wtId, path: '/repo' }]
            } as never}
          />
          <PelagoIdeWorkbenchColumn
            pageColumnRef={ref}
            showCursorIdeLayout
            activeWorktreeId={wtId}
            ideLayout={getPelagoIdeLayoutState()}
            terminalWorkbench={<div />}
            activePage={null}
          />
        </TooltipProvider>
      )

      expect(getByTestId('desk-strip-suppressed').getAttribute('data-suppressed')).toBe('true')
      expect(targetEl.childElementCount).toBe(0)
      expect(capturedChatHostProps.every((p) => p.activeWorktreeId === null)).toBe(true)
      expect(useAppStore.getState().activeTabType).toBe('terminal')
      expect(useAppStore.getState().groupsByWorktree[wtId]?.[0]?.activeTabId).toBe('u-term-1')
    } finally {
      targetEl.remove()
    }
  })

  it('renders Cursor-style PelagoIdeStatusBar with remote badge, branch/sync, problems, live cursor, indent, encoding, language & Model Routing Center', () => {
    const wtId = seedEngineeringWorkspace()
    setPelagoIdeDedicatedEditorWorktree(wtId, true, LOCAL_EXECUTION_HOST_ID)
    useAppStore.setState({
      remoteStatusesByWorktree: {
        [wtId]: { hasUpstream: true, upstreamName: 'origin/feat/ide-shell', ahead: 2, behind: 1 }
      },
      gitStatusByWorktree: {
        [wtId]: [
          {
            path: 'src/a.ts',
            status: 'modified',
            area: 'unstaged',
            conflictKind: 'both_modified',
            conflictStatus: 'unresolved'
          }
        ]
      }
    })
    useAppStore.getState().setEditorCursorLine('file-1', 14)
    useAppStore.getState().setEditorCursorColumn('file-1', 9)
    useAppStore.getState().setEditorIndentation('file-1', { insertSpaces: true, tabSize: 4 })

    render(
      <TooltipProvider>
        <StatusBarSurface floatingTerminalOpen={false} />
      </TooltipProvider>
    )

    expect(document.querySelector('[data-pelago-status-bar="pro"]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-ide-remote-badge]')?.textContent).toContain('Local')
    expect(document.querySelector('[data-pelago-ide-git-branch]')?.textContent).toContain('feat/ide-shell')
    expect(document.querySelector('[data-pelago-ide-git-branch]')?.textContent).toContain('2')
    expect(document.querySelector('[data-pelago-ide-git-branch]')?.textContent).toContain('1')
    expect(document.querySelector('[data-pelago-ide-cursor-pos]')?.textContent).toContain('14')
    expect(document.querySelector('[data-pelago-ide-cursor-pos]')?.textContent).toContain('9')
    expect(document.querySelector('[data-pelago-ide-indent]')?.textContent).toContain('4')
    expect(document.querySelector('[data-pelago-ide-encoding]')?.textContent).toBe('UTF-8')
    expect(document.querySelector('[data-pelago-ide-language]')?.textContent).toBe('TypeScript')
    expect(document.querySelector('[data-pelago-model-fabric-pill]')).not.toBeNull()

    // Clicking problems badge opens bottom dock on Problems tab.
    fireEvent.click(document.querySelector('[data-pelago-ide-problems-badge]')!)
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)
    expect(getPelagoIdeLayoutState().bottomTab).toBe('problems')

    // Live cursor update reflects immediately in status bar.
    act(() => {
      useAppStore.getState().setEditorCursorLine('file-1', 42)
      useAppStore.getState().setEditorCursorColumn('file-1', 17)
    })
    expect(document.querySelector('[data-pelago-ide-cursor-pos]')?.textContent).toContain('42')
    expect(document.querySelector('[data-pelago-ide-cursor-pos]')?.textContent).toContain('17')
  })

  it('restores all split groups on mode switch and clears non-terminal activeTabId when a group has no terminal tab', () => {
    const wtId = seedEngineeringWorkspace()
    setPelagoIdeDedicatedEditorWorktree(wtId, true, LOCAL_EXECUTION_HOST_ID)

    useAppStore.setState({
      activeTabType: 'editor',
      activeTabTypeByWorktree: { [wtId]: 'editor' },
      unifiedTabsByWorktree: {
        [wtId]: [
          {
            id: 'u-ed-1',
            entityId: 'file-1',
            worktreeId: wtId,
            groupId: 'grp-1',
            contentType: 'editor',
            label: 'index.ts'
          } as never,
          {
            id: 'u-br-2',
            entityId: 'br-2',
            worktreeId: wtId,
            groupId: 'grp-2',
            contentType: 'browser',
            label: 'Preview'
          } as never,
          {
            id: 'u-term-2',
            entityId: 'term-2',
            worktreeId: wtId,
            groupId: 'grp-2',
            contentType: 'terminal',
            label: 'node'
          } as never
        ]
      },
      groupsByWorktree: {
        [wtId]: [
          { id: 'grp-1', worktreeId: wtId, activeTabId: 'u-ed-1', tabOrder: ['u-ed-1'] },
          { id: 'grp-2', worktreeId: wtId, activeTabId: 'u-br-2', tabOrder: ['u-br-2', 'u-term-2'] }
        ]
      },
      activeGroupIdByWorktree: { [wtId]: 'grp-1' }
    })

    const ref = { current: null }
    render(
      <TooltipProvider>
        <PelagoIdeWorkbenchColumn
          pageColumnRef={ref}
          showCursorIdeLayout
          activeWorktreeId={wtId}
          ideLayout={getPelagoIdeLayoutState()}
          terminalWorkbench={<div />}
          activePage={null}
        />
      </TooltipProvider>
    )

    expect(useAppStore.getState().activeTabType).toBe('terminal')
    const restoredGroups = useAppStore.getState().groupsByWorktree[wtId] ?? []
    expect(restoredGroups.find((g) => g.id === 'grp-1')?.activeTabId).toBeNull()
    expect(restoredGroups.find((g) => g.id === 'grp-2')?.activeTabId).toBe('u-term-2')
    expect(useAppStore.getState().activeGroupIdByWorktree[wtId]).toBe('grp-2')
    expect(useAppStore.getState().activeTabId).toBe('term-2')
  })
})
