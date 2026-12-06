// Conditional host and single-source visibility hook for the 24px bottom StatusBar.
import { Suspense } from 'react'
import { OverlayBoundary } from '@/app-shell/root-surfaces/app-root-surface-boundaries'
import { useActiveTeamChatHostId } from '@/components/pelago-org/PelagoTeamChatSidebarSlot'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { shouldRenderPelagoStatusBar, usePelagoStatusBarMode } from './pelago-shell-preferences'

export function usePelagoStatusBarRendered(): boolean {
  const storeVisible = useAppStore((s) => s.statusBarVisible)
  const activeView = useAppStore((s) => s.activeView)
  const mode = usePelagoStatusBarMode()
  const isBotWorkspaceActive = useActiveTeamChatHostId() !== null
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
  if (!rendered) {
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
