// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { resolveSyncNebulaTerminalTheme } from '@/lib/terminal/appearance/sync-terminal-theme'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { parseCommandCenterQuery, buildCommandCenterCommands, filterCommandCenterCommands } from './pelago-ide-command-center-data'
import { PelagoIdeCommandCenter } from './PelagoIdeCommandCenter'
import { PelagoIdeBreadcrumbs } from './PelagoIdeBreadcrumbs'
import { PelagoIdeSplitStage } from './PelagoIdeSplitStage'
import { PelagoIdeWorkspaceTree } from './PelagoIdeWorkspaceTree'
import {
  DEFAULT_WORKTREE_SPLIT_STATE,
  getPelagoIdeWorktreeSplitState,
  openPelagoIdeSplitRight,
  toIdeBrowserTabKey
} from './pelago-ide-split-store'
import { getPelagoIdeLayoutState, setPelagoIdeBottomOpen, setPelagoIdeDedicatedEditorWorktree } from './pelago-ide-layout-store'

const treeMocks = vi.hoisted(() => ({
  activateWorktreeFromSidebar: vi.fn(),
  readFileExplorerDirectory: vi.fn(async () => ({
    entries: [
      { name: 'index.ts', isDirectory: false },
      { name: 'utils.ts', isDirectory: false },
      { name: 'nested', isDirectory: true }
    ]
  }))
}))

vi.mock('@/lib/workspace/activation/sidebar-worktree-activation', () => ({
  activateWorktreeFromSidebar: treeMocks.activateWorktreeFromSidebar
}))

vi.mock('@/components/right-sidebar/file-explorer/tree/file-explorer-directory-listing', () => ({
  readFileExplorerDirectory: treeMocks.readFileExplorerDirectory
}))

const initialStoreState = useAppStore.getState()
const WT_LOCAL = 'repo-local::/repo-local'

function seedWorkspaceState() {
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: WT_LOCAL,
    activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
    repos: [
      {
        id: 'repo-local',
        path: '/repo-local',
        displayName: 'pelago-app',
        badgeColor: '#6d28d9',
        addedAt: 0,
        executionHostId: LOCAL_EXECUTION_HOST_ID
      },
      {
        id: 'repo-ssh',
        path: '/srv/api',
        displayName: 'remote-api',
        badgeColor: '#0284c7',
        addedAt: 1,
        connectionId: 'ssh-prod',
        executionHostId: 'ssh:ssh-prod'
      }
    ],
    worktreesByRepo: {
      'repo-local': [
        {
          id: WT_LOCAL,
          repoId: 'repo-local',
          path: '/repo-local',
          head: '1111111',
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
          id: 'repo-local::/repo-local/.wt/feat',
          repoId: 'repo-local',
          path: '/repo-local/.wt/feat',
          head: '2222222',
          branch: 'refs/heads/feat/split',
          isBare: false,
          isMainWorktree: false,
          displayName: 'feat/split',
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
      ],
      'repo-ssh': [
        {
          id: 'repo-ssh::/srv/api',
          repoId: 'repo-ssh',
          path: '/srv/api',
          head: '3333333',
          branch: 'refs/heads/release',
          isBare: false,
          isMainWorktree: true,
          displayName: 'release',
          comment: '',
          linkedIssue: null,
          linkedPR: null,
          linkedLinearIssue: null,
          isArchived: false,
          isUnread: false,
          isPinned: false,
          sortOrder: 0,
          lastActivityAt: 0,
          hostId: 'ssh:ssh-prod'
        }
      ]
    },
    openFiles: [
      {
        id: 'file-a',
        filePath: '/repo-local/src/index.ts',
        relativePath: 'src/index.ts',
        worktreeId: WT_LOCAL,
        language: 'typescript',
        isDirty: false,
        mode: 'edit'
      },
      {
        id: 'file-b',
        filePath: '/repo-local/src/utils.ts',
        relativePath: 'src/utils.ts',
        worktreeId: WT_LOCAL,
        language: 'typescript',
        isDirty: false,
        mode: 'edit'
      }
    ],
    activeFileId: 'file-a',
    activeFileIdByWorktree: { [WT_LOCAL]: 'file-a' }
  })
}

describe('R4-1B Cursor IDE Shell acceptance contracts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    ;(window as unknown as { api?: unknown }).api = {
      fs: { listFiles: vi.fn(async () => ({ files: [] })), cancelListFiles: vi.fn(async () => {}) }
    }
    useAppStore.setState(initialStoreState, true)
    seedWorkspaceState()
    setPelagoIdeDedicatedEditorWorktree(WT_LOCAL, true, LOCAL_EXECUTION_HOST_ID)
    setPelagoIdeBottomOpen(false)
  })

  afterEach(() => {
    cleanup()
    setPelagoIdeDedicatedEditorWorktree(null, false)
    useAppStore.setState(initialStoreState, true)
  })

  it('Command Center parses files/>/@ modes, renders topbar capsule, and executes IDE commands', () => {
    expect(parseCommandCenterQuery('index.ts')).toEqual({ mode: 'files', search: 'index.ts' })
    expect(parseCommandCenterQuery('>split')).toEqual({ mode: 'commands', search: 'split' })
    expect(parseCommandCenterQuery('@remote')).toEqual({ mode: 'workspaces', search: 'remote' })
    expect(parseCommandCenterQuery('recent:api')).toEqual({ mode: 'workspaces', search: 'api' })

    const cmds = buildCommandCenterCommands({
      t: ((_k: string, fallback?: string) => fallback ?? '') as never,
      activeWorktreeId: WT_LOCAL,
      isMac: false
    })
    const toggleBottom = filterCommandCenterCommands(cmds, 'bottom').find((c) => c.id === 'toggle-bottom-pane')
    expect(toggleBottom).toBeDefined()
    act(() => {
      void toggleBottom!.run()
    })
    expect(getPelagoIdeLayoutState().bottomOpen).toBe(true)

    render(
      <TooltipProvider>
        <PelagoIdeCommandCenter
          activeWorktreeId={WT_LOCAL}
          workspaceLabel="pelago-app"
          isEngineeringMode
          isCodeProjectView
        />
      </TooltipProvider>
    )
    const capsule = document.querySelector('[data-pelago-ide-command-center]') as HTMLButtonElement
    expect(capsule).not.toBeNull()
    expect(capsule.textContent).toContain('index.ts · pelago-app')

    fireEvent.click(capsule)
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  })

  it('Native PelagoIdeWorkspaceTree groups Host -> Project -> Worktrees without legacy header bloat and activates on click', () => {
    render(
      <TooltipProvider>
        <PelagoIdeWorkspaceTree activeWorktreeId={WT_LOCAL} />
      </TooltipProvider>
    )

    const tree = document.querySelector('[data-pelago-ide-workspace-tree]')!
    expect(tree).not.toBeNull()
    expect(screen.getByText('pelago-app')).toBeTruthy()
    expect(screen.getByText('remote-api')).toBeTruthy()
    expect(screen.getByText('feat/split')).toBeTruthy()
    // Zero legacy worktreeSidebar bell/settings/kanban bloat buttons in tree header.
    expect(tree.querySelector('button[aria-label*="Settings"]')).toBeNull()

    fireEvent.click(screen.getByText('feat/split'))
    expect(treeMocks.activateWorktreeFromSidebar).toHaveBeenCalledWith(
      'repo-local::/repo-local/.wt/feat',
      LOCAL_EXECUTION_HOST_ID
    )
  })

  it('PelagoIdeSplitStage mounts dual left/right panes with independent active files and browser tab keys', () => {
    const fileA = useAppStore.getState().openFiles[0]!
    const fileB = useAppStore.getState().openFiles[1]!
    openPelagoIdeSplitRight(WT_LOCAL, fileB.id)
    const splitState = getPelagoIdeWorktreeSplitState(WT_LOCAL)
    expect(splitState.splitOpen).toBe(true)
    expect(toIdeBrowserTabKey('br-1')).toBe('browser:br-1')

    const leftItems = [{ kind: 'file' as const, key: fileA.id, file: fileA }]
    const rightItems = [{ kind: 'file' as const, key: fileB.id, file: fileB }]

    render(
      <TooltipProvider>
        <PelagoIdeSplitStage
          worktreeId={WT_LOCAL}
          splitState={splitState}
          splitActive
          pinnedSet={new Set()}
          rawItems={[...leftItems, ...rightItems]}
          leftItems={leftItems}
          rightItems={rightItems}
          leftActiveItem={leftItems[0]}
          rightActiveItem={rightItems[0]}
          worktreeFiles={[fileA, fileB]}
          worktreeBrowserTabs={[]}
          storeActiveFileId={fileA.id}
          enableZenWindowDrag={false}
          newFileOpen={false}
          newFileBar={null}
          onToggleNewFile={vi.fn()}
          onCloseLeftItem={vi.fn()}
          renderPaneBody={(pane, active) => (
            <div data-testid={`pane-body-${pane}`}>{active?.kind === 'file' ? active.file.relativePath : 'empty'}</div>
          )}
        />
      </TooltipProvider>
    )

    expect(document.querySelector('[data-pelago-ide-pane="left"]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-ide-pane="right"]')).not.toBeNull()
    expect(document.querySelector('[data-pelago-ide-split-resizer]')).not.toBeNull()
    expect(screen.getByTestId('pane-body-left').textContent).toBe('src/index.ts')
    expect(screen.getByTestId('pane-body-right').textContent).toBe('src/utils.ts')
    expect(DEFAULT_WORKTREE_SPLIT_STATE.splitOpen).toBe(false)
  })

  it('PelagoIdeBreadcrumbs displays workspace > dir > filename segments and loads directory listing', async () => {
    const fileA = useAppStore.getState().openFiles[0]!
    render(
      <TooltipProvider>
        <PelagoIdeBreadcrumbs worktreeId={WT_LOCAL} activeFile={fileA} pane="left" />
      </TooltipProvider>
    )

    expect(document.querySelector('[data-pelago-breadcrumb-segment="workspace"]')).not.toBeNull()
    const srcSegment = document.querySelector('[data-pelago-breadcrumb-segment="src"]') as HTMLButtonElement
    expect(srcSegment).not.toBeNull()
    fireEvent.pointerDown(srcSegment)
    fireEvent.click(srcSegment)
    await waitFor(() => {
      expect(treeMocks.readFileExplorerDirectory).toHaveBeenCalled()
    })
  })

  it('Nebula Aura Light/Violet terminal theme sync uses non-white dark Violet & unified 模型路由中心 copy', () => {
    const light = resolveSyncNebulaTerminalTheme('light')
    const dark = resolveSyncNebulaTerminalTheme('dark')
    expect(light.background?.toLowerCase()).toBe('#f2f1f8')
    expect(dark.background?.toLowerCase()).toBe('#171320')

    const zhRaw = readFileSync(resolve(process.cwd(), 'src/shared/i18n/pelago-zh.json'), 'utf8')
    const zhCatalog = JSON.parse(zhRaw) as {
      pelago: { quotaBar: { modelFabric: string }; modelFabric: { title: string }; accounts: { modelFabricTitle: string } }
    }
    expect(zhRaw).not.toContain('模型织网')
    expect(zhCatalog.pelago.quotaBar.modelFabric).toBe('模型路由中心')
    expect(zhCatalog.pelago.modelFabric.title).toContain('模型路由中心')
    expect(zhCatalog.pelago.accounts.modelFabricTitle).toContain('模型路由中心')

    const enRaw = readFileSync(resolve(process.cwd(), 'src/shared/i18n/pelago-en.json'), 'utf8')
    expect(enRaw).not.toContain('Model Fabric')
    expect(enRaw).toContain('Model Routing Center')
  })
})
