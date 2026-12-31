// App-level shortcut handlers for Right Sidebar / Engineering IDE panel toggles (Explorer, Search, Git, Checks, Ports, AI Agent).
import { wrapPelagoIdeSidebarAction } from '@/pelago-shell/pelago-ide-sidebar-commands'
import type { KeybindingActionId } from '../../../../shared/keybindings/types'

export function createRightSidebarCommandEntries({
  activeWorktreeId,
  canShowRightSidebar,
  canRevealRightSidebar,
  claim,
  toggleRightSidebar,
  showRightSidebarFiles,
  showRightSidebarSearch,
  setRightSidebarTab,
  setRightSidebarOpen
}: {
  activeWorktreeId: string | null
  canShowRightSidebar: boolean
  canRevealRightSidebar: boolean
  claim: (actionId: KeybindingActionId, run: () => void) => boolean
  toggleRightSidebar: () => void
  showRightSidebarFiles: () => void
  showRightSidebarSearch: () => void
  setRightSidebarTab: (tab: 'explorer' | 'source-control' | 'checks' | 'ports') => void
  setRightSidebarOpen: (open: boolean) => void
}): [KeybindingActionId, () => boolean][] {
  const revealTab = (
    actionId: KeybindingActionId,
    tab: 'source-control' | 'checks' | 'ports'
  ): boolean =>
    canRevealRightSidebar
      ? claim(
          actionId,
          wrapPelagoIdeSidebarAction(tab, activeWorktreeId, () => {
            setRightSidebarTab(tab)
            setRightSidebarOpen(true)
          })
        )
      : false

  return [
    [
      'sidebar.right.toggle',
      () =>
        canShowRightSidebar
          ? claim(
              'sidebar.right.toggle',
              wrapPelagoIdeSidebarAction('right', activeWorktreeId, toggleRightSidebar)
            )
          : false
    ],
    [
      'sidebar.explorer.toggle',
      () =>
        canRevealRightSidebar
          ? claim(
              'sidebar.explorer.toggle',
              wrapPelagoIdeSidebarAction('explorer', activeWorktreeId, showRightSidebarFiles)
            )
          : false
    ],
    [
      'sidebar.search.toggle',
      () =>
        canRevealRightSidebar
          ? claim(
              'sidebar.search.toggle',
              wrapPelagoIdeSidebarAction('search', activeWorktreeId, showRightSidebarSearch)
            )
          : false
    ],
    [
      'sidebar.sourceControl.toggle',
      () =>
        // Why: the terminal's own find bar owns this chord while it is open.
        document.querySelector('[data-terminal-search-root]')
          ? false
          : revealTab('sidebar.sourceControl.toggle', 'source-control')
    ],
    ['sidebar.checks.toggle', () => revealTab('sidebar.checks.toggle', 'checks')],
    ['sidebar.ports.toggle', () => revealTab('sidebar.ports.toggle', 'ports')]
  ]
}
