// The sidebar shortcuts and menu items inside the engineering editor, which has panes of its own.
import { useAppStore } from '@/store/index'
import {
  isPelagoIdeDedicatedEditorActive,
  requestPelagoIdeNarrowSheet,
  setPelagoIdeBottomTab,
  setPelagoIdeLeftTab,
  togglePelagoIdeRightAgentOpen
} from './pelago-ide-layout-store'

/** Routes RightSidebar/Explorer/Search/Git/Checks/Ports shortcuts to the 4-pane Engineering IDE when active. */
export function runPelagoIdeSidebarCommand(
  command: 'right' | 'explorer' | 'search' | 'source-control' | 'checks' | 'ports',
  worktreeId: string | null
): boolean {
  if (!isPelagoIdeDedicatedEditorActive(worktreeId)) {
    return false
  }
  if (command === 'right') {
    const { rightSidebarOpen, rightSidebarTab } = useAppStore.getState()
    // The chat archive lies over the agent pane; the command closes it first.
    if (rightSidebarOpen && rightSidebarTab === 'vault') {
      return false
    }
    togglePelagoIdeRightAgentOpen()
    requestPelagoIdeNarrowSheet('right', 'toggle')
  } else if (command === 'search') {
    useAppStore.getState().showRightSidebarSearch()
    setPelagoIdeLeftTab('search')
    requestPelagoIdeNarrowSheet('left')
  } else if (command === 'explorer' || command === 'source-control') {
    setPelagoIdeLeftTab(command)
    requestPelagoIdeNarrowSheet('left')
  } else {
    setPelagoIdeBottomTab(command)
  }
  return true
}

export function wrapPelagoIdeSidebarAction(
  command: string,
  worktreeId: string | null,
  fallback: () => void
): () => void {
  return () => {
    if (
      (command === 'right' ||
        command === 'explorer' ||
        command === 'search' ||
        command === 'source-control' ||
        command === 'checks' ||
        command === 'ports') &&
      runPelagoIdeSidebarCommand(command, worktreeId)
    ) {
      return
    }
    fallback()
  }
}
