// Conditional host and single-source visibility hook for Pelago's configurable bottom Model Quota bar.
import { Suspense } from 'react'
import {
  usePelagoExperienceMode,
  usePelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { OverlayBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { useActiveTeamChatHostId } from '@/components/pelago-org/PelagoTeamChatSidebarSlot'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { usePelagoStatusBarStyle } from './pelago-atelier-preferences'
import { shouldRenderPelagoStatusBar, usePelagoStatusBarMode } from './pelago-shell-preferences'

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

export function PelagoStatusBarHost({
  activeView,
  children
}: {
  activeView: string
  children: React.ReactNode
}): React.JSX.Element | null {
  const t = useTranslate()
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
