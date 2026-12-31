// Conditional host and visibility hooks for Pelago's Engineering Mode status bar and Company Mode quota visibility sync.
import { Suspense, useEffect, useRef } from 'react'
import {
  usePelagoExperienceMode,
  usePelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { OverlayBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { usePelagoSidebarMode } from './pelago-atelier-preferences'
import {
  setPelagoQuotaVisible,
  shouldRenderPelagoStatusBar,
  usePelagoQuotaVisible
} from './pelago-shell-preferences'
import { useNarrowShellViewport } from './pelago-stage-geometry'

export function usePelagoStatusBarRendered(): boolean {
  const storeVisible = useAppStore((s) => s.statusBarVisible)
  const activeView = useAppStore((s) => s.activeView)
  const experienceMode = usePelagoExperienceMode()
  const quotaVisible = usePelagoQuotaVisible()
  if (experienceMode === 'zen' && activeView !== 'settings') {
    return false
  }
  return shouldRenderPelagoStatusBar({ storeVisible, quotaVisible })
}

/** True when a shell surface is currently hosting the status-bar floating terminal trigger. */
export function usePelagoFloatingTerminalFooterHosted(): boolean {
  const statusBarRendered = usePelagoStatusBarRendered()
  const workspaceTier = usePelagoWorkspaceTier()
  const experienceMode = usePelagoExperienceMode()
  const activeView = useAppStore((s) => s.activeView)
  const sidebarMode = usePelagoSidebarMode()
  const narrowMode = useNarrowShellViewport()
  if (workspaceTier === 'pro') {
    return statusBarRendered
  }
  return (
    experienceMode !== 'zen' &&
    activeView !== 'settings' &&
    !narrowMode &&
    sidebarMode === 'expanded'
  )
}

function useReconcilePelagoQuotaVisibility(): void {
  const persistedUIReady = useAppStore((s) => s.persistedUIReady)
  const statusBarVisible = useAppStore((s) => s.statusBarVisible)
  const quotaVisible = usePelagoQuotaVisible()
  const didReconcileAfterHydrationRef = useRef(false)
  const prevStatusBarVisibleRef = useRef<boolean | null>(null)

  useEffect(() => {
    // Wait until persisted UI state hydrates so initial false -> true hydration
    // cannot be mistaken for an external menu click and overwrite hidden to visible.
    if (!persistedUIReady) {
      return
    }

    if (!didReconcileAfterHydrationRef.current) {
      didReconcileAfterHydrationRef.current = true
      prevStatusBarVisibleRef.current = statusBarVisible
      // One-time post-hydration migration for legacy profiles saved with mode='hidden' and statusBarVisible=true.
      if (
        !quotaVisible &&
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

    // External toggle (e.g. View -> Appearance -> Show Status Bar) flipped false -> true while hidden:
    // promote quota visibility to shown in both Company Mode and Engineering Mode.
    if (prevVisible === false && statusBarVisible && !quotaVisible) {
      setPelagoQuotaVisible(true, { syncStore: false })
    } else if (prevVisible === true && !statusBarVisible && quotaVisible) {
      setPelagoQuotaVisible(false, { syncStore: false })
    }
  }, [persistedUIReady, quotaVisible, statusBarVisible])
}

export function PelagoStatusBarHost({
  activeView,
  children
}: {
  activeView: string
  children: React.ReactNode
}): React.JSX.Element | null {
  const t = useTranslate()
  useReconcilePelagoQuotaVisibility()
  const rendered = usePelagoStatusBarRendered()
  const workspaceTier = usePelagoWorkspaceTier()

  // Company Mode shows model quotas inside the sidebar / rail / topbar with zero bottom status bar.
  if (!rendered || workspaceTier === 'simple') {
    return null
  }

  return (
    <Suspense
      fallback={
        <div className="h-6 min-h-[24px] shrink-0 border-t border-border bg-[var(--bg-titlebar,var(--card))]" />
      }
    >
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
