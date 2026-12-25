// Dedicated Center-Top Code Editor & Browser Preview Stage supporting breadcrumbs, drag tabs, and dual split view.
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { FileCode2, FolderOpen, TerminalSquare } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { usePelagoExperienceMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { supportsLinuxTilingWindowMode } from '@/app-shell/chrome/app-window-chrome'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { isMacUserAgent } from '@/app-shell/platform/user-agent-platform'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { ClientHostedBrowserHostRowPane } from '@/components/browser-pane/assemble-chrome/client-hosted/client-hosted-browser-host-row-pane'
import {
  ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT,
  requestEditorFileClose,
  type EditorRequestCmdSaveDetail
} from '@/components/editor/autosave/editor-autosave'
import { EditorHeaderHostContext } from '@/components/editor/panel/EditorPanelShell'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { isFloatingWorkspaceKeyTarget } from '@/components/floating-terminal/workspace/floating-workspace-terminal-actions'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { useShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { closeClientHostedBrowserRow } from '@/runtime/browser/closing/client-hosted-browser-row-close'
import { useClientHostedBrowserRows } from '@/runtime/browser/client-hosting/client-hosted-browser-row-state'
import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { BrowserWorkspace } from '../../../shared/browser/workspaces/browser-workspace-types'
import { keybindingMatchesAction } from '../../../shared/keybindings/matching'
import { PelagoIdeBreadcrumbs } from './PelagoIdeBreadcrumbs'
import type { PelagoIdeStageTabItem } from './PelagoIdeEditorTabStrip'
import { setPelagoIdeBottomTab, usePelagoIdeDedicatedEditorActive } from './pelago-ide-layout-store'
import { PelagoIdeNewFileBar } from './PelagoIdeNewFileBar'
import {
  closePelagoIdeRightTab,
  getPelagoIdeWorktreeSplitState,
  toIdeBrowserTabKey,
  toIdeClientBrowserTabKey,
  usePelagoIdeSplitState,
  type PelagoIdeSplitPane
} from './pelago-ide-split-store'
import { PelagoIdeSplitStage } from './PelagoIdeSplitStage'
import { useAutoOpenIdeEntryFile } from './use-pelago-ide-auto-open-file'

const EditorPanel = lazy(() => import('@/components/editor/EditorPanel'))
const EMPTY_BROWSER_TABS: readonly BrowserWorkspace[] = []
const EMPTY_OPEN_FILES: readonly OpenFile[] = []

function sortStageItems(
  items: readonly PelagoIdeStageTabItem[],
  tabOrder: readonly string[],
  pinnedSet: ReadonlySet<string>
): PelagoIdeStageTabItem[] {
  const orderMap = new Map(tabOrder.map((key, index) => [key, index]))
  const pinned = items.filter((item) => pinnedSet.has(item.key))
  const unpinned = items.filter((item) => !pinnedSet.has(item.key))
  const byOrder = (a: PelagoIdeStageTabItem, b: PelagoIdeStageTabItem) => {
    const ia = orderMap.get(a.key)
    const ib = orderMap.get(b.key)
    if (ia !== undefined && ib !== undefined) {
      return ia - ib
    }
    return ia !== undefined ? -1 : ib !== undefined ? 1 : 0
  }
  pinned.sort(byOrder)
  unpinned.sort(byOrder)
  return [...pinned, ...unpinned]
}

function SplitPaneBody({
  pane,
  worktreeId,
  hostIdOverride,
  hidden,
  splitActive,
  focusedPane,
  activeItem,
  emptyFallback,
  onBreadcrumbSelectFile
}: {
  pane: PelagoIdeSplitPane
  worktreeId: string | null
  hostIdOverride: string | null
  hidden: boolean
  splitActive: boolean
  focusedPane: PelagoIdeSplitPane
  activeItem: PelagoIdeStageTabItem | null
  emptyFallback: React.ReactNode
  onBreadcrumbSelectFile: (fileId: string, pane: PelagoIdeSplitPane) => void
}): React.JSX.Element {
  const [headerActionsSlotEl, setHeaderActionsSlotEl] = useState<HTMLDivElement | null>(null)
  const headerHostValue = useMemo(
    () => ({
      hostInBreadcrumbs: Boolean(worktreeId),
      container: worktreeId ? headerActionsSlotEl : null
    }),
    [headerActionsSlotEl, worktreeId]
  )
  if (!activeItem) {
    return <>{emptyFallback}</>
  }
  if (activeItem.kind === 'browser') {
    return <div data-pelago-ide-browser-anchor={activeItem.browserTab.id} className="min-h-0 flex-1" />
  }
  if (activeItem.kind === 'client-browser') {
    return (
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <ClientHostedBrowserHostRowPane row={activeItem.row} />
      </div>
    )
  }
  const { file } = activeItem
  return (
    <>
      {worktreeId ? (
        <PelagoIdeBreadcrumbs
          worktreeId={worktreeId}
          hostIdOverride={hostIdOverride}
          activeFile={file}
          pane={pane}
          onSelectFile={onBreadcrumbSelectFile}
          actionsSlotRef={setHeaderActionsSlotEl}
        />
      ) : null}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <EditorHeaderHostContext.Provider value={headerHostValue}>
          <RecoverableRenderErrorBoundary boundaryId={`ide.editor.${pane}`} surface="sidebar" compact resetKey={`${pane}:${file.id}`}>
            <Suspense fallback={null}>
              <EditorPanel
                activeFileId={file.id}
                activeViewStateId={`${file.id}:${pane}`}
                isVisible={!hidden}
                isCmdSaveOwner={!hidden && (!splitActive || focusedPane === pane)}
              />
            </Suspense>
          </RecoverableRenderErrorBoundary>
        </EditorHeaderHostContext.Provider>
      </div>
    </>
  )
}

export function PelagoIdeEditorStage({
  worktreeId,
  hostIdOverride = null,
  hidden = false
}: {
  worktreeId: string | null
  hostIdOverride?: string | null
  hidden?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const experienceMode = usePelagoExperienceMode()
  const isFullScreen = useAppStore((s) => s.isFullScreen)
  const linuxTilingWindowMode = useAppStore((s) => supportsLinuxTilingWindowMode && s.settings?.linuxTilingWindowMode === true)
  const isZen = experienceMode === 'zen'
  const isWebClient = isPairedWebClientWindow()
  const isMac = isMacUserAgent()
  const needsZenWindowControlsInset = isZen && !isMac && !isWebClient
  const needsZenMacTrafficLightsInset = isZen && isMac && !isFullScreen && !isWebClient
  const enableZenWindowDrag = isZen && !isWebClient && !linuxTilingWindowMode
  const tabBarStyle: React.CSSProperties | undefined =
    needsZenWindowControlsInset || needsZenMacTrafficLightsInset
      ? {
          ...(needsZenWindowControlsInset ? { paddingRight: 'var(--window-controls-width, 0px)' } : {}),
          ...(needsZenMacTrafficLightsInset ? { paddingLeft: 'calc(80px / var(--ui-zoom-factor, 1))' } : {})
        }
      : undefined

  const quickOpenShortcut = useShortcutLabel('worktree.quickOpen')
  const [newFileOpen, setNewFileOpen] = useState(false)
  const splitState = usePelagoIdeSplitState(worktreeId)
  const ideDedicatedEditorActive = usePelagoIdeDedicatedEditorActive(worktreeId)
  const storeExecutionHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId)
  const activeExecutionHostId = hostIdOverride ?? storeExecutionHostId
  const worktreeFiles = useAppStore(
    useShallow((s) => {
      if (!worktreeId) {
        return EMPTY_OPEN_FILES
      }
      const matched: OpenFile[] = []
      for (const file of s.openFiles) {
        if (file.worktreeId !== worktreeId && file.placementWorkspaceId !== worktreeId) {
          continue
        }
        const fileHost = file.operationProvenance?.generation.route.executionHostId
        if (!activeExecutionHostId || !fileHost || fileHost === activeExecutionHostId) {
          matched.push(file)
        }
      }
      return matched.length === 0 ? EMPTY_OPEN_FILES : matched
    })
  )
  const storeActiveFileId = useAppStore((s) => (worktreeId ? (s.activeFileIdByWorktree[worktreeId] ?? null) : s.activeFileId))
  const closeBrowserTab = useAppStore((s) => s.closeBrowserTab)
  const worktreeBrowserTabs = useAppStore((s) =>
    worktreeId ? (s.browserTabsByWorktree[worktreeId] ?? EMPTY_BROWSER_TABS) : EMPTY_BROWSER_TABS
  )
  const worktreeClientHostedRows = useClientHostedBrowserRows(worktreeId ?? '')

  useAutoOpenIdeEntryFile(worktreeId, worktreeFiles.length, !hidden)

  const pinnedSet = useMemo(() => new Set(splitState.pinnedTabIds), [splitState.pinnedTabIds])
  const rawItems = useMemo<PelagoIdeStageTabItem[]>(() => [
    ...worktreeFiles.map((file): PelagoIdeStageTabItem => ({ kind: 'file', key: file.id, file })),
    ...worktreeBrowserTabs.map((browserTab): PelagoIdeStageTabItem => ({ kind: 'browser', key: toIdeBrowserTabKey(browserTab.id), browserTab })),
    ...worktreeClientHostedRows.map((row): PelagoIdeStageTabItem => ({ kind: 'client-browser', key: toIdeClientBrowserTabKey(row.browserPageId), row }))
  ], [worktreeBrowserTabs, worktreeClientHostedRows, worktreeFiles])

  const itemsByKey = useMemo(() => new Map(rawItems.map((item) => [item.key, item])), [rawItems])
  const leftItems = useMemo(() => sortStageItems(rawItems, splitState.tabOrder, pinnedSet), [pinnedSet, rawItems, splitState.tabOrder])
  const rightItems = useMemo(() => {
    if (!splitState.splitOpen) {
      return []
    }
    const present = splitState.rightPaneFileIds.map((key) => itemsByKey.get(key)).filter((item): item is PelagoIdeStageTabItem => item !== undefined)
    return [...present.filter((item) => pinnedSet.has(item.key)), ...present.filter((item) => !pinnedSet.has(item.key))]
  }, [itemsByKey, pinnedSet, splitState.rightPaneFileIds, splitState.splitOpen])
  const splitActive = splitState.splitOpen && rightItems.length > 0

  const leftActiveItem = useMemo<PelagoIdeStageTabItem | null>(() => {
    if (splitState.leftActiveBrowserId) {
      const found = itemsByKey.get(splitState.leftActiveBrowserId)
      if (found) {
        return found
      }
    }
    const preferredFileId =
      splitActive && splitState.leftActiveFileId ? splitState.leftActiveFileId : storeActiveFileId
    if (preferredFileId) {
      const found = itemsByKey.get(preferredFileId)
      if (found) {
        return found
      }
    }
    return leftItems[0] ?? null
  }, [itemsByKey, leftItems, splitActive, splitState.leftActiveBrowserId, splitState.leftActiveFileId, storeActiveFileId])

  const rightActiveItem = useMemo<PelagoIdeStageTabItem | null>(() => {
    if (!splitActive) {
      return null
    }
    return (splitState.rightActiveFileId ? rightItems.find((i) => i.key === splitState.rightActiveFileId) : undefined) ?? rightItems[0] ?? null
  }, [rightItems, splitActive, splitState.rightActiveFileId])

  const closeLeftItem = useCallback(
    (item: PelagoIdeStageTabItem) => {
      if (!worktreeId) {
        return
      }
      if (item.kind === 'file') {
        requestEditorFileClose(item.file.id)
      } else if (item.kind === 'browser') {
        closeBrowserTab(item.browserTab.id)
      } else {
        void closeClientHostedBrowserRow({ worktreeId, browserPageId: item.row.browserPageId })
      }
    },
    [closeBrowserTab, worktreeId]
  )

  useEffect(() => {
    if (hidden || !worktreeId) {
      return undefined
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeOwnedKeyboardEvent(event) || useAppStore.getState().activeModal !== 'none' || hasVisibleOverlay()) {
        return
      }
      const keybindings = useAppStore.getState().keybindings
      const platform = getShortcutPlatform()
      const latest = getPelagoIdeWorktreeSplitState(worktreeId)
      if (!event.repeat && keybindingMatchesAction('tab.close', event, platform, keybindings)) {
        const targetEl = event.target instanceof Element ? event.target : null
        if (targetEl?.closest('[data-pelago-ide-bottom-dock]') !== null || isFloatingWorkspaceKeyTarget(event.target)) {
          return
        }
        if (leftItems.length === 0) {
          return
        }
        if (latest.splitOpen && latest.focusedPane === 'right' && rightActiveItem) {
          event.preventDefault()
          closePelagoIdeRightTab(worktreeId, rightActiveItem.key)
          return
        }
        if (leftActiveItem) {
          event.preventDefault()
          closeLeftItem(leftActiveItem)
        }
        return
      }
      if (!event.repeat && keybindingMatchesAction('editor.save', event, platform, keybindings)) {
        if (!latest.splitOpen || latest.focusedPane !== 'right' || rightActiveItem?.kind !== 'file') {
          return
        }
        const target = event.target instanceof HTMLElement ? event.target : null
        if (target?.closest('.monaco-editor, [contenteditable], textarea:not(.xterm-helper-textarea), input') !== null) {
          return
        }
        event.preventDefault()
        window.dispatchEvent(new CustomEvent<EditorRequestCmdSaveDetail>(ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT, { detail: { fileId: rightActiveItem.file.id } }))
      }
    }
    addAppKeyListener('keydown', onKeyDown, { first: true })
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [closeLeftItem, hidden, leftActiveItem, leftItems.length, rightActiveItem, worktreeId])

  const newFileBar =
    newFileOpen && worktreeId ? (
      <PelagoIdeNewFileBar
        key={worktreeId}
        worktreeId={worktreeId}
        hostIdOverride={hostIdOverride}
        onCreateMarkdownNote={() => {
          const s = useAppStore.getState()
          const gid = s.activeGroupIdByWorktree[worktreeId] ?? s.groupsByWorktree[worktreeId]?.[0]?.id ?? worktreeId
          void s.openNewMarkdownInActiveWorkspace(gid)
        }}
        onClose={() => setNewFileOpen(false)}
      />
    ) : null

  const emptyFallback = (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <div className="flex size-11 items-center justify-center rounded-xl border border-border bg-muted/40 text-muted-foreground">
        <FileCode2 className="size-5" aria-hidden />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">{t('pelago.ide.emptyEditorTitle', 'Select a file to start coding')}</p>
        <p className="text-xs text-muted-foreground">
          {t('pelago.ide.emptyEditorDesc', 'Pick any file from the Explorer on the left, press {{shortcut}} to jump, or ask the AI Agent on the right.', { shortcut: quickOpenShortcut || 'Ctrl+P' })}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button type="button" size="xs" variant="outline" onClick={() => useAppStore.getState().openModal('quick-open')}>
          <FolderOpen className="size-3.5" aria-hidden />
          <span>{t('pelago.ide.quickOpenFile', 'Quick Open File')}</span>
        </Button>
        <Button type="button" size="xs" variant="outline" onClick={() => setPelagoIdeBottomTab('terminal')}>
          <TerminalSquare className="size-3.5" aria-hidden />
          <span>{t('pelago.ide.tabTerminal', 'Terminal')}</span>
        </Button>
      </div>
    </div>
  )

  return (
    <section
      data-pelago-ide-editor-stage=""
      aria-label={t('pelago.ide.editorStageAria', 'Code editor')}
      className={cn('flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background', hidden && 'hidden')}
    >
      <PelagoIdeSplitStage
        worktreeId={worktreeId}
        hidden={hidden}
        shouldMountBrowserOverlayLayer={ideDedicatedEditorActive || !hidden}
        splitState={splitState}
        splitActive={splitActive}
        pinnedSet={pinnedSet}
        rawItems={rawItems}
        leftItems={leftItems}
        rightItems={rightItems}
        leftActiveItem={leftActiveItem}
        rightActiveItem={rightActiveItem}
        worktreeFiles={worktreeFiles}
        worktreeBrowserTabs={worktreeBrowserTabs}
        storeActiveFileId={storeActiveFileId}
        tabBarStyle={tabBarStyle}
        enableZenWindowDrag={enableZenWindowDrag}
        newFileOpen={newFileOpen}
        newFileBar={newFileBar}
        onToggleNewFile={() => worktreeId && setNewFileOpen((open) => !open)}
        onCloseLeftItem={closeLeftItem}
        renderPaneBody={(pane, activeItem, onBreadcrumbSelectFile) => (
          <SplitPaneBody
            pane={pane}
            worktreeId={worktreeId}
            hostIdOverride={hostIdOverride}
            hidden={hidden}
            splitActive={splitActive}
            focusedPane={splitState.focusedPane}
            activeItem={activeItem}
            emptyFallback={emptyFallback}
            onBreadcrumbSelectFile={onBreadcrumbSelectFile}
          />
        )}
      />
    </section>
  )
}
