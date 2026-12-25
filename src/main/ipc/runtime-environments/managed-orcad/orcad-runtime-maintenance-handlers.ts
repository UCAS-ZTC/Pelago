import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from '../../renderer-requests/main-renderer-sender-trust'
import { registerManagedServerActions } from '../../../runtime/hosts/management/managed-server-actions-registry'
import {
  createManagedOrcadActions,
  reclaimManagedOrcadStaleLock,
  restartManagedOrcad,
  type ManagedOrcadActionOptions
} from './managed-orcad-actions'
import { requiredString } from './orcad-runtime-lifecycle-handlers'

export function registerOrcadRuntimeMaintenanceHandlers(
  options: ManagedOrcadActionOptions,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  const actions = createManagedOrcadActions(options)
  // CLI runtime RPC uses these same managedServer actions.
  registerManagedServerActions(actions)
  trustedIpc.handle(
    'runtimeEnvironments:updateOrcad',
    'main-only',
    async (
      _event,
      args: {
        selector: string
        force?: boolean
        pastLiveTerminals?: { incumbentVersion?: unknown; uncounted?: unknown }
      }
    ) => {
      const incumbentVersion = args?.pastLiveTerminals?.incumbentVersion
      const pastLiveTerminals =
        args?.pastLiveTerminals &&
        (typeof incumbentVersion === 'string' || incumbentVersion === null)
          ? {
              incumbentVersion,
              ...(args.pastLiveTerminals.uncounted === true ? { uncounted: true as const } : {})
            }
          : undefined
      return actions.update(
        requiredString(args?.selector, 'Server'),
        args?.force === true,
        pastLiveTerminals
      )
    }
  )
  trustedIpc.handle('runtimeEnvironments:rollbackOrcad', 'main-only', async (_event, args: { selector: string }) =>
    actions.rollback(requiredString(args?.selector, 'Server'))
  )
  trustedIpc.handle(
    'runtimeEnvironments:recoverOrcad',
    'main-only',
    async (_event, args: { selector: string; acceptChangedState?: boolean }) =>
      actions.recover(requiredString(args?.selector, 'Server'), args?.acceptChangedState === true)
  )
  trustedIpc.handle('runtimeEnvironments:restartOrcad', 'main-only', async (_event, args: { selector: string }) =>
    restartManagedOrcad(options, requiredString(args?.selector, 'Server'))
  )
  trustedIpc.handle(
    'runtimeEnvironments:reclaimOrcadStaleLock',
    'main-only',
    async (_event, args: { selector: string; yes?: boolean; expectNonce?: string }) =>
      reclaimManagedOrcadStaleLock(
        options,
        requiredString(args?.selector, 'Server'),
        // A confirmation without the checked record's nonce could clear a lock written since.
        args?.yes === true
          ? { yes: true, expectNonce: requiredString(args.expectNonce, 'The checked lock') }
          : { yes: false }
      )
  )
  trustedIpc.handle('runtimeEnvironments:stopOrcad', 'main-only', async (_event, args: { selector: string }) =>
    actions.stop(requiredString(args?.selector, 'Server'))
  )
  trustedIpc.handle('runtimeEnvironments:cancelOrcadStop', 'main-only', async (_event, args: { selector: string }) =>
    actions.cancelStop(requiredString(args?.selector, 'Server'))
  )
  trustedIpc.handle('runtimeEnvironments:forgetOrcad', 'main-only', async (_event, args: { selector: string }) =>
    actions.forget(requiredString(args?.selector, 'Server'))
  )
}
