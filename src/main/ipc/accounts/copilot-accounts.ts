import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { getCopilotAccountStatus } from '../../rate-limits/providers/copilot/copilot-fetcher'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'

export function registerCopilotAccountHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('copilotAccounts:getStatus', 'main-only', () => getCopilotAccountStatus())
}
