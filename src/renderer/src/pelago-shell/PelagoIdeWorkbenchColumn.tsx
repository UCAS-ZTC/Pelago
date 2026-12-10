// Stable center workspace column hosting Top Code Editor, Bottom Integrated Terminal Dock (zero-unmount PTY), and active pages.
import { cn } from '@/lib/class-names'
import { PelagoIdeBottomAuxPanel, PelagoIdeBottomDockHeader } from './PelagoIdeBottomDock'
import { PelagoIdeEditorStage } from './PelagoIdeEditorStage'
import type { PelagoIdeLayoutState } from './pelago-ide-layout-store'

export function PelagoIdeWorkbenchColumn({
  pageColumnRef,
  showCursorIdeLayout,
  activeWorktreeId,
  ideLayout,
  terminalWorkbench,
  activePage
}: {
  pageColumnRef: React.RefObject<HTMLDivElement | null>
  showCursorIdeLayout: boolean
  activeWorktreeId: string | null
  ideLayout: PelagoIdeLayoutState
  terminalWorkbench: React.ReactNode
  activePage: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      ref={pageColumnRef}
      data-app-page-column=""
      data-workspace-shell-content=""
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      {showCursorIdeLayout ? (
        <PelagoIdeEditorStage
          worktreeId={activeWorktreeId}
          hidden={ideLayout.bottomOpen && ideLayout.bottomMaximized}
        />
      ) : null}

      <div
        data-pelago-workbench-slot=""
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
            : 'contents'
        }
        style={
          showCursorIdeLayout && ideLayout.bottomOpen && !ideLayout.bottomMaximized
            ? { height: ideLayout.bottomHeight }
            : undefined
        }
      >
        {showCursorIdeLayout && ideLayout.bottomOpen ? (
          <PelagoIdeBottomDockHeader
            activeTab={ideLayout.bottomTab}
            height={ideLayout.bottomHeight}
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
