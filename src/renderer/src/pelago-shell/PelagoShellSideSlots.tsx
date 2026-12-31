// Right-sidebar keep-clear slot (desktop + narrow overlay) and Company Mode Projects Tree inline/narrow slots for PelagoWorkspaceShell.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useKeepFloatingTerminalTriggerClear } from '@/components/floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { PelagoNarrowProjectsTreeOverlay } from './PelagoNarrowOverlays'
import { setPelagoIdeDedicatedEditorWorktree } from './pelago-ide-layout-store'
import { recordActiveRecentWorkspaceFromStore } from './pelago-recent-workspaces'

export function usePelagoShellWorktreeSync({
  activeHostId,
  activeWorktreeId,
  hasBotOrGroup,
  isEngineeringCodeView,
  showDedicatedIdeEditor
}: {
  activeHostId: ExecutionHostId
  activeWorktreeId: string | null
  hasBotOrGroup: boolean
  isEngineeringCodeView: boolean
  showDedicatedIdeEditor: boolean
}): void {
  useLayoutEffect(() => {
    setPelagoIdeDedicatedEditorWorktree(
      showDedicatedIdeEditor ? activeWorktreeId : null,
      isEngineeringCodeView,
      showDedicatedIdeEditor ? activeHostId : null
    )
    return () => setPelagoIdeDedicatedEditorWorktree(null, false)
  }, [activeHostId, activeWorktreeId, isEngineeringCodeView, showDedicatedIdeEditor])

  useEffect(() => {
    if (activeWorktreeId && !hasBotOrGroup) {
      recordActiveRecentWorkspaceFromStore(activeWorktreeId, activeHostId)
    }
  }, [activeHostId, activeWorktreeId, hasBotOrGroup])
}

export function usePelagoOverlayRightSidebarReserve(
  hasBotOrGroup: boolean,
  narrowMode: boolean
): number {
  return useAppStore((s) =>
    !narrowMode &&
    s.rightSidebarOpen &&
    (s.rightSidebarTab === 'vault' ||
      (hasBotOrGroup && s.rightSidebarTab === 'bot-chats') ||
      (!hasBotOrGroup && s.rightSidebarTab === 'bot-activity'))
      ? s.rightSidebarWidth + (s.activityBarPosition === 'side' ? 40 : 0)
      : 0
  )
}

export function PelagoDesktopRightSidebarSlot({
  maxWidth,
  siblingReservePx = 0,
  children
}: {
  maxWidth: string
  siblingReservePx?: number
  children: React.ReactNode
}): React.JSX.Element {
  const slotRef = useRef<HTMLDivElement | null>(null)
  useKeepFloatingTerminalTriggerClear(slotRef, true)
  return (
    <div
      ref={slotRef}
      data-pelago-right-sidebar-slot=""
      data-pelago-right-sidebar-reserve={siblingReservePx}
      className="flex min-h-0 min-w-0 shrink-0 flex-row overflow-visible"
      style={{ maxWidth }}
    >
      {children}
    </div>
  )
}

function PelagoNarrowRightSidebarOverlay({
  onClose,
  children
}: {
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const dialogRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    const prev =
      document.activeElement instanceof HTMLElement && !dialog?.contains(document.activeElement)
        ? document.activeElement
        : null
    if (dialog && !dialog.contains(document.activeElement)) {
      dialog.focus({ preventScroll: true })
    }
    return () => {
      if (prev?.isConnected) {
        prev.focus({ preventScroll: true })
      }
    }
  }, [])

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      data-pelago-narrow-drawer=""
      data-pelago-narrow-right-sidebar=""
      role="dialog"
      aria-modal="true"
      aria-label={t('pelago.shell.rightSidebarAria', 'Workspace side panel')}
      className="absolute inset-0 z-30 flex justify-end outline-none"
    >
      <button
        type="button"
        aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
        onClick={onClose}
        className="absolute inset-0 bg-black/55"
      />
      <div className="relative z-10 flex h-full max-w-[88vw] min-w-0 shadow-lg">{children}</div>
    </div>
  )
}

export function PelagoRightSidebarSlots({
  showDesktop,
  showNarrow,
  maxWidth,
  siblingReservePx = 0,
  onCloseNarrow,
  children
}: {
  showDesktop: boolean
  showNarrow: boolean
  maxWidth: string
  siblingReservePx?: number
  onCloseNarrow?: () => void
  children: React.ReactNode
}): React.JSX.Element | null {
  if (!children) {
    return null
  }
  if (showDesktop) {
    return (
      <PelagoDesktopRightSidebarSlot maxWidth={maxWidth} siblingReservePx={siblingReservePx}>
        {children}
      </PelagoDesktopRightSidebarSlot>
    )
  }
  if (showNarrow) {
    return (
      <PelagoNarrowRightSidebarOverlay
        onClose={onCloseNarrow ?? (() => useAppStore.getState().setRightSidebarOpen(false))}
      >
        {children}
      </PelagoNarrowRightSidebarOverlay>
    )
  }
  return null
}

export function PelagoProjectsTreeSlots({
  showInline,
  showNarrow,
  showDesktopSidebar,
  onCloseNarrow,
  children
}: {
  showInline: boolean
  showNarrow: boolean
  showDesktopSidebar: boolean
  onCloseNarrow: () => void
  children: React.ReactNode
}): React.JSX.Element | null {
  if (showInline) {
    return (
      <div
        data-pelago-projects-tree-slot=""
        className={cn(
          'flex min-h-0 shrink-0 flex-row sm:mr-2 sm:mb-1.5',
          !showDesktopSidebar && 'sm:ml-2'
        )}
      >
        {children}
      </div>
    )
  }
  if (showNarrow) {
    return (
      <PelagoNarrowProjectsTreeOverlay onClose={onCloseNarrow}>
        {children}
      </PelagoNarrowProjectsTreeOverlay>
    )
  }
  return null
}
