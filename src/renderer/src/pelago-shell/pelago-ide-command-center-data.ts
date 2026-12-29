// Command registry and query-prefix parser for the Engineering IDE Topbar Command Center.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { applyDocumentTheme } from '@/app-shell/appearance/document-theme'
import { resolvePaintedTheme } from '@/app-shell/appearance/terminal-app-theme'
import { openQuickOpenFile } from '@/components/file-actions/quick-open/quick-open-file-navigation'
import type { Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { QuickOpenQueryTarget } from '../../../shared/quick-open/quick-open-query-target'
import {
  revealPelagoIdeBottomTerminal,
  setPelagoIdeLeftTab,
  togglePelagoIdeBottomOpen,
  togglePelagoIdeLeftOpen,
  togglePelagoIdeRightAgentOpen
} from './pelago-ide-layout-store'
import { switchPelagoWorkspaceTier } from './pelago-mode-workspace-memory'
import { getPelagoIdeFocusedFileId } from './pelago-ide-focused-file'
import {
  activatePelagoIdeRightTab,
  getPelagoIdeWorktreeSplitState,
  openPelagoIdeSplitRight
} from './pelago-ide-split-store'
import { openLocalFolderWithOneStepPicker } from './PelagoIdeWelcomeHub'
import type { RecentWorkspaceHostKind } from './pelago-recent-workspaces'

export type CommandCenterMode = 'files' | 'commands' | 'workspaces'

export const PELAGO_IDE_SPLIT_RIGHT_EVENT = 'pelago:ide-split-editor-right'

export type CommandCenterCommandItem = {
  id: string
  label: string
  category: string
  shortcut?: string
  aliases: readonly string[]
  run: () => void | Promise<void>
}

export function parseCommandCenterQuery(rawQuery: string): {
  mode: CommandCenterMode
  search: string
} {
  const trimmedStart = rawQuery.trimStart()
  if (trimmedStart.startsWith('>')) {
    return { mode: 'commands', search: trimmedStart.slice(1).trimStart() }
  }
  if (trimmedStart.startsWith('@')) {
    return { mode: 'workspaces', search: trimmedStart.slice(1).trimStart() }
  }
  if (/^recent:/i.test(trimmedStart)) {
    return { mode: 'workspaces', search: trimmedStart.replace(/^recent:\s*/i, '').trimStart() }
  }
  return { mode: 'files', search: rawQuery }
}

function runInIdeView(fn: (state: ReturnType<typeof useAppStore.getState>) => void): void {
  const state = useAppStore.getState()
  if (state.activeView === 'settings') {
    state.closeSettingsPage()
  }
  fn(useAppStore.getState())
}

function switchAppTheme(nextTheme: 'light' | 'dark' | 'system'): void {
  const state = useAppStore.getState()
  void state.updateSettings({ theme: nextTheme })
  applyDocumentTheme(resolvePaintedTheme(state.settings, nextTheme))
}

export function buildCommandCenterCommands(args: {
  t: Translate
  activeWorktreeId: string | null
  isMac: boolean
}): CommandCenterCommandItem[] {
  const { t, activeWorktreeId, isMac } = args
  const mod = isMac ? '⌘' : 'Ctrl+'
  const layoutCat = t('pelago.commandCenter.catLayout', 'Layout & Panes')
  const editorCat = t('pelago.commandCenter.catEditor', 'Editor & Terminal')
  const workspaceCat = t('pelago.commandCenter.catWorkspace', 'Workspaces & Modes')
  const appearanceCat = t('pelago.commandCenter.catAppearance', 'Appearance & Settings')

  return [
    { id: 'toggle-left-pane', label: t('pelago.commandCenter.cmdToggleLeft', 'Toggle Left Sidebar'), category: layoutCat, shortcut: `${mod}B`, aliases: ['left', 'sidebar', 'explorer', 'toggle', '左侧栏', '边栏'], run: () => togglePelagoIdeLeftOpen() },
    { id: 'toggle-bottom-pane', label: t('pelago.commandCenter.cmdToggleBottom', 'Toggle Bottom Terminal Panel'), category: layoutCat, shortcut: isMac ? '⌃`' : 'Ctrl+`', aliases: ['bottom', 'terminal', 'panel', 'toggle', '底部', '终端'], run: () => togglePelagoIdeBottomOpen() },
    { id: 'toggle-right-agent', label: t('pelago.commandCenter.cmdToggleRight', 'Toggle Right AI Coding Assistant'), category: layoutCat, shortcut: `${mod}L`, aliases: ['right', 'agent', 'ai', 'assistant', 'toggle', '助手', '右侧'], run: () => togglePelagoIdeRightAgentOpen() },
    {
      id: 'show-explorer', label: t('pelago.commandCenter.cmdShowExplorer', 'Show Explorer'), category: layoutCat, shortcut: `${mod}⇧E`,
      aliases: ['explorer', 'files', 'tree', '文件', '资源管理器'],
      run: () => { useAppStore.getState().setRightSidebarExplorerView('files'); setPelagoIdeLeftTab('explorer') }
    },
    {
      id: 'show-search', label: t('pelago.commandCenter.cmdShowSearch', 'Search in Workspace'), category: layoutCat, shortcut: `${mod}⇧F`,
      aliases: ['search', 'grep', 'find', '搜索', '全局'],
      run: () => { useAppStore.getState().setRightSidebarExplorerView('search'); setPelagoIdeLeftTab('search') }
    },
    { id: 'show-source-control', label: t('pelago.commandCenter.cmdShowSourceControl', 'Show Source Control'), category: layoutCat, shortcut: `${mod}⇧G`, aliases: ['git', 'source control', 'diff', '源码', '源代码管理'], run: () => setPelagoIdeLeftTab('source-control') },
    { id: 'show-worktrees', label: t('pelago.commandCenter.cmdShowWorktrees', 'Show Workspaces & Branches'), category: layoutCat, aliases: ['worktree', 'branch', 'project', '工作区', '分支'], run: () => setPelagoIdeLeftTab('worktrees') },
    {
      id: 'split-editor-right', label: t('pelago.commandCenter.cmdSplitEditorRight', 'Split Editor Right'), category: editorCat, aliases: ['split', 'editor', 'right', '分屏', '编辑器'],
      run: () => {
        const s = useAppStore.getState()
        const wtId = activeWorktreeId ?? s.activeWorktreeId
        const fallbackId = wtId ? (s.activeFileIdByWorktree[wtId] ?? s.activeFileId) : null
        const focusedId = getPelagoIdeFocusedFileId(wtId, fallbackId)
        if (wtId && focusedId) {
          const focusedFile = s.openFiles.find((file) => file.id === focusedId)
          if (focusedFile?.isPreview) {
            s.makePreviewFilePermanent(focusedFile.id)
          }
          openPelagoIdeSplitRight(wtId, focusedId, fallbackId)
        }
        window.dispatchEvent(new CustomEvent(PELAGO_IDE_SPLIT_RIGHT_EVENT))
      }
    },
    {
      id: 'new-terminal', label: t('pelago.commandCenter.cmdNewTerminal', 'New Terminal'), category: editorCat,
      aliases: ['terminal', 'shell', 'new', '终端', '新建'],
      run: () => {
        const s = useAppStore.getState()
        const wtId = activeWorktreeId ?? s.activeWorktreeId
        if (!wtId) { return }
        revealPelagoIdeBottomTerminal(wtId)
        const gid = s.activeGroupIdByWorktree[wtId] ?? s.groupsByWorktree[wtId]?.[0]?.id ?? wtId
        void s.openNewTerminalTabInActiveWorkspace(gid)
      }
    },
    { id: 'open-welcome-hub', label: t('pelago.commandCenter.cmdOpenWelcomeHub', 'Open Welcome Hub'), category: workspaceCat, aliases: ['welcome', 'hub', 'home', '欢迎', '中枢'], run: () => runInIdeView((s) => { s.setActiveWorktree(null) }) },
    { id: 'open-local-folder', label: t('pelago.welcomeHub.openLocalFolder', 'Open Local Folder'), category: workspaceCat, aliases: ['open', 'folder', 'local', '打开', '文件夹', '本地'], run: () => openLocalFolderWithOneStepPicker() },
    { id: 'connect-remote', label: t('pelago.welcomeHub.connectRemote', 'Connect SSH / WSL'), category: workspaceCat, aliases: ['ssh', 'wsl', 'remote', 'server', '远程', '连接'], run: () => useAppStore.getState().openModal('add-repo', { entryRequest: { id: Date.now(), kind: 'remote', hostId: LOCAL_EXECUTION_HOST_ID } }) },
    { id: 'new-worktree', label: t('pelago.workspaceHub.newWorktreeMenu', 'New Isolated Worktree…'), category: workspaceCat, aliases: ['worktree', 'branch', 'isolated', '隔离分支', '新建'], run: () => useAppStore.getState().openModal('new-workspace-composer') },
    { id: 'switch-company-mode', label: t('pelago.commandCenter.cmdSwitchCompanyMode', 'Switch to Company Mode'), category: workspaceCat, aliases: ['company', 'mode', 'simple', '公司模式', '切换'], run: () => switchPelagoWorkspaceTier('simple') },
    { id: 'theme-light', label: t('pelago.commandCenter.cmdThemeLight', 'Switch Theme: Nebula Aura Light'), category: appearanceCat, aliases: ['theme', 'light', 'nebula', '浅色', '主题'], run: () => switchAppTheme('light') },
    { id: 'theme-dark', label: t('pelago.commandCenter.cmdThemeDark', 'Switch Theme: Nebula Aura Violet'), category: appearanceCat, aliases: ['theme', 'dark', 'violet', 'nebula', '深色', '主题'], run: () => switchAppTheme('dark') },
    { id: 'theme-system', label: t('pelago.commandCenter.cmdThemeSystem', 'Switch Theme: System'), category: appearanceCat, aliases: ['theme', 'system', 'auto', '系统', '主题'], run: () => switchAppTheme('system') },
    {
      id: 'open-model-routing', label: t('pelago.commandCenter.cmdOpenModelRouting', 'Open Model Routing Center Settings'), category: appearanceCat,
      aliases: ['model', 'routing', 'byok', 'api', '模型路由中心', '模型'],
      run: () => {
        const s = useAppStore.getState()
        s.openSettingsTarget({ pane: 'models', repoId: null })
        if (s.activeView !== 'settings') { s.openSettingsPage() }
      }
    },
    { id: 'open-settings', label: t('pelago.nav.settings', 'Settings'), category: appearanceCat, aliases: ['settings', 'preferences', '设置'], run: () => useAppStore.getState().openSettingsPage() }
  ]
}

export function formatCommandCenterHostTag(
  hostKind: RecentWorkspaceHostKind,
  hostLabel: string,
  t: Translate
): string {
  if (hostKind === 'local') {
    return t('pelago.welcomeHub.hostLocal', 'Local')
  }
  const prefix =
    hostKind === 'wsl'
      ? t('pelago.welcomeHub.hostWsl', 'WSL')
      : hostKind === 'ssh'
        ? t('pelago.welcomeHub.hostSsh', 'SSH')
        : t('pelago.welcomeHub.hostServer', 'Server')
  return hostLabel ? `${prefix} · ${hostLabel}` : prefix
}

export async function executeCommandCenterFileOpen(args: {
  selectedPath: string
  activeWorktreeId: string
  worktreePath: string
  effectiveTarget: QuickOpenQueryTarget
  rawQuery: string
  begin: () => { assertCurrent: () => void; isCurrent: () => boolean; finish: () => void }
  onSuccess: () => void
  onError: (msg: string) => void
}): Promise<void> {
  const interaction = args.begin()
  try {
    await openQuickOpenFile(
      args.selectedPath,
      args.activeWorktreeId,
      args.worktreePath,
      args.effectiveTarget,
      args.rawQuery,
      interaction.assertCurrent
    )
    interaction.assertCurrent()
    const splitState = getPelagoIdeWorktreeSplitState(args.activeWorktreeId)
    if (splitState.splitOpen && splitState.focusedPane === 'right') {
      const store = useAppStore.getState()
      const openedFileId = store.activeFileIdByWorktree[args.activeWorktreeId] ?? store.activeFileId
      if (openedFileId) {
        activatePelagoIdeRightTab(args.activeWorktreeId, openedFileId)
      }
    }
    args.onSuccess()
  } catch (error) {
    if (interaction.isCurrent()) {
      args.onError(error instanceof Error ? error.message : String(error))
    }
  } finally {
    interaction.finish()
  }
}

export function useCommandCenterOpenGuard(worktreeId: string | null, open: boolean) {
  const generationRef = useRef({ value: 0 })
  const openRef = useRef(open)
  const [opening, setOpening] = useState(false)

  useLayoutEffect(() => {
    openRef.current = open
    if (!open) {
      generationRef.current.value += 1
      setOpening(false)
    }
  }, [open])

  const invalidate = useCallback(() => {
    generationRef.current.value += 1
    setOpening(false)
  }, [])

  useEffect(() => {
    generationRef.current.value += 1
    setOpening(false)
    const unsub = useAppStore.subscribe((state, prev) => {
      if (
        state.activeWorktreeId !== prev.activeWorktreeId ||
        state.activeWorkspaceExecutionHostId !== prev.activeWorkspaceExecutionHostId
      ) {
        invalidate()
      }
    })
    return () => {
      unsub()
      invalidate()
    }
  }, [invalidate, worktreeId])

  const begin = useCallback(() => {
    const request = ++generationRef.current.value
    setOpening(true)
    const isCurrent = (): boolean =>
      generationRef.current.value === request &&
      openRef.current &&
      useAppStore.getState().activeWorktreeId === worktreeId
    return {
      isCurrent,
      assertCurrent: () => {
        if (!isCurrent()) {
          throw new Error('Command Center file open was cancelled.')
        }
      },
      finish: () => {
        if (generationRef.current.value === request) {
          setOpening(false)
        }
      }
    }
  }, [worktreeId])

  return { opening, invalidate, begin }
}

export function filterCommandCenterCommands(
  commands: readonly CommandCenterCommandItem[],
  query: string
): CommandCenterCommandItem[] {
  const needle = query.trim().toLowerCase()
  if (!needle) {
    return [...commands]
  }
  return commands.filter(
    (cmd) =>
      cmd.label.toLowerCase().includes(needle) ||
      cmd.category.toLowerCase().includes(needle) ||
      cmd.aliases.some((alias) => alias.toLowerCase().includes(needle))
  )
}
