import type {
  NewerDaemonHeldScreen,
  NewerDaemonReopenResult
} from '../../../../shared/terminal/daemon/newer-daemon-hold'
import {
  readNewerDaemonHeldScreen,
  reopenNewerDaemonTerminals
} from '../../../daemon/providers/routing/daemon-newer-protocol-hold'
import { getPtyIpc } from '../pty-host-bindings'
import type { PtyRendererDelivery } from '../session'
import { createTrustedPtyIpcRegistrar } from './trusted-pty-ipc'

export function installPtyNewerDaemonHoldIpcHandlers(mainWindow?: PtyRendererDelivery): void {
  const trustedIpc = createTrustedPtyIpcRegistrar(getPtyIpc(), mainWindow)
  trustedIpc.handle(
    'pty:readNewerDaemonHeldScreen',
    'main-only',
    (_event, args: { sessionId: string }): Promise<NewerDaemonHeldScreen | null> =>
      typeof args?.sessionId === 'string'
        ? readNewerDaemonHeldScreen(args.sessionId)
        : Promise.resolve(null)
  )
  trustedIpc.handle(
    'pty:reopenNewerDaemonTerminals',
    'main-only',
    (): Promise<NewerDaemonReopenResult> => reopenNewerDaemonTerminals()
  )
}
