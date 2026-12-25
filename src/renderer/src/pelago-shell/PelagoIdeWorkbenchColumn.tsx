// Stable center workspace column hosting Top Code Editor, Bottom Integrated Terminal Dock (zero-unmount PTY), and active pages.
import { useEffect, useState } from 'react'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { PelagoIdeBottomAuxPanel, PelagoIdeBottomDockHeader } from './PelagoIdeBottomDock'
import { PelagoIdeBottomDockContext } from './pelago-ide-bottom-dock-context'
import { PelagoIdeEditorStage } from './PelagoIdeEditorStage'
import { PelagoIdeWelcomeHub } from './PelagoIdeWelcomeHub'
import { syncDedicatedIdeOpenFilesToUnifiedTabs } from './pelago-ide-editor-continuity'
import { usePelagoIdeKeepAliveTarget, type PelagoIdeLayoutState } from './pelago-ide-layout-store'

export function PelagoIdeWorkbenchColumn({
  pageColumnRef,
  showCursorIdeLayout,
  showDedicatedIdeEditor,
  showWelcomeHub,
  isCompanyCodeProjectView = false,
  activeWorktreeId,
  ideLayout,
  terminalWorkbench,
  activePage
}: {
  pageColumnRef: React.RefObject<HTMLDivElement | null>
  showCursorIdeLayout: boolean
  showDedicatedIdeEditor?: boolean
  showWelcomeHub?: boolean
  isCompanyCodeProjectView?: boolean
  activeWorktreeId: string | null
  ideLayout: PelagoIdeLayoutState
  terminalWorkbench: React.ReactNode
  activePage: React.ReactNode
}): React.JSX.Element {
  const keepAliveTarget = usePelagoIdeKeepAliveTarget()
  const dedicatedEditorActive = showDedicatedIdeEditor ?? (showCursorIdeLayout && Boolean(activeWorktreeId))
  const shouldRenderWelcomeHub = showWelcomeHub ?? (showCursorIdeLayout && !activeWorktreeId)
  const showBottomDock = showCursorIdeLayout && Boolean(activeWorktreeId)
  const [columnHeight, setColumnHeight] = useState(0)

  useEffect(() => {
    const el = pageColumnRef.current
    if (!showBottomDock || !el || typeof ResizeObserver === 'undefined') {
      return undefined
    }
    const update = (height: number) => setColumnHeight(Math.round(height))
    update(el.getBoundingClientRect().height)
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) {
        update(entry.contentRect.height)
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [pageColumnRef, showBottomDock])
  const maxBottomHeight = columnHeight > 0 ? Math.max(130, columnHeight - 120) : 520
  const clampedBottomHeight = Math.min(ideLayout.bottomHeight, maxBottomHeight)

  // When switching from Engineering Mode to Company Mode's code view, project open IDE files into unified tabs.
  useEffect(() => {
    if (isCompanyCodeProjectView && !dedicatedEditorActive && activeWorktreeId) {
      syncDedicatedIdeOpenFilesToUnifiedTabs(activeWorktreeId)
    }
  }, [activeWorktreeId, dedicatedEditorActive, isCompanyCodeProjectView])

  // Strict Tab Isolation: Engineering Mode's bottom dock only ever activates terminal tabs, never editor/browser/chat/simulator.
  const bottomDockActiveTabType = useAppStore((s) =>
    showBottomDock && activeWorktreeId
      ? (s.activeTabTypeByWorktree[activeWorktreeId] ?? s.activeTabType)
      : 'terminal'
  )
  const bottomDockNeedsTerminalRestore = useAppStore((s) => {
    if (!showBottomDock || !activeWorktreeId) {
      return false
    }
    const groups = s.groupsByWorktree[activeWorktreeId]
    const tabs = s.unifiedTabsByWorktree[activeWorktreeId]
    if (!groups || !tabs) {
      return false
    }
    return groups.some((group) => {
      if (!group.activeTabId) {
        return false
      }
      const activeTab = tabs.find((t) => t.id === group.activeTabId)
      return !activeTab || activeTab.contentType !== 'terminal'
    })
  })
  useEffect(() => {
    if (!showBottomDock || !activeWorktreeId) {
      return
    }
    if (bottomDockActiveTabType === 'terminal' && !bottomDockNeedsTerminalRestore) {
      return
    }
    const s = useAppStore.getState()
    if (s.activeTabType !== 'terminal' || s.activeTabTypeByWorktree[activeWorktreeId] !== 'terminal') {
      s.setActiveTabType('terminal', activeWorktreeId)
    }
    if (bottomDockNeedsTerminalRestore) {
      const tabs = s.unifiedTabsByWorktree[activeWorktreeId] ?? []
      const groups = s.groupsByWorktree[activeWorktreeId] ?? []
      const preferredId = s.activeTabIdByWorktree[activeWorktreeId] ?? s.activeTabId
      const originalActiveGroupId = s.activeGroupIdByWorktree[activeWorktreeId] ?? groups[0]?.id ?? null
      for (const group of groups) {
        if (!group.activeTabId) {
          continue
        }
        const active = tabs.find((t) => t.id === group.activeTabId)
        if (active && active.contentType === 'terminal') {
          continue
        }
        const replacement =
          (preferredId
            ? tabs.find(
                (t) =>
                  t.groupId === group.id &&
                  t.contentType === 'terminal' &&
                  t.entityId === preferredId
              )
            : undefined) ??
          tabs.find((t) => t.groupId === group.id && t.contentType === 'terminal')
        if (replacement) {
          s.activateTab(replacement.id, {
            worktreeId: activeWorktreeId,
            preservePreview: true,
            recordFocus: false
          })
        } else {
          s.previewDragActiveTab({
            worktreeId: activeWorktreeId,
            groupId: group.id,
            tabId: null,
            activeGroupId: originalActiveGroupId
          })
        }
      }
      const nextState = useAppStore.getState()
      const nextGroups = nextState.groupsByWorktree[activeWorktreeId] ?? []
      const activeGroup = nextGroups.find((g) => g.id === originalActiveGroupId)
      const fallbackGroup = activeGroup?.activeTabId
        ? activeGroup
        : nextGroups.find((g) => g.activeTabId !== null)
      const targetTab = fallbackGroup?.activeTabId
        ? tabs.find((t) => t.id === fallbackGroup.activeTabId && t.contentType === 'terminal')
        : undefined
      if (targetTab) {
        if (fallbackGroup && fallbackGroup.id !== nextState.activeGroupIdByWorktree[activeWorktreeId]) {
          nextState.focusGroup(activeWorktreeId, fallbackGroup.id)
        }
        nextState.setActiveTab(targetTab.entityId)
      } else if (
        originalActiveGroupId &&
        nextState.activeGroupIdByWorktree[activeWorktreeId] !== originalActiveGroupId
      ) {
        nextState.focusGroup(activeWorktreeId, originalActiveGroupId)
      }
    }
  }, [activeWorktreeId, bottomDockActiveTabType, bottomDockNeedsTerminalRestore, showBottomDock])

  // Keep the hidden IDE editor mounted across non-code pages; in Engineering Zen mode keep it visible full-stage.
  const keepAliveWorktreeId = keepAliveTarget?.worktreeId ?? null
  const keepAliveHasOpenFiles = useAppStore(
    (s) =>
      keepAliveWorktreeId !== null &&
      s.openFiles.some((file) => file.worktreeId === keepAliveWorktreeId)
  )
  const canKeepAliveHidden =
    !dedicatedEditorActive && !isCompanyCodeProjectView && keepAliveHasOpenFiles
  const editorWorktreeId = dedicatedEditorActive ? activeWorktreeId : keepAliveWorktreeId
  const editorHostOverride = dedicatedEditorActive ? null : (keepAliveTarget?.hostId ?? null)
  const shouldMountEditorStage = dedicatedEditorActive || canKeepAliveHidden
  const editorStageHidden =
    !dedicatedEditorActive ||
    (showCursorIdeLayout && ideLayout.bottomOpen && ideLayout.bottomMaximized)

  return (
    <div
      ref={pageColumnRef}
      data-app-page-column=""
      data-workspace-shell-content=""
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-clip"
    >
      {shouldMountEditorStage ? (
        <PelagoIdeEditorStage
          worktreeId={editorWorktreeId}
          hostIdOverride={editorHostOverride}
          hidden={editorStageHidden}
        />
      ) : null}

      {shouldRenderWelcomeHub ? <PelagoIdeWelcomeHub /> : null}

      <div
        data-pelago-workbench-slot=""
        data-pelago-ide-bottom-dock={showBottomDock ? '' : undefined}
        className={
          showBottomDock
            ? cn(
                'relative flex min-h-0 min-w-0 flex-col overflow-hidden',
                ideLayout.bottomOpen
                  ? ideLayout.bottomMaximized
                    ? 'flex-1'
                    : 'max-h-[calc(100%-7.5rem)] shrink-0'
                  : 'hidden'
              )
            : dedicatedEditorActive || shouldRenderWelcomeHub
              ? 'hidden'
              : 'contents'
        }
        style={
          showBottomDock && ideLayout.bottomOpen && !ideLayout.bottomMaximized
            ? { height: clampedBottomHeight }
            : undefined
        }
      >
        {showBottomDock && ideLayout.bottomOpen ? (
          <PelagoIdeBottomDockHeader
            activeTab={ideLayout.bottomTab}
            height={clampedBottomHeight}
            maxHeight={maxBottomHeight}
            maximized={ideLayout.bottomMaximized}
          />
        ) : null}
        <div
          className={
            showBottomDock
              ? cn(
                  'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
                  ideLayout.bottomTab !== 'terminal' && 'hidden'
                )
              : 'contents'
          }
          onClick={
            showBottomDock
              ? (event) => {
                  if (!(event.target instanceof Element)) {
                    return
                  }
                  if (event.target.closest('button, a, input, textarea, [role="tab"]')) {
                    return
                  }
                  const xtermRoot = event.target.closest('.xterm')
                  const helper =
                    xtermRoot?.querySelector<HTMLTextAreaElement>('.xterm-helper-textarea')
                  if (helper && document.activeElement !== helper) {
                    helper.focus({ preventScroll: true })
                  }
                }
              : undefined
          }
        >
          <PelagoIdeBottomDockContext.Provider value={showBottomDock}>
            {terminalWorkbench}
          </PelagoIdeBottomDockContext.Provider>
        </div>
        {showBottomDock && ideLayout.bottomOpen ? (
          <PelagoIdeBottomAuxPanel activeTab={ideLayout.bottomTab} />
        ) : null}
      </div>

      {activePage}
    </div>
  )
}
