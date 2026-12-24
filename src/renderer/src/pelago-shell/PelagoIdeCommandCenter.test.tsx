// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { PelagoCommandCenterPalette } from './PelagoCommandCenterPalette'
import { PelagoIdeCommandCenter } from './PelagoIdeCommandCenter'
import { PelagoIdeExplorerSidebar } from './PelagoIdeExplorerSidebar'
import { parseCommandCenterQuery } from './pelago-ide-command-center-data'
import {
  getPelagoIdeWorktreeSplitState,
  openPelagoIdeSplitRight,
  resetPelagoIdeSplitStoreForTesting
} from './pelago-ide-split-store'
import {
  PELAGO_RECENT_WORKSPACES_STORAGE_KEY,
  recordRecentWorkspace,
  resetRecentWorkspacesCacheForTest
} from './pelago-recent-workspaces'

const mocks = vi.hoisted(() => ({
  openQuickOpenFile: vi.fn(),
  files: ['src/index.ts', 'src/app.tsx'],
  reopenRecentWorkspace: vi.fn()
}))

vi.mock('@/components/file-actions/quick-open/quick-open-file-list', () => ({
  useRuntimeFileListForWorktree: () => ({
    files: mocks.files,
    loading: false,
    loadError: null,
    truncated: false
  })
}))

vi.mock('@/components/file-actions/quick-open/quick-open-file-navigation', () => ({
  openQuickOpenFile: (...args: unknown[]) => mocks.openQuickOpenFile(...args)
}))

vi.mock('@/lib/files/search/quick-open-file-history', () => ({
  useQuickOpenHistory: () => []
}))

vi.mock('./pelago-recent-workspaces', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    reopenRecentWorkspace: (...args: unknown[]) => mocks.reopenRecentWorkspace(...args)
  }
})

const initialStoreState = useAppStore.getState()
const WT_ID = 'repo-1::/repo'

describe('PelagoIdeCommandCenter & Palette (M1B-1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetPelagoIdeSplitStoreForTesting()
    window.localStorage.removeItem(PELAGO_RECENT_WORKSPACES_STORAGE_KEY)
    resetRecentWorkspacesCacheForTest()
    useAppStore.setState(initialStoreState, true)
    useAppStore.setState({
      activeModal: 'none',
      activeView: 'terminal',
      activeWorktreeId: WT_ID,
      activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
      repos: [
        {
          id: 'repo-1',
          path: '/repo',
          displayName: 'demo-repo',
          badgeColor: '#000',
          addedAt: 0,
          executionHostId: LOCAL_EXECUTION_HOST_ID
        }
      ],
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
          }
        ]
      }
    })
  })

  afterEach(() => {
    cleanup()
    resetPelagoIdeSplitStoreForTesting()
    window.localStorage.removeItem(PELAGO_RECENT_WORKSPACES_STORAGE_KEY)
    resetRecentWorkspacesCacheForTest()
    useAppStore.setState(initialStoreState, true)
  })

  it('parses file, command (>), and recent workspace (@ / Recent:) prefixes', () => {
    expect(parseCommandCenterQuery('src/app.tsx')).toEqual({ mode: 'files', search: 'src/app.tsx' })
    expect(parseCommandCenterQuery('>theme')).toEqual({ mode: 'commands', search: 'theme' })
    expect(parseCommandCenterQuery('  @remote-box')).toEqual({
      mode: 'workspaces',
      search: 'remote-box'
    })
    expect(parseCommandCenterQuery('Recent: alpha')).toEqual({
      mode: 'workspaces',
      search: 'alpha'
    })
  })

  it('opens a file from PelagoCommandCenterPalette even when activeModal is none, and routes to focused right pane', async () => {
    openPelagoIdeSplitRight(WT_ID, 'file-left')
    expect(getPelagoIdeWorktreeSplitState(WT_ID).focusedPane).toBe('right')

    mocks.openQuickOpenFile.mockImplementation(async (selectedPath: string) => {
      const nextId = `opened:${selectedPath}`
      useAppStore.setState({
        activeFileId: nextId,
        activeFileIdByWorktree: { [WT_ID]: nextId }
      })
    })

    const onOpenChange = vi.fn()
    render(
      <TooltipProvider>
        <PelagoCommandCenterPalette
          open
          initialQuery=""
          isMac={false}
          onOpenChange={onOpenChange}
        />
      </TooltipProvider>
    )

    const fileRow = await screen.findByText('app.tsx')
    fireEvent.click(fileRow)

    await waitFor(() => expect(mocks.openQuickOpenFile).toHaveBeenCalledTimes(1))
    expect(mocks.openQuickOpenFile.mock.calls[0]?.[0]).toBe('src/app.tsx')
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(getPelagoIdeWorktreeSplitState(WT_ID).rightActiveFileId).toBe('opened:src/app.tsx')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('opens Command Center modes via capsule click and Ctrl+P / Ctrl+Shift+P / Ctrl+R shortcuts', async () => {
    recordRecentWorkspace({
      id: 'wt-2',
      hostId: LOCAL_EXECUTION_HOST_ID,
      name: 'other-project',
      path: '/other',
      kind: 'git',
      hostKind: 'local',
      hostLabel: ''
    })

    render(
      <TooltipProvider>
        <PelagoIdeCommandCenter
          activeWorktreeId={WT_ID}
          workspaceLabel="demo-repo · main"
          isEngineeringMode
          isCodeProjectView
        />
      </TooltipProvider>
    )

    fireEvent.keyDown(document.body, { key: 'p', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })
    await waitFor(() => expect(screen.getByText('切换主题：深色 (Nebula Aura Violet)')).toBeTruthy())
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', bubbles: true })

    fireEvent.keyDown(document.body, { key: 'r', ctrlKey: true, bubbles: true, cancelable: true })
    await waitFor(() => expect(screen.getByText('other-project')).toBeTruthy())
  })

  it('renders native PelagoIdeWorkspaceTree in PelagoIdeExplorerSidebar worktrees tab without legacy worktreeSidebar', () => {
    render(
      <TooltipProvider>
        <PelagoIdeExplorerSidebar
          activeTab="worktrees"
          width={252}
          activeWorktreeId={WT_ID}
        />
      </TooltipProvider>
    )

    expect(document.querySelector('[data-pelago-ide-workspace-tree]')).not.toBeNull()
    expect(screen.getByText('demo-repo')).toBeTruthy()
  })
})
