import { ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from '../../renderer-requests/main-renderer-sender-trust'
import { registerRuntimeEnvironmentSubscriptionControls } from './runtime-environment-binary-payload'
import type {
  RuntimeEnvironmentSubscribeArgs,
  RuntimeEnvironmentSubscriptionHandlerDependencies
} from './runtime-environment-subscription-setup'
import { subscribeRuntimeEnvironmentForDocument } from './runtime-environment-document-subscription'
import { electronDocumentEndpoint } from '../../../backend-desktop/electron-document-endpoint'

export function registerRuntimeEnvironmentSubscriptionHandlers(
  args: RuntimeEnvironmentSubscriptionHandlerDependencies
): void {
  const trustedIpc = createTrustedIpcRegistrar(ipcMain)
  trustedIpc.handle(
    'runtimeEnvironments:subscribe',
    'main-and-space',
    (event, subscribe: RuntimeEnvironmentSubscribeArgs) =>
      subscribeRuntimeEnvironmentForDocument(args, electronDocumentEndpoint(event), subscribe)
  )
  registerRuntimeEnvironmentSubscriptionControls(
    args.pendingSubscriptions,
    args.remoteRuntimeSubscriptions
  )
}
