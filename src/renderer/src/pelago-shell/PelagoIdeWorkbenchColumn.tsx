// Stable center workspace column hosting Top Code Editor, Bottom Integrated Terminal Dock (zero-unmount PTY), and active pages.
import { useEffect, useState } from 'react'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { PelagoIdeBottomAuxPanel, PelagoIdeBottomDockHeader } from './PelagoIdeBottomDock'
import { PelagoIdeEditorStage } from './PelagoIdeEditorStage'
import { syncDedicatedIdeOpenFilesToUnifiedTabs } from './pelago-ide-editor-continuity'
import { usePelagoIdeKeepAliveTarget, type PelagoIdeLayoutState } from './pelago-ide-layout-store'

export function PelagoIdeWorkbenchColumn({
  pageColumnRef,
  showCursorIdeLayout,
  showDedicatedIdeEditor,
  isCompanyCodeProjectView = false,
  activeWorktreeId,
  ideLayout,
  terminalWorkbench,
  activePage
}: {
  pageColumnRef: React.RefObject<HTMLDivElement | null>
  showCursorIdeLayout: boolean
  showDedicatedIdeEditor?: boolean
  isCompanyCodeProjectView?: boolean
  activeWorktreeId: string | null
  ideLayout: PelagoIdeLayoutState
  terminalWorkbench: React.ReactNode
  activePage: React.ReactNode
}): React.JSX.Element {
  const keepAliveTarget = usePelagoIdeKeepAliveTarget()
  const dedicatedEditorActive = showDedicatedIdeEditor ?? showCursorIdeLayout
  const [columnHeight, setColumnHeight] = useState(0)

  useEffect(() => {
    const el = pageColumnRef.current
    if (!showCursorIdeLayout || !el || typeof ResizeObserver === 'undefined') {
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
  }, [pageColumnRef, showCursorIdeLayout])
  const maxBottomHeight = columnHeight > 0 ? Math.max(130, columnHeight - 120) : 520
  const clampedBottomHeight = Math.min(ideLayout.bottomHeight, maxBottomHeight)

  // When switching from Engineering Mode to Company Mode's code view, project open IDE files into unified tabs.
  useEffect(() => {
    if (isCompanyCodeProjectView && !dedicatedEditorActive && activeWorktreeId) {
      syncDedicatedIdeOpenFilesToUnifiedTabs(activeWorktreeId)
    }
  }, [activeWorktreeId, dedicatedEditorActive, isCompanyCodeProjectView])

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

      <div
        data-pelago-workbench-slot=""
        data-pelago-ide-bottom-dock={showCursorIdeLayout ? '' : undefined}
        className={
          showCursorIdeLayout
            ? cn(
                'relative flex min-h-0 min-w-0 flex-col overflow-hidden',
                ideLayout.bottomOpen
                  ? ideLayout.bottomMaximized
                    ? 'flex-1'
                    : 'max-h-[calc(100%-7.5rem)] shrink-0'
                  : 'hidden'
              )
            : dedicatedEditorActive
              ? 'hidden'
              : 'contents'
        }
        style={
          showCursorIdeLayout && ideLayout.bottomOpen && !ideLayout.bottomMaximized
            ? { height: clampedBottomHeight }
            : undefined
        }
      >
        {showCursorIdeLayout && ideLayout.bottomOpen ? (
          <PelagoIdeBottomDockHeader
            activeTab={ideLayout.bottomTab}
            height={clampedBottomHeight}
            maxHeight={maxBottomHeight}
            maximized={ideLayout.bottomMaximized}
          />
        ) : null}
        <div
          className={
            showCursorIdeLayout
              ? cn(
                  'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
                  ideLayout.bottomTab !== 'terminal' && 'hidden'
                )
              : 'contents'
          }
          onClick={
            showCursorIdeLayout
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
          {terminalWorkbench}
        </div>
        {showCursorIdeLayout && ideLayout.bottomOpen ? (
          <PelagoIdeBottomAuxPanel activeTab={ideLayout.bottomTab} />
        ) : null}
      </div>

      {activePage}
    </div>
  )
}
