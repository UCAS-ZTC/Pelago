// Right-sidebar keep-clear slot and Company Mode Projects Tree inline/narrow slots for PelagoWorkspaceShell.
import { useRef } from 'react'
import { useKeepFloatingTerminalTriggerClear } from '@/components/floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import { cn } from '@/lib/class-names'
import { PelagoNarrowProjectsTreeOverlay } from './PelagoNarrowOverlays'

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
