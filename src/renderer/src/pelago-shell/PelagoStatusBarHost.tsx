// Conditional host and single-source visibility hook for Pelago's configurable bottom Model Quota bar.
import { Suspense, useEffect, useRef } from 'react'
import {
  usePelagoExperienceMode,
  usePelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { OverlayBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { useActiveTeamChatHostId } from '@/components/pelago-org/PelagoTeamChatSidebarSlot'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { usePelagoStatusBarStyle } from './pelago-atelier-preferences'
import {
  setPelagoStatusBarMode,
  shouldRenderPelagoStatusBar,
  usePelagoStatusBarMode
} from './pelago-shell-preferences'

export function usePelagoStatusBarRendered(): boolean {
  const storeVisible = useAppStore((s) => s.statusBarVisible)
  const activeView = useAppStore((s) => s.activeView)
  const experienceMode = usePelagoExperienceMode()
  const mode = usePelagoStatusBarMode()
  const isBotWorkspaceActive = useActiveTeamChatHostId() !== null
  if (experienceMode === 'zen' && activeView !== 'settings') {
    return false
  }
  return shouldRenderPelagoStatusBar({ storeVisible, mode, activeView, isBotWorkspaceActive })
}

function useReconcilePelagoStatusBarMode(): void {
  const persistedUIReady = useAppStore((s) => s.persistedUIReady)
  const statusBarVisible = useAppStore((s) => s.statusBarVisible)
  const statusBarMode = usePelagoStatusBarMode()
  const didReconcileAfterHydrationRef = useRef(false)
  const prevStatusBarVisibleRef = useRef<boolean | null>(null)

  useEffect(() => {
    // Wait until persisted UI state hydrates so initial false -> true hydration
    // cannot be mistaken for an external menu click and overwrite mode='hidden' to 'always'.
    if (!persistedUIReady) {
      return
    }

    if (!didReconcileAfterHydrationRef.current) {
      didReconcileAfterHydrationRef.current = true
      prevStatusBarVisibleRef.current = statusBarVisible
      // One-time post-hydration migration for legacy profiles saved with mode='hidden' and statusBarVisible=true.
      if (
        statusBarMode === 'hidden' &&
        statusBarVisible &&
        typeof window !== 'undefined' &&
        typeof window.api?.ui?.set === 'function'
      ) {
        useAppStore.getState().setStatusBarVisible(false)
        prevStatusBarVisibleRef.current = false
      }
      return
    }

    const prevVisible = prevStatusBarVisibleRef.current
    prevStatusBarVisibleRef.current = statusBarVisible

    // External toggle (e.g. View -> Appearance -> Show Status Bar) transitioned false -> true while hidden:
    // promote mode to 'always' cleanly in both Company Mode and Engineering Mode instead of snapping back to false.
    if (prevVisible === false && statusBarVisible && statusBarMode === 'hidden') {
      setPelagoStatusBarMode('always')
    }
  }, [persistedUIReady, statusBarMode, statusBarVisible])
}

export function PelagoStatusBarHost({
  activeView,
  children
}: {
  activeView: string
  children: React.ReactNode
}): React.JSX.Element | null {
  const t = useTranslate()
  useReconcilePelagoStatusBarMode()
  const rendered = usePelagoStatusBarRendered()
  const workspaceTier = usePelagoWorkspaceTier()
  const style = usePelagoStatusBarStyle()

  if (!rendered) {
    return null
  }

  const isCompanyLean = workspaceTier === 'simple'
  const fallback =
    isCompanyLean && style === 'floating' ? null : isCompanyLean && style === 'dock' ? (
      <div className="h-[34px] min-h-[34px] shrink-0 bg-sidebar" />
    ) : (
      <div className="h-6 min-h-[24px] shrink-0 border-t border-border bg-[var(--bg-titlebar,var(--card))]" />
    )

  return (
    <Suspense fallback={fallback}>
      <OverlayBoundary
        boundaryId="overlay.status-bar"
        resetKey={activeView}
        title={t('auto.App.2e8ff36f94', 'The status bar hit an error.')}
        description={t('auto.App.8a023cea1f', 'Retry the status bar to remount its controls.')}
      >
        {children}
      </OverlayBoundary>
    </Suspense>
  )
}
