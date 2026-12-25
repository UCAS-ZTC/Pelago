// Focused-file resolution across left/right Engineering IDE split panes so status bar, command center, and AI mentions stay synced.
import { useAppStore } from '@/store/index'
import {
  getPelagoIdeWorktreeSplitState,
  IDE_BROWSER_TAB_PREFIX,
  IDE_CLIENT_BROWSER_TAB_PREFIX,
  usePelagoIdeSplitState,
  type PelagoIdeWorktreeSplitState
} from './pelago-ide-split-store'

export function isIdeBrowserTabKey(key: string): boolean {
  return key.startsWith(IDE_BROWSER_TAB_PREFIX) || key.startsWith(IDE_CLIENT_BROWSER_TAB_PREFIX)
}

export function resolvePelagoIdeFocusedFileId(
  splitState: PelagoIdeWorktreeSplitState,
  fallbackFileId: string | null
): string | null {
  const splitActive = splitState.splitOpen && splitState.rightPaneFileIds.length > 0
  if (splitActive && splitState.focusedPane === 'right') {
    const rightKey = splitState.rightActiveFileId ?? splitState.rightPaneFileIds[0] ?? null
    return rightKey && !isIdeBrowserTabKey(rightKey) ? rightKey : null
  }
  if (splitState.leftActiveBrowserId) {
    return null
  }
  if (splitActive && splitState.leftActiveFileId) {
    return isIdeBrowserTabKey(splitState.leftActiveFileId) ? null : splitState.leftActiveFileId
  }
  return fallbackFileId && !isIdeBrowserTabKey(fallbackFileId) ? fallbackFileId : null
}

export function getPelagoIdeFocusedFileId(
  worktreeId: string | null,
  fallbackFileId?: string | null
): string | null {
  const storeFallback =
    fallbackFileId !== undefined
      ? fallbackFileId
      : (() => {
          const s = useAppStore.getState()
          return worktreeId ? (s.activeFileIdByWorktree[worktreeId] ?? null) : s.activeFileId
        })()
  if (!worktreeId) {
    return storeFallback && !isIdeBrowserTabKey(storeFallback) ? storeFallback : null
  }
  return resolvePelagoIdeFocusedFileId(getPelagoIdeWorktreeSplitState(worktreeId), storeFallback)
}

export function usePelagoIdeFocusedFileId(worktreeId: string | null): string | null {
  const splitState = usePelagoIdeSplitState(worktreeId)
  const storeActiveFileId = useAppStore((s) =>
    worktreeId ? (s.activeFileIdByWorktree[worktreeId] ?? null) : s.activeFileId
  )
  if (!worktreeId) {
    return storeActiveFileId && !isIdeBrowserTabKey(storeActiveFileId) ? storeActiveFileId : null
  }
  return resolvePelagoIdeFocusedFileId(splitState, storeActiveFileId)
}
