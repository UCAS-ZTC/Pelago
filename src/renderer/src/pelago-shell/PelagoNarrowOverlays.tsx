// Narrow-viewport modal drawer overlays (sidebar, projects tree, narrow IDE Explorer/Agent sheets) and shell-level dialogs.
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import WorkspaceKanbanDrawer from '@/components/sidebar/workspace-board/surface/WorkspaceKanbanDrawer'
import { useWorkspaceBoardPanel } from '@/components/sidebar/workspace-board/surface/useWorkspaceBoardPanel'
import { useTranslate } from '@/i18n/use-translate'
import { setPelagoIdeNarrowLeftSheetOpen, type PelagoIdeLeftTab } from './pelago-ide-layout-store'
import { PelagoBotSettingsSheetHost } from './PelagoBotSettingsSheetHost'
import { PelagoRestartConfirmDialog } from './PelagoShellMoreMenu'
import {
  subscribePelagoAppRestart,
  subscribePelagoFeedbackDialog
} from './pelago-shell-more-actions'
import { markPelagoWhatsNewSeen, OPEN_PELAGO_WHATS_NEW_EVENT } from './pelago-shell-preferences'
import { usePelagoStatusBarRendered } from './PelagoStatusBarHost'
import { LazyPelagoIdeAgentPanel, LazyPelagoIdeExplorerSidebar } from './PelagoShellLazySlots'

const LazyPelagoWhatsNewSheet = lazyWithRetry(
  () =>
    import('./PelagoWhatsNewSheet').then((module) => ({
      default: module.PelagoWhatsNewSheet
    })),
  { reloadKey: 'pelago-whats-new-sheet' }
)

const SidebarFeedbackDialog = lazyWithRetry(
  () =>
    import('@/components/sidebar/sidebar-feedback/SidebarFeedbackDialog').then((module) => ({
      default: module.SidebarFeedbackDialog
    })),
  { reloadKey: 'pelago-sidebar-feedback-dialog' }
)

function useNarrowDrawerFocus(): React.RefObject<HTMLDivElement | null> {
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const [initialActiveElement] = useState<HTMLElement | null>(() =>
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  )
  useEffect(() => {
    const dialog = dialogRef.current
    const prev =
      initialActiveElement &&
      initialActiveElement.isConnected &&
      !dialog?.contains(initialActiveElement)
        ? initialActiveElement
        : document.activeElement instanceof HTMLElement && !dialog?.contains(document.activeElement)
          ? document.activeElement
          : null
    if (dialog && !dialog.contains(document.activeElement)) {
      dialog.focus({ preventScroll: true })
    }
    return () => {
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true })
      }
    }
  }, [initialActiveElement])
  return dialogRef
}

export function PelagoNarrowSidebarDrawer({
  onClose,
  children
}: {
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const dialogRef = useNarrowDrawerFocus()
  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      data-pelago-narrow-drawer=""
      role="dialog"
      aria-modal="true"
      aria-label={t('pelago.topbar.toggleSidebar', 'Toggle company sidebar')}
      className="fixed inset-0 z-40 flex outline-none"
    >
      <button
        type="button"
        data-pelago-nodrag=""
        aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
        onClick={onClose}
        className="fixed inset-0 bg-black/55 backdrop-blur-[1px]"
      />
      <div className="relative z-10 flex h-full shadow-lg">{children}</div>
    </div>
  )
}

export function PelagoNarrowProjectsTreeOverlay({
  onClose,
  children
}: {
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const dialogRef = useNarrowDrawerFocus()
  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      data-pelago-narrow-drawer=""
      role="dialog"
      aria-modal="true"
      aria-label={t('pelago.topbar.openWorktreeTree', 'Git & Worktree tree')}
      className="absolute inset-0 z-30 flex outline-none"
    >
      <button
        type="button"
        aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
        onClick={onClose}
        className="absolute inset-0 bg-black/55"
      />
      <div
        data-pelago-projects-tree-slot=""
        className="relative z-10 flex h-full max-w-[85vw] flex-row overflow-hidden border-r border-border bg-worktree-sidebar shadow-lg"
      >
        {children}
      </div>
    </div>
  )
}

export function PelagoNarrowIdeSheetOverlay({
  side,
  label,
  onClose,
  children
}: {
  side: 'left' | 'right'
  label: string
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const dialogRef = useNarrowDrawerFocus()
  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      data-pelago-narrow-drawer=""
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className={
        side === 'right'
          ? 'absolute inset-0 z-30 flex justify-end outline-none'
          : 'absolute inset-0 z-30 flex justify-start outline-none'
      }
    >
      <button
        type="button"
        aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
        onClick={onClose}
        className="absolute inset-0 bg-black/55"
      />
      <div className="relative z-10 flex h-full max-w-[88vw] min-w-0 shadow-lg [&>aside]:max-w-full [&>aside]:min-w-0">
        {children}
      </div>
    </div>
  )
}

export function PelagoNarrowIdeSheets({
  showCursorIdeChrome,
  showCursorIdeLayout,
  narrowMode,
  narrowIdeSheet,
  leftTab,
  hostId,
  activeWorktreeId,
  isWebClient,
  onClose
}: {
  showCursorIdeChrome: boolean
  showCursorIdeLayout: boolean
  narrowMode: boolean
  narrowIdeSheet: 'left' | 'right' | null
  leftTab: PelagoIdeLeftTab
  hostId: string
  activeWorktreeId: string | null
  isWebClient: boolean
  onClose: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const leftSheetVisible = narrowMode && showCursorIdeChrome && narrowIdeSheet === 'left'
  useLayoutEffect(() => {
    setPelagoIdeNarrowLeftSheetOpen(leftSheetVisible)
    return () => setPelagoIdeNarrowLeftSheetOpen(false)
  }, [leftSheetVisible])

  if (!narrowMode || !narrowIdeSheet) {
    return null
  }
  if (showCursorIdeChrome && narrowIdeSheet === 'left') {
    return (
      <PelagoNarrowIdeSheetOverlay
        key="left"
        side="left"
        label={t('pelago.ide.explorerSidebarAria', 'IDE Explorer sidebar')}
        onClose={onClose}
      >
        <RecoverableRenderErrorBoundary
          boundaryId="pelago.ide.narrow-explorer"
          surface="sidebar"
          compact
          resetKey={`${hostId}:${activeWorktreeId ?? 'none'}:${leftTab}`}
        >
          <Suspense fallback={null}>
            <LazyPelagoIdeExplorerSidebar
              activeTab={activeWorktreeId ? leftTab : 'worktrees'}
              width={280}
              resizable={false}
              activeWorktreeId={activeWorktreeId}
              isWebClient={isWebClient}
            />
          </Suspense>
        </RecoverableRenderErrorBoundary>
      </PelagoNarrowIdeSheetOverlay>
    )
  }
  if (showCursorIdeLayout && narrowIdeSheet === 'right') {
    return (
      <PelagoNarrowIdeSheetOverlay
        key="right"
        side="right"
        label={t('pelago.ide.agentPanelAria', 'AI Coding Agent panel')}
        onClose={onClose}
      >
        <RecoverableRenderErrorBoundary
          boundaryId="pelago.ide.narrow-agent"
          surface="sidebar"
          compact
          resetKey={`${hostId}:${activeWorktreeId ?? 'none'}`}
        >
          <Suspense fallback={null}>
            <LazyPelagoIdeAgentPanel
              key={`narrow:${hostId}:${activeWorktreeId ?? 'none'}`}
              worktreeId={activeWorktreeId}
              width={340}
              resizable={false}
              onClose={onClose}
            />
          </Suspense>
        </RecoverableRenderErrorBoundary>
      </PelagoNarrowIdeSheetOverlay>
    )
  }
  return null
}

function PelagoIdeWorkspaceBoardHost(): React.JSX.Element {
  const statusBarVisible = usePelagoStatusBarRendered()
  const {
    workspaceBoardRenderedOpen,
    workspaceBoardDragPreviewOpen,
    workspaceBoardMenuOpen,
    handleWorkspaceBoardOpenChange,
    setWorkspaceBoardMenuOpen
  } = useWorkspaceBoardPanel()

  return (
    <WorkspaceKanbanDrawer
      open={workspaceBoardRenderedOpen}
      statusBarVisible={statusBarVisible}
      dragPreview={workspaceBoardDragPreviewOpen}
      preserveOpenForMenu={workspaceBoardMenuOpen}
      onOpenChange={handleWorkspaceBoardOpenChange}
      onMenuOpenChange={setWorkspaceBoardMenuOpen}
    />
  )
}

export function PelagoShellDialogs({
  appVersion,
  whatsNewOpen,
  feedbackOpen,
  onWhatsNewOpenChange,
  onFeedbackOpenChange
}: {
  appVersion: string
  whatsNewOpen: boolean
  feedbackOpen: boolean
  onWhatsNewOpenChange: (open: boolean) => void
  onFeedbackOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const isEngineeringMode = usePelagoWorkspaceTier() === 'pro'
  const [restartConfirmOpen, setRestartConfirmOpen] = useState(false)

  useEffect(() => {
    const onOpen = () => {
      markPelagoWhatsNewSeen(appVersion)
      onWhatsNewOpenChange(true)
    }
    window.addEventListener(OPEN_PELAGO_WHATS_NEW_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_PELAGO_WHATS_NEW_EVENT, onOpen)
  }, [appVersion, onWhatsNewOpenChange])

  useEffect(() => subscribePelagoFeedbackDialog(() => onFeedbackOpenChange(true)), [
    onFeedbackOpenChange
  ])

  useEffect(() => subscribePelagoAppRestart(() => setRestartConfirmOpen(true)), [])

  return (
    <>
      {whatsNewOpen ? (
        <RecoverableRenderErrorBoundary
          boundaryId="pelago.whats-new-sheet"
          surface="modal"
          compact
          resetKey={appVersion}
        >
          <Suspense fallback={null}>
            <LazyPelagoWhatsNewSheet
              open={whatsNewOpen}
              version={appVersion}
              onOpenChange={onWhatsNewOpenChange}
            />
          </Suspense>
        </RecoverableRenderErrorBoundary>
      ) : null}
      {feedbackOpen ? (
        <RecoverableRenderErrorBoundary
          boundaryId="pelago.feedback-dialog"
          surface="modal"
          compact
          resetKey="feedback"
        >
          <Suspense fallback={null}>
            <SidebarFeedbackDialog open={feedbackOpen} onOpenChange={onFeedbackOpenChange} />
          </Suspense>
        </RecoverableRenderErrorBoundary>
      ) : null}
      {restartConfirmOpen ? (
        <PelagoRestartConfirmDialog
          open={restartConfirmOpen}
          onOpenChange={setRestartConfirmOpen}
        />
      ) : null}
      <PelagoBotSettingsSheetHost />
      {/* Engineering Mode unmounts WorktreeSidebar; host WorkspaceKanbanDrawer so workspace.openBoard still works. */}
      {isEngineeringMode ? <PelagoIdeWorkspaceBoardHost /> : null}
    </>
  )
}
