import { Suspense } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { usePlainSshPanels } from '@/ssh/plain-ssh-terminal-panels'

const PlainSshTerminalPanelsSurface = lazy(() => import('./PlainSshTerminalPanelsSurface'))

export function plainSshUnmanagedNotice(t: Translate = translate): string {
  return t(
    'auto.components.plainSshTerminal.unmanaged',
    'Plain SSH terminal — unmanaged session. Terminal history isn’t saved here (use Pelago Direct in the workspace for SFTP file editing and AI assistance). Closing ends the SSH session.'
  )
}

export function PlainSshTerminalPanels(): React.JSX.Element | null {
  const panels = usePlainSshPanels()
  if (panels.length === 0) {
    return null
  }
  return (
    <Suspense fallback={null}>
      <PlainSshTerminalPanelsSurface panels={panels} />
    </Suspense>
  )
}
