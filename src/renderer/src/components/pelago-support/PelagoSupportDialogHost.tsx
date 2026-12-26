// Lazy modal host listening to Help menu IPC (`onOpenSupportAssistant`) & Settings window events.
import { Suspense, useEffect, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import {
  PELAGO_OPEN_SUPPORT_EVENT,
  type OpenPelagoSupportDetail,
  type SupportDialogTab
} from './pelago-support-events'

const PelagoSupportDialog = lazy(() =>
  import('./PelagoSupportDialog').then((module) => ({
    default: module.PelagoSupportDialog
  }))
)

export function PelagoSupportDialogHost(): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [initialTab, setInitialTab] = useState<SupportDialogTab>('chat')

  useEffect(() => {
    const unsubMenu = window.api.ui.onOpenSupportAssistant?.(() => {
      setInitialTab('chat')
      setOpen(true)
    })
    const onWindowOpen = (event: Event): void => {
      const detail = (event as CustomEvent<OpenPelagoSupportDetail>).detail
      setInitialTab(detail?.tab ?? 'chat')
      setOpen(true)
    }
    window.addEventListener(PELAGO_OPEN_SUPPORT_EVENT, onWindowOpen)
    return () => {
      unsubMenu?.()
      window.removeEventListener(PELAGO_OPEN_SUPPORT_EVENT, onWindowOpen)
    }
  }, [])

  if (!open) {
    return null
  }

  return (
    <Suspense fallback={null}>
      <PelagoSupportDialog open={open} initialTab={initialTab} onOpenChange={setOpen} />
    </Suspense>
  )
}
