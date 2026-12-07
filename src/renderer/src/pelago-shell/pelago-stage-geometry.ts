// Workspace-stage geometry & responsive breakpoint hooks for PelagoWorkspaceShell.
import { useEffect, useState } from 'react'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'

const NARROW_SHELL_QUERY = '(max-width: 899px)'
const WIDE_DRAWER_QUERY = '(min-width: 1280px)'

export function useMediaQueryMatch(query: string, fallback: boolean): boolean {
  const [matches, setMatches] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : fallback
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined
    }
    const mq = window.matchMedia(query)
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return matches
}

export function useNarrowShellViewport(): boolean {
  return useMediaQueryMatch(NARROW_SHELL_QUERY, false)
}

export function useWideDrawerViewport(): boolean {
  return useMediaQueryMatch(WIDE_DRAWER_QUERY, false)
}

function selectWorktreeHasVisibleBrowserPane(
  state: AppState,
  worktreeId: string | null,
  enabled: boolean
): boolean {
  if (!enabled || !worktreeId) {
    return false
  }
  const activeTab = selectActiveTabForWorktree(state, worktreeId)
  if (activeTab?.contentType === 'browser') {
    return true
  }
  const groups = state.groupsByWorktree[worktreeId]
  if (groups && groups.length > 0) {
    const unified = state.unifiedTabsByWorktree[worktreeId]
    if (!unified || unified.length === 0) {
      return false
    }
    for (const group of groups) {
      const shownId = group.activeTabId
      if (!shownId) {
        continue
      }
      if (unified.some((tab) => tab.id === shownId && tab.contentType === 'browser')) {
        return true
      }
    }
    return false
  }
  if (state.activeTabType !== 'browser' || !state.activeBrowserTabId) {
    return false
  }
  const legacyTabs = state.browserTabsByWorktree[worktreeId]
  return Boolean(legacyTabs?.some((tab) => tab.id === state.activeBrowserTabId))
}

export function useActiveWorktreeHasVisibleBrowserPane(
  worktreeId: string | null,
  enabled: boolean
): boolean {
  return useAppStore((state) => selectWorktreeHasVisibleBrowserPane(state, worktreeId, enabled))
}
