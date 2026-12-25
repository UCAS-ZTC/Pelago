import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import {
  clearZcodePlanApiKeyCredential,
  getZcodePlanCredentialsStatus,
  saveZcodePlanApiKeyCredential
} from '../../zcode/zcode-plan-credential-commands'
import type { RateLimitService } from '../../rate-limits/service/rate-limit-service'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'

export function registerZcodePlanCredentialsHandlers(
  rateLimits: RateLimitService | null,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('zcodePlanCredentials:getStatus', 'main-only', () =>
    getZcodePlanCredentialsStatus()
  )
  trustedIpc.handle('zcodePlanCredentials:saveApiKey', 'main-only', (_event, key: unknown) =>
    saveZcodePlanApiKeyCredential(rateLimits, key)
  )
  trustedIpc.handle('zcodePlanCredentials:clearApiKey', 'main-only', () =>
    clearZcodePlanApiKeyCredential(rateLimits)
  )
}
