// Ensures the active mode's workspace list is open before executing workspace-list shortcuts.
import { getEffectivePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { requestWorkspaceBoardToggle } from '@/components/sidebar/workspace-board/surface/useWorkspaceBoardPanel'
import {
  requestPelagoIdeNarrowSheet,
  setPelagoIdeLeftTab
} from '@/pelago-shell/pelago-ide-layout-store'
import { setPelagoProjectsTreeOpen } from '@/pelago-shell/pelago-shell-preferences'
import { useAppStore } from '@/store/index'

export function revealWorkspaceListForShortcut(options?: {
  forBoard?: boolean
}): 'simple' | 'pro' {
  const tier = getEffectivePelagoWorkspaceTier()
  if (tier === 'pro') {
    if (!options?.forBoard) {
      setPelagoIdeLeftTab('worktrees')
      requestPelagoIdeNarrowSheet('left', 'open')
    }
    return 'pro'
  }
  setPelagoProjectsTreeOpen(true)
  useAppStore.getState().setSidebarOpen(true)
  return 'simple'
}

export function dispatchWorkspaceBoardShortcut(): void {
  revealWorkspaceListForShortcut({ forBoard: true })
  requestWorkspaceBoardToggle()
}
