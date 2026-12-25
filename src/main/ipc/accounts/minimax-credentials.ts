import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import {
  clearMiniMaxApiKeyCredential,
  clearMiniMaxSessionCookieCredential,
  getMiniMaxCredentialsStatus,
  saveMiniMaxApiKeyCredential,
  saveMiniMaxSessionCookieCredential
} from '../../minimax/minimax-credential-commands'
import type { RateLimitService } from '../../rate-limits/service/rate-limit-service'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'

export function registerMiniMaxCredentialsHandlers(
  rateLimits: RateLimitService | null,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('minimaxCredentials:getStatus', 'main-only', () =>
    getMiniMaxCredentialsStatus()
  )
  trustedIpc.handle('minimaxCredentials:saveCookie', 'main-only', (_event, cookie: unknown) =>
    saveMiniMaxSessionCookieCredential(rateLimits, cookie)
  )
  trustedIpc.handle('minimaxCredentials:clearCookie', 'main-only', () =>
    clearMiniMaxSessionCookieCredential(rateLimits)
  )
  trustedIpc.handle('minimaxCredentials:saveApiKey', 'main-only', (_event, key: unknown) =>
    saveMiniMaxApiKeyCredential(rateLimits, key)
  )
  trustedIpc.handle('minimaxCredentials:clearApiKey', 'main-only', () =>
    clearMiniMaxApiKeyCredential(rateLimits)
  )
}
