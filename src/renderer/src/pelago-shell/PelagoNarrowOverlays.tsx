// Narrow-viewport modal drawer overlays (company sidebar & projects tree) and shell-level dialogs.
import { Suspense } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useTranslate } from '@/i18n/use-translate'
import { PelagoWhatsNewSheet } from './PelagoWhatsNewSheet'

const SidebarFeedbackDialog = lazyWithRetry(() =>
  import('@/components/sidebar/sidebar-feedback/SidebarFeedbackDialog').then((module) => ({
    default: module.SidebarFeedbackDialog
  }))
)

export function PelagoNarrowSidebarDrawer({
  onClose,
  children
}: {
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="fixed inset-0 z-40 flex">
      <button
        type="button"
        data-pelago-nodrag=""
        aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
        onClick={onClose}
        className="fixed inset-0 bg-foreground/20 backdrop-blur-[1px]"
      />
      <div className="relative z-10 flex h-full shadow-lg">{children}</div>
    </div>
  )
}

export function PelagoNarrowProjectsTreeOverlay({
  onClose,
  children
}: {
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="absolute inset-0 z-30 flex">
      <button
        type="button"
        aria-label={t('pelago.sidebar.closeBackdrop', 'Close sidebar')}
        onClick={onClose}
        className="absolute inset-0 bg-foreground/20"
      />
      <div
        data-pelago-projects-tree-slot=""
        className="relative z-10 flex h-full max-w-[85vw] flex-row overflow-hidden border-r border-border bg-worktree-sidebar shadow-lg"
      >
        {children}
      </div>
    </div>
  )
}

export function PelagoShellDialogs({
  appVersion,
  whatsNewOpen,
  feedbackOpen,
  onWhatsNewOpenChange,
  onFeedbackOpenChange
}: {
  appVersion: string
  whatsNewOpen: boolean
  feedbackOpen: boolean
  onWhatsNewOpenChange: (open: boolean) => void
  onFeedbackOpenChange: (open: boolean) => void
}): React.JSX.Element {
  return (
    <>
      <PelagoWhatsNewSheet
        open={whatsNewOpen}
        version={appVersion}
        onOpenChange={onWhatsNewOpenChange}
      />
      {feedbackOpen ? (
        <Suspense fallback={null}>
          <SidebarFeedbackDialog open={feedbackOpen} onOpenChange={onFeedbackOpenChange} />
        </Suspense>
      ) : null}
    </>
  )
}
