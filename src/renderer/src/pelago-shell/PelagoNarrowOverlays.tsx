// Narrow-viewport modal drawer overlays (sidebar, projects tree, narrow IDE Explorer/Agent sheets) and shell-level dialogs.
import { Suspense, useEffect, useLayoutEffect, useRef } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useTranslate } from '@/i18n/use-translate'
import { PelagoIdeAgentPanel } from './PelagoIdeAgentPanel'
import { PelagoIdeExplorerSidebar } from './PelagoIdeExplorerSidebar'
import { setPelagoIdeNarrowLeftSheetOpen, type PelagoIdeLeftTab } from './pelago-ide-layout-store'
import { markPelagoWhatsNewSeen, OPEN_PELAGO_WHATS_NEW_EVENT } from './pelago-shell-preferences'
import { PelagoWhatsNewSheet } from './PelagoWhatsNewSheet'

const SidebarFeedbackDialog = lazyWithRetry(() =>
  import('@/components/sidebar/sidebar-feedback/SidebarFeedbackDialog').then((module) => ({
    default: module.SidebarFeedbackDialog
  }))
)

function useRestoreFocusOnUnmount(): void {
  const prevRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    prevRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    return () => {
      const prev = prevRef.current
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true })
      }
    }
  }, [])
}

export function PelagoNarrowSidebarDrawer({
  onClose,
  children
}: {
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  useRestoreFocusOnUnmount()
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('pelago.topbar.toggleSidebar', 'Toggle company sidebar')}
      className="fixed inset-0 z-40 flex"
    >
      <button
        type="button"
        data-pelago-nodrag=""
        aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
        onClick={onClose}
        className="fixed inset-0 bg-foreground/20 backdrop-blur-[1px]"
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
  useRestoreFocusOnUnmount()
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('pelago.topbar.openWorktreeTree', 'Projects & Worktrees')}
      className="absolute inset-0 z-30 flex"
    >
      <button
        type="button"
        aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
        onClick={onClose}
        className="absolute inset-0 bg-foreground/20"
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
  useRestoreFocusOnUnmount()
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className={
        side === 'right'
          ? 'absolute inset-0 z-30 flex justify-end'
          : 'absolute inset-0 z-30 flex justify-start'
      }
    >
      <button
        type="button"
        aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
        onClick={onClose}
        className="absolute inset-0 bg-foreground/20"
      />
      <div className="relative z-10 flex h-full max-w-[88vw] shadow-lg">{children}</div>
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
  worktreeSidebar,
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
  worktreeSidebar: React.ReactNode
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
        side="left"
        label={t('pelago.ide.explorerSidebarAria', 'IDE Explorer sidebar')}
        onClose={onClose}
      >
        <PelagoIdeExplorerSidebar
          activeTab={activeWorktreeId ? leftTab : 'worktrees'}
          width={280}
          resizable={false}
          activeWorktreeId={activeWorktreeId}
          isWebClient={isWebClient}
          worktreeSidebar={worktreeSidebar}
        />
      </PelagoNarrowIdeSheetOverlay>
    )
  }
  if (showCursorIdeLayout && narrowIdeSheet === 'right') {
    return (
      <PelagoNarrowIdeSheetOverlay
        side="right"
        label={t('pelago.ide.agentPanelAria', 'AI Coding Agent panel')}
        onClose={onClose}
      >
        <PelagoIdeAgentPanel
          key={`narrow:${hostId}:${activeWorktreeId ?? 'none'}`}
          worktreeId={activeWorktreeId}
          width={340}
          resizable={false}
          onClose={onClose}
        />
      </PelagoNarrowIdeSheetOverlay>
    )
  }
  return null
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
  useEffect(() => {
    const onOpen = () => {
      markPelagoWhatsNewSeen(appVersion)
      onWhatsNewOpenChange(true)
    }
    window.addEventListener(OPEN_PELAGO_WHATS_NEW_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_PELAGO_WHATS_NEW_EVENT, onOpen)
  }, [appVersion, onWhatsNewOpenChange])

  return (
    <>
      <PelagoWhatsNewSheet
        open={whatsNewOpen}
        version={appVersion}
        onOpenChange={onWhatsNewOpenChange}
      />
      {feedbackOpen ? (
        <Suspense fallback={null}>
          <SidebarFeedbackDialog open={feedbackOpen} onOpenChange={onFeedbackOpenChange} />
        </Suspense>
      ) : null}
    </>
  )
}
