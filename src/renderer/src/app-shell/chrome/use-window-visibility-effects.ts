import { useEffect, useRef } from 'react'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { isFolderRepo } from '../../../../shared/repository/repo-kind'
import { useAppStore } from '../../store/index'
import { isMac } from './app-window-chrome'
import { selectWindowVisibilityActions } from './window-visibility-actions-selector'

const VISIBLE_GITHUB_REFRESH_COOLDOWN_MS = 30_000

/** Window-visibility reactions that must run app-wide, not per-surface. */
export function useWindowVisibilityEffects(): void {
  const actions = useAppStore(selectWindowVisibilityActions)
  const lastGitHubRefreshAtRef = useRef(0)

  useEffect(() => {
    const handler = (): void => {
      if (document.visibilityState === 'visible') {
        const hasGitRepo = useAppStore.getState().repos.some((repo) => !isFolderRepo(repo))
        const now = Date.now()
        if (
          hasGitRepo &&
          now - lastGitHubRefreshAtRef.current >= VISIBLE_GITHUB_REFRESH_COOLDOWN_MS
        ) {
          lastGitHubRefreshAtRef.current = now
          actions.refreshAllGitHub()
          actions.bumpGitHubPRVisibleRefreshGeneration()
        }
      } else {
        actions.reportVisibleGitHubPRRefreshCandidates([], Date.now())
      }
    }
    document.addEventListener('visibilitychange', handler)
    return () => document.removeEventListener('visibilitychange', handler)
  }, [actions])

  // macOS occlusion can leave dvh stale because focus only invalidates. Relay hidden→visible to main’s full repaint so the status bar is not clipped (STA-2383).
  useEffect(() => {
    if (!isMac || isPairedWebClientWindow()) {
      return
    }
    const handler = (): void => {
      if (document.visibilityState !== 'visible') {
        return
      }
      window.api?.ui?.notifyWindowRevealed?.()
    }
    document.addEventListener('visibilitychange', handler)
    return () => document.removeEventListener('visibilitychange', handler)
  }, [])
}
