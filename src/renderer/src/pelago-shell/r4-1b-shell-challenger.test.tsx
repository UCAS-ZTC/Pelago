// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  getEffectivePelagoWorkspaceTier,
  setPelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { AppearanceThemeSlotSelect, CodeEditorThemeSelect } from '@/components/settings/appearance/themes/AppearanceThemeControl'
import { TerminalSplitWorkspaceSurfaces } from '@/components/terminal/workbench/TerminalSplitWorkspaceSurfaces'
import { TerminalTitlebarTabs } from '@/components/terminal/workbench/TerminalTitlebarTabs'
import { getBrowserOverlaySlotViewport } from '@/components/browser-pane/host-guest/viewport/browser-page-viewport'
import {
  buildBuiltInNebulaMonacoThemeData,
  resolveCodeEditorTheme
} from '@/lib/editor/appearance/code-editor-theme'
import { useMonacoTheme } from '@/lib/editor/appearance/use-monaco-theme'
import { resolveSyncNebulaTerminalTheme } from '@/lib/terminal/appearance/sync-terminal-theme'
import { cancelRuntimeFileList } from '@/runtime/files/search/runtime-file-search-client'
import { useCodeEditorThemeStore } from '@/store/appearance/code-editor-theme'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { PluginThemeRegistration } from '../../../shared/plugins/artifacts/plugin-theme-artifact'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { PelagoCommandCenterPalette } from './PelagoCommandCenterPalette'
import { PelagoIdeEditorStage } from './PelagoIdeEditorStage'
import { PelagoIdeSplitStage } from './PelagoIdeSplitStage'
import { PelagoIdeWorkbenchColumn } from './PelagoIdeWorkbenchColumn'
import { PelagoIdeWorkspaceTree } from './PelagoIdeWorkspaceTree'
import { setPelagoBuiltInPalette } from './pelago-atelier-preferences'
import {
  buildCommandCenterCommands,
  filterCommandCenterCommands,
  parseCommandCenterQuery
} from './pelago-ide-command-center-data'
import {
  getPelagoIdeLayoutState,
  setPelagoIdeBottomOpen,
  setPelagoIdeBottomTab,
  setPelagoIdeDedicatedEditorWorktree,
  setPelagoIdeLeftOpen,
  setPelagoIdeRightAgentOpen
} from './pelago-ide-layout-store'
import {
  closePelagoIdeRightOthers,
  closePelagoIdeRightSplit,
  closePelagoIdeRightTab,
  closePelagoIdeRightToRight,
  getPelagoIdeWorktreeSplitState,
  openPelagoIdeSplitRight,
  reorderPelagoIdeLeftTabs,
  reorderPelagoIdeRightTabs,
  resetPelagoIdeSplitStoreForTesting,
  setPelagoIdeFocusedPane,
  setPelagoIdeLeftActiveBrowser,
  togglePelagoIdeTabPin
} from './pelago-ide-split-store'
import { switchPelagoWorkspaceTier } from './pelago-mode-workspace-memory'
import {
  recordRecentWorkspace,
  resetRecentWorkspacesCacheForTest
} from './pelago-recent-workspaces'
import { usePelagoSuppressDeskTabStrip } from './use-pelago-desk-tab-strip'

const mocks = vi.hoisted(() => ({
  capturedChatHostProps: [] as { activeWorktreeId: string | null }[],
  activateWorktreeFromSidebar: vi.fn(async () => {}),
  activateAndRevealWorkspaceWithOutcome: vi.fn(() => ({ activated: true })),
  pluginThemes: [] as PluginThemeRegistration[],
  readFileExplorerDirectory: vi.fn(async () => ({ entries: [] }))
}))

vi.mock('monaco-editor', () => ({
  editor: {
    defineTheme: vi.fn()
  }
}))
vi.mock('../components/native-chat/pane/routing/NativeChatSurfaceHost', () => ({
  NativeChatSurfaceHost: (props: { activeWorktreeId: string | null }) => {
    mocks.capturedChatHostProps.push({ activeWorktreeId: props.activeWorktreeId })
    return null
  }
}))
vi.mock('../components/terminal/workbench/TerminalWorktreeSplitSurface', () => ({
  WorktreeSplitSurface: () => <div data-testid="mock-worktree-split-surface" />
}))
vi.mock('@/components/editor/EditorPanel', () => ({
  default: (props: { activeFileId: string; activeViewStateId?: string; isCmdSaveOwner?: boolean }) => (
    <div
      data-testid={`mock-editor-${props.activeViewStateId ?? props.activeFileId}`}
      data-file-id={props.activeFileId}
      data-view-state-id={props.activeViewStateId ?? ''}
      data-cmd-save-owner={String(Boolean(props.isCmdSaveOwner))}
    />
  )
}))
vi.mock('@/components/browser-pane/assemble-chrome/browser-workspace-pane', () => ({
  default: (props: { browserTab: { id: string; url: string } }) => (
    <div data-testid={`mock-browser-${props.browserTab.id}`}>{props.browserTab.url}</div>
  )
}))
vi.mock('@/components/browser-pane/extension-side-panel/BrowserExtensionSidePanelDock', () => ({
  BrowserExtensionSidePanelDock: () => null
}))
vi.mock('@/lib/workspace/activation/sidebar-worktree-activation', () => ({
  activateWorktreeFromSidebar: mocks.activateWorktreeFromSidebar,
  resumeEphemeralVmWorkspace: vi.fn(async () => {})
}))
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorktree: vi.fn(),
  activateAndRevealWorkspaceWithOutcome: mocks.activateAndRevealWorkspaceWithOutcome
}))
vi.mock('@/store/plugins/appearance/plugin-themes', () => ({
  usePluginThemes: () => mocks.pluginThemes,
  usePluginTerminalThemes: () => []
}))
vi.mock('@/components/right-sidebar/file-explorer/tree/file-explorer-directory-listing', () => ({
  readFileExplorerDirectory: mocks.readFileExplorerDirectory
}))

const initialStoreState = useAppStore.getState()
const WT_LOCAL = 'repo-local::/repo-local'
const WT_SECOND = 'repo-local::/repo-local/.wt/feat'
const WT_WSL = 'repo-wsl::/home/ubuntu/app'
const WT_SSH = 'repo-ssh::/srv/api'
const WSL_HOST = 'runtime:wsl-ubuntu' as const
const SSH_HOST = 'ssh:prod-api' as const

function makeWt(id: string, repoId: string, path: string, branch: string, isMainWorktree: boolean, hostId: string) {
  return {
    id, repoId, path, head: 'abc1234', branch: `refs/heads/${branch}`, isBare: false,
    isMainWorktree, displayName: branch, comment: '', linkedIssue: null, linkedPR: null,
    linkedLinearIssue: null, isArchived: false, isUnread: false, isPinned: false,
    sortOrder: 0, lastActivityAt: 100, hostId: hostId as never
  }
}

function makeFile(id: string, relativePath: string) {
  return {
    id, filePath: `/repo-local/${relativePath}`, relativePath, worktreeId: WT_LOCAL,
    language: 'typescript', isDirty: false, mode: 'edit' as const
  }
}

function seedMultiHostWorkspaces() {
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: WT_LOCAL,
    activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
    repos: [
      { id: 'repo-local', path: '/repo-local', displayName: 'pelago-app', badgeColor: '#6d28d9', addedAt: 0, executionHostId: LOCAL_EXECUTION_HOST_ID },
      { id: 'repo-wsl', path: '/home/ubuntu/app', displayName: 'wsl-service', badgeColor: '#0d9488', addedAt: 1, executionHostId: WSL_HOST },
      { id: 'repo-ssh', path: '/srv/api', displayName: 'remote-api', badgeColor: '#0284c7', addedAt: 2, connectionId: 'prod-api', executionHostId: SSH_HOST }
    ],
    worktreesByRepo: {
      'repo-local': [
        makeWt(WT_LOCAL, 'repo-local', '/repo-local', 'main', true, LOCAL_EXECUTION_HOST_ID),
        makeWt(WT_SECOND, 'repo-local', '/repo-local/.wt/feat', 'feat/split-check', false, LOCAL_EXECUTION_HOST_ID)
      ],
      'repo-wsl': [makeWt(WT_WSL, 'repo-wsl', '/home/ubuntu/app', 'dev', true, WSL_HOST)],
      'repo-ssh': [makeWt(WT_SSH, 'repo-ssh', '/srv/api', 'release', true, SSH_HOST)]
    },
    runtimeEnvironments: [{ id: 'wsl-ubuntu', name: 'Ubuntu', orcadDeployment: { kind: 'wsl', distro: 'Ubuntu' } } as never],
    sshTargetLabels: new Map([['prod-api', 'prod-api']]),
    openFiles: [makeFile('file-1', 'src/index.ts'), makeFile('file-2', 'src/utils.ts'), makeFile('file-3', 'src/extra.ts')],
    activeFileId: 'file-1',
    activeFileIdByWorktree: { [WT_LOCAL]: 'file-1' },
    browserTabsByWorktree: { [WT_LOCAL]: [{ id: 'br-1', worktreeId: WT_LOCAL, url: 'http://localhost:5173', title: 'Preview', loading: false } as never] },
    tabsByWorktree: { [WT_LOCAL]: [{ id: 'term-1', ptyId: 'pty-1', worktreeId: WT_LOCAL, title: 'pwsh' } as never] },
    activeTabId: 'term-1',
    activeTabIdByWorktree: { [WT_LOCAL]: 'term-1' },
    activeTabType: 'terminal',
    activeTabTypeByWorktree: { [WT_LOCAL]: 'terminal' },
    unifiedTabsByWorktree: {
      [WT_LOCAL]: [
        { id: 'u-term-1', entityId: 'term-1', worktreeId: WT_LOCAL, groupId: 'grp-1', contentType: 'terminal', label: 'pwsh' } as never,
        { id: 'u-ed-1', entityId: 'file-1', worktreeId: WT_LOCAL, groupId: 'grp-1', contentType: 'editor', label: 'index.ts' } as never,
        { id: 'u-br-1', entityId: 'br-1', worktreeId: WT_LOCAL, groupId: 'grp-1', contentType: 'browser', label: 'Preview' } as never,
        { id: 'u-chat-1', entityId: 'sess-1', worktreeId: WT_LOCAL, groupId: 'grp-1', contentType: 'native-chat', label: 'Agent' } as never
      ]
    },
    groupsByWorktree: { [WT_LOCAL]: [{ id: 'grp-1', worktreeId: WT_LOCAL, activeTabId: 'u-term-1', tabOrder: ['u-term-1', 'u-ed-1', 'u-br-1', 'u-chat-1'] }] },
    activeGroupIdByWorktree: { [WT_LOCAL]: 'grp-1' }
  })
}

function DeskStripProbe({ worktreeId }: { worktreeId: string }) {
  const suppressed = usePelagoSuppressDeskTabStrip(worktreeId, { type: 'leaf', groupId: 'grp-1' })
  return <div data-testid="challenger-desk-strip" data-suppressed={String(suppressed)} />
}

function collectFilesRecursive(dir: string, exts: readonly string[]): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...collectFilesRecursive(full, exts))
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full)
    }
  }
  return out
}

describe('R4-1B Gate 2 Empirical Challenger Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    resetPelagoIdeSplitStoreForTesting()
    resetRecentWorkspacesCacheForTest()
    mocks.capturedChatHostProps.length = 0
    mocks.pluginThemes = []
    useAppStore.setState(initialStoreState, true)
    useCodeEditorThemeStore.setState({ monaco: null, override: null })
    setPelagoBuiltInPalette('archipelago')
    document.documentElement.classList.remove('dark', 'light')
    setPelagoWorkspaceTier('pro')
    setPelagoIdeBottomOpen(true)
    setPelagoIdeBottomTab('terminal')
    setPelagoIdeLeftOpen(true)
    setPelagoIdeRightAgentOpen(true)
    setPelagoIdeDedicatedEditorWorktree(null, false)
    seedMultiHostWorkspaces()
  })

  afterEach(() => {
    cleanup()
    setPelagoIdeDedicatedEditorWorktree(null, false)
    useAppStore.setState(initialStoreState, true)
  })

  it('1. Mode-Switch & Tab Isolation keeps bottom dock terminal-only, activeChatWorktreeId=null, and tabStrip suppressed across Engineering -> Company -> Engineering', async () => {
    setPelagoIdeDedicatedEditorWorktree(WT_LOCAL, true, LOCAL_EXECUTION_HOST_ID)
    act(() => { switchPelagoWorkspaceTier('simple') })
    expect(getEffectivePelagoWorkspaceTier()).toBe('simple')

    act(() => {
      setPelagoIdeDedicatedEditorWorktree(null, false)
      useAppStore.setState({
        activeView: 'terminal',
        activeWorktreeId: WT_LOCAL,
        activeTabType: 'editor',
        activeTabTypeByWorktree: { [WT_LOCAL]: 'editor' },
        groupsByWorktree: {
          [WT_LOCAL]: [{ id: 'grp-1', worktreeId: WT_LOCAL, activeTabId: 'u-chat-1', tabOrder: ['u-term-1', 'u-ed-1', 'u-br-1', 'u-chat-1'] }]
        }
      })
    })

    await act(async () => {
      switchPelagoWorkspaceTier('pro')
      setPelagoIdeDedicatedEditorWorktree(WT_LOCAL, true, LOCAL_EXECUTION_HOST_ID)
      await Promise.resolve()
    })
    expect(getEffectivePelagoWorkspaceTier()).toBe('pro')

    const titlebarPortal = document.createElement('div')
    titlebarPortal.id = 'titlebar-tabs'
    document.body.appendChild(titlebarPortal)
    try {
      const pageRef = { current: null }
      const { getByTestId } = render(
        <TooltipProvider>
          <DeskStripProbe worktreeId={WT_LOCAL} />
          <TerminalTitlebarTabs
            controller={{
              renderedActiveWorktreeId: WT_LOCAL,
              effectiveActiveLayout: undefined,
              titlebarTabsTarget: titlebarPortal,
              activeTabType: useAppStore.getState().activeTabType,
              worktreeFiles: [],
              worktreeBrowserTabs: [],
              worktreeClientHostedBrowserRows: []
            } as never}
          />
          <TerminalSplitWorkspaceSurfaces
            controller={{
              activationDeferredMountTabIdsByWorktreeRef: { current: new Map() },
              activeGroupIdByWorktree: { [WT_LOCAL]: 'grp-1' },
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
              mountedWorktreeIdsRef: { current: new Set([WT_LOCAL]) },
              renderedActiveWorktreeId: WT_LOCAL,
              startupTerminalTabHold: null,
              workspaceSurfaces: [{ id: WT_LOCAL, path: '/repo-local' }]
            } as never}
          />
          <PelagoIdeWorkbenchColumn
            pageColumnRef={pageRef}
            showCursorIdeLayout
            activeWorktreeId={WT_LOCAL}
            ideLayout={getPelagoIdeLayoutState()}
            terminalWorkbench={<div data-testid="terminal-workbench" />}
            activePage={null}
          />
        </TooltipProvider>
      )

      expect(getByTestId('challenger-desk-strip').getAttribute('data-suppressed')).toBe('true')
      expect(titlebarPortal.childElementCount).toBe(0)
      expect(mocks.capturedChatHostProps.length).toBeGreaterThan(0)
      expect(mocks.capturedChatHostProps.every((p) => p.activeWorktreeId === null)).toBe(true)
      expect(useAppStore.getState().activeTabType).toBe('terminal')
      expect(useAppStore.getState().activeTabTypeByWorktree[WT_LOCAL]).toBe('terminal')
      expect(useAppStore.getState().groupsByWorktree[WT_LOCAL]?.[0]?.activeTabId).toBe('u-term-1')
    } finally {
      titlebarPortal.remove()
    }
  })

  it('2a. Split-pane store handles same-file split, reorder, pin/unpin bulk-close protection, auto-collapse & per-worktree isolation', () => {
    openPelagoIdeSplitRight(WT_LOCAL, 'file-1')
    openPelagoIdeSplitRight(WT_LOCAL, 'file-2')
    openPelagoIdeSplitRight(WT_LOCAL, 'file-3')
    expect(getPelagoIdeWorktreeSplitState(WT_LOCAL)).toMatchObject({
      splitOpen: true,
      rightPaneFileIds: ['file-1', 'file-2', 'file-3'],
      rightActiveFileId: 'file-3',
      focusedPane: 'right'
    })

    reorderPelagoIdeLeftTabs(WT_LOCAL, ['file-3', 'file-1', 'file-2'])
    reorderPelagoIdeRightTabs(WT_LOCAL, ['file-3', 'file-2', 'file-1'])
    expect(getPelagoIdeWorktreeSplitState(WT_LOCAL).tabOrder).toEqual(['file-3', 'file-1', 'file-2'])
    expect(getPelagoIdeWorktreeSplitState(WT_LOCAL).rightPaneFileIds).toEqual(['file-3', 'file-2', 'file-1'])

    togglePelagoIdeTabPin(WT_LOCAL, 'file-2')
    closePelagoIdeRightToRight(WT_LOCAL, 'file-3')
    expect(getPelagoIdeWorktreeSplitState(WT_LOCAL).rightPaneFileIds).toEqual(['file-3', 'file-2'])

    closePelagoIdeRightOthers(WT_LOCAL, 'file-3')
    expect(getPelagoIdeWorktreeSplitState(WT_LOCAL).rightPaneFileIds).toEqual(['file-3', 'file-2'])

    togglePelagoIdeTabPin(WT_LOCAL, 'file-2')
    closePelagoIdeRightOthers(WT_LOCAL, 'file-3')
    expect(getPelagoIdeWorktreeSplitState(WT_LOCAL).rightPaneFileIds).toEqual(['file-3'])

    closePelagoIdeRightTab(WT_LOCAL, 'file-3')
    expect(getPelagoIdeWorktreeSplitState(WT_LOCAL)).toMatchObject({
      splitOpen: false, rightPaneFileIds: [], rightActiveFileId: null, focusedPane: 'left'
    })

    openPelagoIdeSplitRight(WT_SECOND, 'other-file')
    setPelagoIdeFocusedPane(WT_SECOND, 'right')
    expect(getPelagoIdeWorktreeSplitState(WT_LOCAL).splitOpen).toBe(false)
    expect(getPelagoIdeWorktreeSplitState(WT_SECOND).splitOpen).toBe(true)
    closePelagoIdeRightSplit(WT_SECOND)
    expect(getPelagoIdeWorktreeSplitState(WT_SECOND).splitOpen).toBe(false)
  })

  it('2b. Split-pane renders same file in both panes with independent viewStateIds and reconciles both panes on global closeFile', async () => {
    setPelagoIdeDedicatedEditorWorktree(WT_LOCAL, true, LOCAL_EXECUTION_HOST_ID)
    openPelagoIdeSplitRight(WT_LOCAL, 'file-1')

    const { rerender } = render(
      <TooltipProvider><PelagoIdeEditorStage worktreeId={WT_LOCAL} /></TooltipProvider>
    )
    const leftEditor = await screen.findByTestId('mock-editor-file-1:left')
    const rightPane = document.querySelector('[data-pelago-ide-pane="right"]')
    expect(rightPane).not.toBeNull()
    const rightEditor = await screen.findByTestId('mock-editor-file-1:right')
    expect(leftEditor.getAttribute('data-file-id')).toBe('file-1')
    expect(rightEditor.getAttribute('data-file-id')).toBe('file-1')
    expect(rightEditor.getAttribute('data-cmd-save-owner')).toBe('true')

    act(() => { useAppStore.getState().closeFile('file-1') })
    rerender(<TooltipProvider><PelagoIdeEditorStage worktreeId={WT_LOCAL} /></TooltipProvider>)
    expect(getPelagoIdeWorktreeSplitState(WT_LOCAL)).toMatchObject({
      splitOpen: false, rightPaneFileIds: [], rightActiveFileId: null
    })
  })

  it('2c. Focused-pane routing sends store setActiveFile to right pane without clobbering left pane', () => {
    const file1 = useAppStore.getState().openFiles[0]
    const file2 = useAppStore.getState().openFiles[1]
    if (!file1 || !file2) { throw new Error('Expected seeded files') }
    openPelagoIdeSplitRight(WT_LOCAL, file1.id)
    setPelagoIdeFocusedPane(WT_LOCAL, 'right')

    const stageProps = {
      worktreeId: WT_LOCAL,
      shouldMountBrowserOverlayLayer: false,
      pinnedSet: new Set<string>(),
      rawItems: [{ kind: 'file' as const, key: file1.id, file: file1 }, { kind: 'file' as const, key: file2.id, file: file2 }],
      leftItems: [{ kind: 'file' as const, key: file1.id, file: file1 }, { kind: 'file' as const, key: file2.id, file: file2 }],
      worktreeFiles: [file1, file2],
      worktreeBrowserTabs: [],
      enableZenWindowDrag: false,
      newFileOpen: false,
      newFileBar: null,
      onToggleNewFile: vi.fn(),
      onCloseLeftItem: vi.fn(),
      renderPaneBody: () => null
    }

    const { rerender } = render(
      <TooltipProvider>
        <PelagoIdeSplitStage
          {...stageProps}
          splitState={getPelagoIdeWorktreeSplitState(WT_LOCAL)}
          splitActive
          rightItems={[{ kind: 'file', key: file1.id, file: file1 }]}
          leftActiveItem={{ kind: 'file', key: file1.id, file: file1 }}
          rightActiveItem={{ kind: 'file', key: file1.id, file: file1 }}
          storeActiveFileId={file1.id}
        />
      </TooltipProvider>
    )

    act(() => { useAppStore.getState().setActiveFile(file2.id, WT_LOCAL) })
    rerender(
      <TooltipProvider>
        <PelagoIdeSplitStage
          {...stageProps}
          splitState={getPelagoIdeWorktreeSplitState(WT_LOCAL)}
          splitActive
          rightItems={[{ kind: 'file', key: file1.id, file: file1 }, { kind: 'file', key: file2.id, file: file2 }]}
          leftActiveItem={{ kind: 'file', key: file1.id, file: file1 }}
          rightActiveItem={{ kind: 'file', key: file2.id, file: file2 }}
          storeActiveFileId={file2.id}
        />
      </TooltipProvider>
    )

    expect(getPelagoIdeWorktreeSplitState(WT_LOCAL).rightActiveFileId).toBe(file2.id)
    expect(useAppStore.getState().activeFileIdByWorktree[WT_LOCAL]).toBe(file1.id)
  })

  it('2d. Central Stage Browser Preview registers BrowserOverlaySlot viewport and renders BrowserPane body', async () => {
    setPelagoIdeDedicatedEditorWorktree(WT_LOCAL, true, LOCAL_EXECUTION_HOST_ID)
    setPelagoIdeLeftActiveBrowser(WT_LOCAL, 'browser:br-1')

    const { unmount } = render(
      <TooltipProvider><PelagoIdeEditorStage worktreeId={WT_LOCAL} /></TooltipProvider>
    )
    const browserPane = await screen.findByTestId('mock-browser-br-1')
    expect(browserPane.textContent).toContain('http://localhost:5173')
    expect(
      document.querySelector('[data-pelago-ide-pane="left"] [data-pelago-ide-browser-anchor="br-1"]')
    ).not.toBeNull()
    const slotViewport = getBrowserOverlaySlotViewport('br-1')
    expect(slotViewport).not.toBeNull()
    expect(slotViewport?.closest('[data-browser-overlay-tab-id="br-1"]')).not.toBeNull()

    unmount()
    expect(getBrowserOverlaySlotViewport('br-1')).toBeNull()
  })

  it('3a. Command Center parses >/@/recent prefixes, switches Local/WSL/SSH workspaces, and guards missing window.api.fs', () => {
    expect(parseCommandCenterQuery('  > toggle')).toEqual({ mode: 'commands', search: 'toggle' })
    expect(parseCommandCenterQuery('  @  ubuntu')).toEqual({ mode: 'workspaces', search: 'ubuntu' })
    expect(parseCommandCenterQuery('RECENT: prod-api')).toEqual({ mode: 'workspaces', search: 'prod-api' })
    expect(parseCommandCenterQuery('src/index.ts:12')).toEqual({ mode: 'files', search: 'src/index.ts:12' })

    recordRecentWorkspace({ id: WT_WSL, hostId: WSL_HOST, name: 'wsl-service', path: '/home/ubuntu/app', branch: 'dev', kind: 'git', hostKind: 'wsl', hostLabel: 'Ubuntu' })
    recordRecentWorkspace({ id: WT_SSH, hostId: SSH_HOST, name: 'remote-api', path: '/srv/api', branch: 'release', kind: 'git', hostKind: 'ssh', hostLabel: 'prod-api' })

    render(
      <TooltipProvider>
        <PelagoCommandCenterPalette open initialQuery="@" isMac={false} onOpenChange={vi.fn()} />
      </TooltipProvider>
    )

    const localMainItem = [...document.querySelectorAll('[cmdk-item=""]')].find(
      (el) => el.getAttribute('data-value') === `${LOCAL_EXECUTION_HOST_ID}\0${WT_LOCAL}`
    )
    expect(localMainItem?.textContent).toContain('pelago-app')
    expect(screen.getByText('wsl-service')).toBeTruthy()
    expect(screen.getByText('remote-api')).toBeTruthy()
    expect(screen.getByText('WSL · Ubuntu')).toBeTruthy()
    expect(screen.getByText('SSH · prod-api')).toBeTruthy()

    fireEvent.click(screen.getByText('wsl-service'))
    expect(mocks.activateAndRevealWorkspaceWithOutcome).toHaveBeenCalledWith(WT_WSL, {
      navigationIntent: 'user-open',
      executionHostId: WSL_HOST
    })

    const cmds = buildCommandCenterCommands({
      t: ((_k: string, fb?: string) => fb ?? '') as never,
      activeWorktreeId: WT_LOCAL,
      isMac: false
    })
    const toggleRight = filterCommandCenterCommands(cmds, 'right').find((c) => c.id === 'toggle-right-agent')
    expect(toggleRight).toBeDefined()
    act(() => { void toggleRight?.run() })
    expect(getPelagoIdeLayoutState().rightAgentOpen).toBe(false)

    // Probe: cancelRuntimeFileList when window.api.fs is absent must not throw TypeError.
    expect(() =>
      cancelRuntimeFileList({ target: { kind: 'local' }, worktreeId: WT_LOCAL, worktreePath: '/repo-local' }, 'req-1')
    ).not.toThrow()
  })

  it('3c. Command Center file open succeeds when activeModal === "none" without "Quick Open selection was cancelled."', async () => {
    const win = window as unknown as { api?: unknown }
    const prevApi = win.api
    const onOpenChange = vi.fn()
    win.api = {
      platform: { get: () => ({ platform: 'linux', arch: 'x64' }) },
      fs: {
        listFiles: vi.fn(async () => ['src/new-file.ts', 'src/index.ts']),
        cancelListFiles: vi.fn(async () => {}),
        stat: vi.fn(async () => ({ isDirectory: false, isFile: true, size: 12, mtimeMs: 1 }))
      }
    }
    try {
      expect(useAppStore.getState().activeModal).toBe('none')
      const { unmount } = render(
        <TooltipProvider>
          <PelagoCommandCenterPalette open initialQuery="" isMac={false} onOpenChange={onOpenChange} />
        </TooltipProvider>
      )

      const fileOption = await screen.findByText('new-file.ts')
      fireEvent.click(fileOption)

      await vi.waitFor(() => {
        expect(onOpenChange).toHaveBeenCalledWith(false)
      })
      expect(screen.queryByRole('alert')).toBeNull()
      expect(useAppStore.getState().openFiles.some((f) => f.relativePath === 'src/new-file.ts')).toBe(true)
      unmount()
    } finally {
      win.api = prevApi
    }
  })

  it('3b. PelagoIdeWorkspaceTree groups Local / WSL / SSH hosts in order and exposes local-only merge branch action', () => {
    render(<TooltipProvider><PelagoIdeWorkspaceTree activeWorktreeId={WT_LOCAL} /></TooltipProvider>)

    const hostSections = [...document.querySelectorAll<HTMLElement>('[data-pelago-tree-host]')].map((el) =>
      el.getAttribute('data-pelago-tree-host')
    )
    expect(hostSections).toEqual([LOCAL_EXECUTION_HOST_ID, WSL_HOST, SSH_HOST])

    const isolatedRow = document.querySelector<HTMLButtonElement>(`[data-pelago-tree-workspace="${WT_SECOND}"]`)
    if (!isolatedRow) { throw new Error('Expected isolated local worktree row') }
    fireEvent.click(isolatedRow)
    expect(mocks.activateWorktreeFromSidebar).toHaveBeenCalledWith(WT_SECOND, LOCAL_EXECUTION_HOST_ID)

    fireEvent.contextMenu(isolatedRow)
    expect(screen.getByText('New Isolated Worktree')).toBeTruthy()
    expect(screen.getByText('Switch Branch')).toBeTruthy()
    expect(screen.getByText('Merge Back to Main')).toBeTruthy()
    expect(screen.getByText('Clean Up Worktree')).toBeTruthy()

    const sshRow = document.querySelector<HTMLButtonElement>(`[data-pelago-tree-workspace="${WT_SSH}"]`)
    if (!sshRow) { throw new Error('Expected SSH worktree row') }
    fireEvent.contextMenu(sshRow)
    expect(screen.queryByText('Merge Back to Main')).toBeNull()
  })

  it('4. Nebula Aura Light & Violet never resolve Monaco "vs" or #ffffff and deduplicate redundant plugin entries', () => {
    const { result: lightHook } = renderHook(() => useMonacoTheme(false))
    const { result: darkHook } = renderHook(() => useMonacoTheme(true))
    expect(lightHook.current).toBe('pelago-nebula-aura-light')
    expect(darkHook.current).toBe('pelago-nebula-aura-violet')
    expect(lightHook.current).not.toBe('vs')
    expect(darkHook.current).not.toBe('vs')

    act(() => {
      useCodeEditorThemeStore.setState({
        monaco: {
          name: 'plugin:pending-theme',
          data: {
            base: 'vs-dark',
            inherit: true,
            rules: [],
            colors: {}
          }
        }
      })
    })
    const { result: pendingDark } = renderHook(() => useMonacoTheme(true))
    expect(pendingDark.current).toBe('pelago-nebula-aura-violet')
    expect(pendingDark.current).not.toBe('vs')

    for (const base of ['light', 'dark'] as const) {
      const data = buildBuiltInNebulaMonacoThemeData(base)
      expect(data.colors['editor.background']?.toLowerCase()).not.toBe('#ffffff')
      expect(data.colors['editorGutter.background']?.toLowerCase()).not.toBe('#ffffff')
      expect(data.colors['editorWidget.background']?.toLowerCase()).not.toBe('#ffffff')
      const resolved = resolveCodeEditorTheme({
        dark: base === 'dark',
        appTheme: null,
        selected: base,
        appPainted: {},
        readDocument: () => '',
        probe: () => null
      })
      expect(resolved.override?.colors.background.toLowerCase()).not.toBe('#ffffff')
    }

    expect(resolveSyncNebulaTerminalTheme('light').background?.toLowerCase()).toBe('#f2f1f8')
    expect(resolveSyncNebulaTerminalTheme('dark').background?.toLowerCase()).toBe('#171320')

    mocks.pluginThemes = [
      {
        id: 'plugin:stablyai.orca-nebula-aura-theme:nebula-aura-light',
        revision: '1',
        pluginKey: 'stablyai.orca-nebula-aura-theme',
        pluginName: 'Nebula Aura Theme',
        label: 'Nebula Aura Light',
        base: 'light',
        tokens: { '--background': '#f2f1f8', '--foreground': '#2e2d3a' },
        tokenColors: []
      },
      {
        id: 'plugin:stablyai.orca-nebula-aura-theme:nebula-aura-violet',
        revision: '1',
        pluginKey: 'stablyai.orca-nebula-aura-theme',
        pluginName: 'Nebula Aura Theme',
        label: 'Nebula Aura Violet',
        base: 'dark',
        tokens: { '--background': '#171320', '--foreground': '#e8e4f0' },
        tokenColors: []
      },
      {
        id: 'plugin:stablyai.orca-nebula-aura-theme:nebula-aura-midnight',
        revision: '1',
        pluginKey: 'stablyai.orca-nebula-aura-theme',
        pluginName: 'Nebula Aura Theme',
        label: 'Nebula Aura Midnight',
        base: 'dark',
        tokens: { '--background': '#0f0c18', '--foreground': '#e8e4f0' },
        tokenColors: []
      }
    ]
    const mockSettings = {
      theme: 'dark', pluginAppThemeLight: null, pluginAppThemeDark: null,
      editorThemeLight: null, editorThemeDark: null
    } as unknown as GlobalSettings

    render(
      <TooltipProvider>
        <AppearanceThemeSlotSelect base="dark" label="Dark theme" settings={mockSettings} updateSettings={vi.fn()} />
        <CodeEditorThemeSelect base="dark" label="Dark editor theme" settings={mockSettings} updateSettings={vi.fn()} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('combobox', { name: 'Dark theme' }))
    expect(screen.queryByText('Nebula Aura Violet')).toBeNull()
    expect(screen.getByText('Nebula Aura Midnight')).toBeTruthy()
  })

  it('5. Terminology Unification Scan verifies zero legacy Model Fabric / Model Gateway / mismatched routing copy across i18n, settings, stats & pelago-direct', () => {
    const root = process.cwd()
    const i18nPaths = [
      'src/shared/i18n/pelago-en.json',
      'src/shared/i18n/pelago-zh.json',
      'src/shared/i18n/pelago-zh-Hant.json',
      'src/renderer/src/i18n/locales/en.json',
      'src/renderer/src/i18n/locales/zh.json',
      'src/renderer/src/i18n/locales/zh-Hant.json'
    ]
    const bannedPattern =
      /模型织网|模型織網|模型网桥|模型網橋|模型网关|模型網關|模型路由网关|模型路由網關|AI 网关|AI 網關|模型总控|模型總控|Model Fabric|Model Gateway/
    const mismatchedRoutingPattern = /Shared Brain\s*(?:→|->)\s*Model Routing(?! Center)/
    const violations: string[] = []

    for (const rel of i18nPaths) {
      const content = readFileSync(resolve(root, rel), 'utf8')
      if (bannedPattern.test(content)) { violations.push(`${rel}: banned legacy routing term`) }
      if (mismatchedRoutingPattern.test(content)) { violations.push(`${rel}: mismatched Shared Brain -> Model Routing`) }
    }

    const pelagoEnContent = readFileSync(resolve(root, 'src/shared/i18n/pelago-en.json'), 'utf8')
    const quickModelsMatch = /"quickModelsTitle":\s*"([^"]+)"/.exec(pelagoEnContent)
    if (quickModelsMatch?.[1] !== 'Model Routing Center') {
      violations.push(`pelago-en.json quickModelsTitle="${quickModelsMatch?.[1] ?? 'missing'}"`)
    }
    const pelagoEn = JSON.parse(pelagoEnContent) as {
      pelago?: { shared?: { tabModelsShort?: string } }
    }
    if (pelagoEn.pelago?.shared?.tabModelsShort !== 'Model Routing Center') {
      violations.push(`pelago-en.json pelago.shared.tabModelsShort="${pelagoEn.pelago?.shared?.tabModelsShort}"`)
    }

    for (const dir of ['src/renderer/src/components/settings', 'src/renderer/src/components/stats', 'src/main/pelago-direct']) {
      const files = collectFilesRecursive(resolve(root, dir), ['.ts', '.tsx']).filter((f) => !f.includes('.test.'))
      for (const file of files) {
        const lines = readFileSync(file, 'utf8').split('\n')
        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i] ?? ''
          const trimmed = line.trim()
          if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) { continue }
          if (bannedPattern.test(line) || mismatchedRoutingPattern.test(line)) {
            violations.push(`${file}:${i + 1}: ${trimmed}`)
          }
        }
      }
    }

    expect(violations).toEqual([])
  })
})
