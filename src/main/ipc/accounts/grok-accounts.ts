import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { getGrokAccountStatus } from '../../grok-accounts/status'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'

export function registerGrokAccountHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('grokAccounts:getStatus', 'main-only', () => getGrokAccountStatus())
}
