// Dual left/right split editor & retained browser preview stage with CSS-anchored BrowserOverlaySlots and synchronous focusedPane routing.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IdeBrowserPaneOverlayLayer } from '@/components/browser-pane/assemble-chrome/BrowserPaneOverlayLayer'
import { tabGroupBodyAnchorName } from '@/components/tab-group/retained-pane/tab-group-body-anchor'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { BrowserWorkspace } from '../../../shared/browser/workspaces/browser-workspace-types'
import { PelagoIdeEditorTabStrip, type PelagoIdeStageTabItem } from './PelagoIdeEditorTabStrip'
import {
  activatePelagoIdeRightTab,
  closePelagoIdeRightOthers,
  closePelagoIdeRightSplit,
  closePelagoIdeRightTab,
  closePelagoIdeRightToRight,
  getPelagoIdeWorktreeSplitState,
  openPelagoIdeSplitRight,
  reconcilePelagoIdeSplitTabs,
  reorderPelagoIdeLeftTabs,
  reorderPelagoIdeRightTabs,
  setPelagoIdeFocusedPane,
  setPelagoIdeLeftActiveBrowser,
  setPelagoIdeLeftActiveFile,
  setPelagoIdeSplitRatio,
  toIdeBrowserTabKey,
  togglePelagoIdeTabPin,
  type PelagoIdeSplitPane,
  type PelagoIdeWorktreeSplitState
} from './pelago-ide-split-store'
import { usePelagoIdePaneResize } from './use-pelago-ide-pane-resize'

const PANE_BODY_CONSOLIDATED_HEADER_CLASS =
  'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)>div]:static ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)>[data-pelago-ide-breadcrumbs]]:pr-44 ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)_.editor-header]:pointer-events-none ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)_.editor-header]:absolute ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)_.editor-header]:top-0 ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)_.editor-header]:right-0 ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)_.editor-header]:z-10 ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)_.editor-header]:h-7 ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)_.editor-header]:min-h-0 ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)_.editor-header]:border-b-0 ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)_.editor-header]:bg-transparent ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)_.editor-header>*]:pointer-events-auto ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)_.editor-header-actions]:bg-[var(--editor-surface)] ' +
  '[&:has(>[data-pelago-ide-breadcrumbs]):has(.editor-header)_.editor-header-actions]:pl-2'

export function PelagoIdeSplitStage({
  worktreeId,
  hidden = false,
  shouldMountBrowserOverlayLayer = !hidden,
  splitState,
  splitActive,
  pinnedSet,
  rawItems,
  leftItems,
  rightItems,
  leftActiveItem,
  rightActiveItem,
  worktreeFiles,
  worktreeBrowserTabs,
  storeActiveFileId,
  tabBarStyle,
  enableZenWindowDrag,
  newFileOpen,
  newFileBar,
  onToggleNewFile,
  onCloseLeftItem,
  renderPaneBody
}: {
  worktreeId: string | null
  hidden?: boolean
  shouldMountBrowserOverlayLayer?: boolean
  splitState: PelagoIdeWorktreeSplitState
  splitActive: boolean
  pinnedSet: ReadonlySet<string>
  rawItems: readonly PelagoIdeStageTabItem[]
  leftItems: readonly PelagoIdeStageTabItem[]
  rightItems: readonly PelagoIdeStageTabItem[]
  leftActiveItem: PelagoIdeStageTabItem | null
  rightActiveItem: PelagoIdeStageTabItem | null
  worktreeFiles: readonly OpenFile[]
  worktreeBrowserTabs: readonly BrowserWorkspace[]
  storeActiveFileId: string | null
  tabBarStyle?: React.CSSProperties
  enableZenWindowDrag: boolean
  newFileOpen: boolean
  newFileBar: React.ReactNode
  onToggleNewFile: () => void
  onCloseLeftItem: (item: PelagoIdeStageTabItem) => void
  renderPaneBody: (
    pane: PelagoIdeSplitPane,
    activeItem: PelagoIdeStageTabItem | null,
    onBreadcrumbSelectFile: (fileId: string, pane: PelagoIdeSplitPane) => void
  ) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const setActiveFile = useAppStore((s) => s.setActiveFile)
  const setActiveBrowserTab = useAppStore((s) => s.setActiveBrowserTab)
  const makePreviewFilePermanent = useAppStore((s) => s.makePreviewFilePermanent)

  const splitContainerRef = useRef<HTMLDivElement | null>(null)
  const [containerWidth, setContainerWidth] = useState(960)
  const browserInitWorktreeRef = useRef<string | null>(null)
  const seenBrowserKeysRef = useRef<Set<string>>(new Set())
  const isInternalSyncRef = useRef(false)

  useEffect(() => {
    const el = splitContainerRef.current
    if (!el || typeof ResizeObserver === 'undefined') { return undefined }
    const update = (width: number) => width > 0 && setContainerWidth(Math.round(width))
    update(el.getBoundingClientRect().width)
    const observer = new ResizeObserver((entries) => { if (entries[0]) { update(entries[0].contentRect.width) } })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (worktreeId) { reconcilePelagoIdeSplitTabs(worktreeId, new Set(rawItems.map((item) => item.key))) }
  }, [rawItems, worktreeId])

  // Auto-activate ONLY newly created browser tabs; pre-existing tabs on mount/switch must not hijack editor focus.
  useEffect(() => {
    if (!worktreeId) {
      browserInitWorktreeRef.current = null
      seenBrowserKeysRef.current = new Set()
      return
    }
    const currentKeys = worktreeBrowserTabs.map((tab) => toIdeBrowserTabKey(tab.id))
    if (browserInitWorktreeRef.current !== worktreeId) {
      browserInitWorktreeRef.current = worktreeId
      seenBrowserKeysRef.current = new Set(currentKeys)
      return
    }
    const addedKey = currentKeys.find((key) => !seenBrowserKeysRef.current.has(key))
    seenBrowserKeysRef.current = new Set(currentKeys)
    if (!addedKey) {
      return
    }
    const latest = getPelagoIdeWorktreeSplitState(worktreeId)
    if (latest.splitOpen && latest.focusedPane === 'right') {
      activatePelagoIdeRightTab(worktreeId, addedKey)
    } else {
      setPelagoIdeLeftActiveBrowser(worktreeId, addedKey)
    }
  }, [worktreeBrowserTabs, worktreeId])

  // Synchronously route external openFile / setActiveFile calls to focusedPane without flashing left pane.
  useLayoutEffect(() => {
    if (!worktreeId) {
      return undefined
    }
    return useAppStore.subscribe((state, prevState) => {
      if (isInternalSyncRef.current || state.activeFileIdByWorktree === prevState.activeFileIdByWorktree) {
        return
      }
      if (state.openFiles.length < prevState.openFiles.length) { return }
      const isSameFilesAndFocus =
        state.openFiles === prevState.openFiles &&
        state.pendingEditorFocusRequest === prevState.pendingEditorFocusRequest
      if (
        isSameFilesAndFocus &&
        (state.unifiedTabsByWorktree !== prevState.unifiedTabsByWorktree ||
          state.groupsByWorktree !== prevState.groupsByWorktree)
      ) { return }
      const nextFileId = state.activeFileIdByWorktree[worktreeId]
      if (!nextFileId) { return }
      if (isSameFilesAndFocus && nextFileId === prevState.activeFileIdByWorktree[worktreeId]) { return }
      const latest = getPelagoIdeWorktreeSplitState(worktreeId)
      if (latest.splitOpen && latest.focusedPane === 'right') {
        const preservedLeft = latest.leftActiveFileId ?? prevState.activeFileIdByWorktree[worktreeId] ?? null
        activatePelagoIdeRightTab(worktreeId, nextFileId)
        if (preservedLeft && latest.leftActiveFileId !== preservedLeft) {
          setPelagoIdeLeftActiveFile(worktreeId, preservedLeft)
        }
        if (preservedLeft && preservedLeft !== nextFileId && state.openFiles.some((f) => f.id === preservedLeft)) {
          isInternalSyncRef.current = true
          state.setActiveFile(preservedLeft, worktreeId)
          isInternalSyncRef.current = false
        }
        return
      }
      setPelagoIdeLeftActiveFile(worktreeId, nextFileId)
      if (latest.leftActiveBrowserId) {
        setPelagoIdeLeftActiveBrowser(worktreeId, null)
      }
    })
  }, [worktreeId])

  const closeLeftOthers = useCallback(
    (keep: PelagoIdeStageTabItem) => {
      for (const item of leftItems) { if (item.key !== keep.key && !pinnedSet.has(item.key)) { onCloseLeftItem(item) } }
    },
    [leftItems, onCloseLeftItem, pinnedSet]
  )

  const closeLeftToRight = useCallback(
    (anchor: PelagoIdeStageTabItem) => {
      const idx = leftItems.findIndex((item) => item.key === anchor.key)
      if (idx !== -1) {
        for (const item of leftItems.slice(idx + 1)) { if (!pinnedSet.has(item.key)) { onCloseLeftItem(item) } }
      }
    },
    [leftItems, onCloseLeftItem, pinnedSet]
  )

  const selectLeftItem = useCallback(
    (item: PelagoIdeStageTabItem) => {
      if (!worktreeId) {
        return
      }
      setPelagoIdeFocusedPane(worktreeId, 'left')
      if (item.kind === 'file') {
        isInternalSyncRef.current = true
        setPelagoIdeLeftActiveFile(worktreeId, item.file.id)
        setPelagoIdeLeftActiveBrowser(worktreeId, null)
        setActiveFile(item.file.id, worktreeId)
        isInternalSyncRef.current = false
      } else if (item.kind === 'browser') {
        setPelagoIdeLeftActiveBrowser(worktreeId, item.key)
        setActiveBrowserTab(item.browserTab.id, worktreeId)
      } else {
        setPelagoIdeLeftActiveBrowser(worktreeId, item.key)
      }
    },
    [setActiveBrowserTab, setActiveFile, worktreeId]
  )

  const handleSplitRightItem = useCallback(
    (item: PelagoIdeStageTabItem) => {
      if (!worktreeId || item.kind === 'client-browser') {
        return
      }
      if (item.kind === 'file' && item.file.isPreview) {
        makePreviewFilePermanent(item.file.id)
      }
      const curLeftFileId =
        leftActiveItem?.kind === 'file' ? leftActiveItem.file.id : (storeActiveFileId ?? worktreeFiles[0]?.id ?? null)
      if (item.kind === 'browser' && leftActiveItem?.key === item.key) {
        const altFile =
          (storeActiveFileId && worktreeFiles.find((f) => f.id === storeActiveFileId)) ?? worktreeFiles[0]
        const altBrowser = worktreeBrowserTabs.find((b) => toIdeBrowserTabKey(b.id) !== item.key)
        if (altFile) {
          isInternalSyncRef.current = true
          setPelagoIdeLeftActiveFile(worktreeId, altFile.id)
          setPelagoIdeLeftActiveBrowser(worktreeId, null)
          setActiveFile(altFile.id, worktreeId)
          isInternalSyncRef.current = false
        } else if (altBrowser) {
          setPelagoIdeLeftActiveBrowser(worktreeId, toIdeBrowserTabKey(altBrowser.id))
        } else {
          return
        }
      }
      openPelagoIdeSplitRight(worktreeId, item.key, curLeftFileId)
    },
    [leftActiveItem, makePreviewFilePermanent, setActiveFile, storeActiveFileId, worktreeBrowserTabs, worktreeFiles, worktreeId]
  )

  const handleBreadcrumbSelectFile = useCallback(
    (fileId: string, pane: PelagoIdeSplitPane) => {
      if (!worktreeId) {
        return
      }
      if (pane === 'right') {
        activatePelagoIdeRightTab(worktreeId, fileId)
      } else {
        setPelagoIdeLeftActiveFile(worktreeId, fileId)
        setPelagoIdeLeftActiveBrowser(worktreeId, null)
        setPelagoIdeFocusedPane(worktreeId, 'left')
      }
    },
    [worktreeId]
  )

  const minSplitPx = Math.max(160, Math.round(containerWidth * 0.2))
  const maxSplitPx = Math.max(minSplitPx, Math.round(containerWidth * 0.8))
  const currentSplitPx = Math.round(splitState.splitRatio * containerWidth)
  const resizeHandlers = usePelagoIdePaneResize({
    orientation: 'horizontal',
    direction: 1,
    value: currentSplitPx,
    min: minSplitPx,
    max: maxSplitPx,
    onPreview: (px) => worktreeId && setPelagoIdeSplitRatio(worktreeId, px / containerWidth, false),
    onCommit: (px) => worktreeId && setPelagoIdeSplitRatio(worktreeId, px / containerWidth, true)
  })

  const leftAnchor = worktreeId ? tabGroupBodyAnchorName(`ide:${worktreeId}:left`) : undefined
  const rightAnchor = worktreeId ? tabGroupBodyAnchorName(`ide:${worktreeId}:right`) : undefined
  const leftAnchorStyle = useMemo(() => (leftAnchor ? ({ anchorName: leftAnchor } as React.CSSProperties) : undefined), [leftAnchor])
  const rightAnchorStyle = useMemo(() => (rightAnchor ? ({ anchorName: rightAnchor } as React.CSSProperties) : undefined), [rightAnchor])
  const handleFocusPane = useCallback((pane: PelagoIdeSplitPane) => worktreeId && setPelagoIdeFocusedPane(worktreeId, pane), [worktreeId])

  return (
    <div ref={splitContainerRef} className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <div
        data-pelago-ide-pane="left"
        data-focused={!splitActive || splitState.focusedPane === 'left' ? 'true' : 'false'}
        aria-label={t('pelago.ide.split.leftPaneAria', 'Left editor pane')}
        onMouseDownCapture={() => worktreeId && splitActive && setPelagoIdeFocusedPane(worktreeId, 'left')}
        onPointerDownCapture={() => worktreeId && splitActive && setPelagoIdeFocusedPane(worktreeId, 'left')}
        onFocusCapture={() => worktreeId && splitActive && setPelagoIdeFocusedPane(worktreeId, 'left')}
        style={splitActive ? { width: `${splitState.splitRatio * 100}%` } : undefined}
        className={cn('flex min-h-0 min-w-0 flex-col overflow-hidden', splitActive ? 'shrink-0' : 'flex-1')}
      >
        <PelagoIdeEditorTabStrip
          pane="left"
          worktreeId={worktreeId}
          items={leftItems}
          activeKey={leftActiveItem?.key ?? null}
          pinnedSet={pinnedSet}
          tabBarStyle={tabBarStyle}
          enableZenWindowDrag={enableZenWindowDrag}
          newFileOpen={newFileOpen}
          canSplitActive={Boolean(leftActiveItem && (leftActiveItem.kind === 'file' || (leftActiveItem.kind === 'browser' && leftItems.length > 1)))}
          onSelectItem={selectLeftItem}
          onMakePreviewPermanent={makePreviewFilePermanent}
          onCloseItem={onCloseLeftItem}
          onCloseOthers={closeLeftOthers}
          onCloseToRight={closeLeftToRight}
          onTogglePin={(item) => {
            if (!worktreeId) {
              return
            }
            if (item.kind === 'file' && item.file.isPreview) {
              makePreviewFilePermanent(item.file.id)
            }
            togglePelagoIdeTabPin(worktreeId, item.key)
          }}
          onSplitRight={handleSplitRightItem}
          onReorder={(keys) => worktreeId && reorderPelagoIdeLeftTabs(worktreeId, keys)}
          onToggleNewFile={onToggleNewFile}
          onSplitActiveRight={() => leftActiveItem && handleSplitRightItem(leftActiveItem)}
        />
        {newFileBar}
        <div
          style={leftAnchorStyle}
          data-pelago-ide-consolidated-header="true"
          className={PANE_BODY_CONSOLIDATED_HEADER_CLASS}
        >
          {renderPaneBody('left', leftActiveItem, handleBreadcrumbSelectFile)}
        </div>
      </div>

      {splitActive && worktreeId ? (
        <>
          <div
            role="separator"
            tabIndex={0}
            data-pelago-ide-split-resizer=""
            aria-orientation="vertical"
            aria-valuenow={currentSplitPx}
            aria-valuemin={minSplitPx}
            aria-valuemax={maxSplitPx}
            aria-label={t('pelago.ide.split.resizeAria', 'Resize split editor panes')}
            onMouseDown={resizeHandlers.onMouseDown}
            onKeyDown={resizeHandlers.onKeyDown}
            className="relative z-10 w-px shrink-0 cursor-col-resize bg-border transition-colors hover:bg-primary/60 focus-visible:bg-primary focus-visible:outline-none after:absolute after:inset-y-0 after:-left-1 after:-right-1 after:content-['']"
          />
          <div
            data-pelago-ide-pane="right"
            data-focused={splitState.focusedPane === 'right' ? 'true' : 'false'}
            aria-label={t('pelago.ide.split.rightPaneAria', 'Right editor pane')}
            onMouseDownCapture={() => setPelagoIdeFocusedPane(worktreeId, 'right')}
            onPointerDownCapture={() => setPelagoIdeFocusedPane(worktreeId, 'right')}
            onFocusCapture={() => setPelagoIdeFocusedPane(worktreeId, 'right')}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <PelagoIdeEditorTabStrip
              pane="right"
              worktreeId={worktreeId}
              items={rightItems}
              activeKey={rightActiveItem?.key ?? null}
              pinnedSet={pinnedSet}
              enableZenWindowDrag={false}
              onSelectItem={(item) => {
                activatePelagoIdeRightTab(worktreeId, item.key)
                if (item.kind === 'browser') {
                  setActiveBrowserTab(item.browserTab.id, worktreeId)
                }
              }}
              onMakePreviewPermanent={makePreviewFilePermanent}
              onCloseItem={(item) => closePelagoIdeRightTab(worktreeId, item.key)}
              onCloseOthers={(item) => closePelagoIdeRightOthers(worktreeId, item.key)}
              onCloseToRight={(item) => closePelagoIdeRightToRight(worktreeId, item.key)}
              onTogglePin={(item) => togglePelagoIdeTabPin(worktreeId, item.key)}
              onSplitRight={handleSplitRightItem}
              onReorder={(keys) => reorderPelagoIdeRightTabs(worktreeId, keys)}
              onCloseSplitPane={() => closePelagoIdeRightSplit(worktreeId)}
            />
            <div
              style={rightAnchorStyle}
              data-pelago-ide-consolidated-header="true"
              className={PANE_BODY_CONSOLIDATED_HEADER_CLASS}
            >
              {renderPaneBody('right', rightActiveItem, handleBreadcrumbSelectFile)}
            </div>
          </div>
        </>
      ) : null}

      {shouldMountBrowserOverlayLayer && worktreeId && worktreeBrowserTabs.length > 0 ? (
        <IdeBrowserPaneOverlayLayer
          worktreeId={worktreeId}
          browserTabs={worktreeBrowserTabs}
          isWorktreeActive={!hidden}
          leftActiveBrowserId={leftActiveItem?.kind === 'browser' ? leftActiveItem.browserTab.id : null}
          rightActiveBrowserId={rightActiveItem?.kind === 'browser' ? rightActiveItem.browserTab.id : null}
          focusedPane={splitActive ? splitState.focusedPane : 'left'}
          leftAnchor={leftAnchor}
          rightAnchor={splitActive ? rightAnchor : undefined}
          onFocusPane={handleFocusPane}
        />
      ) : null}
    </div>
  )
}
