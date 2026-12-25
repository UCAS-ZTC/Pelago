import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import {
  clearDeepSeekApiKeyCredential,
  getDeepSeekCredentialsStatus,
  saveDeepSeekApiKeyCredential
} from '../../deepseek/deepseek-credential-commands'
import type { RateLimitService } from '../../rate-limits/service/rate-limit-service'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'

export function registerDeepSeekCredentialsHandlers(
  rateLimits: RateLimitService | null,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('deepseekCredentials:getStatus', 'main-only', () =>
    getDeepSeekCredentialsStatus()
  )
  trustedIpc.handle('deepseekCredentials:saveApiKey', 'main-only', (_event, key: unknown) =>
    saveDeepSeekApiKeyCredential(rateLimits, key)
  )
  trustedIpc.handle('deepseekCredentials:clearApiKey', 'main-only', () =>
    clearDeepSeekApiKeyCredential(rateLimits)
  )
}
