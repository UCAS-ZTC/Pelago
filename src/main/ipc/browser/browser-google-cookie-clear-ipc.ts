import { z } from 'zod'
import {
  googleCookieClearLocalTarget,
  clearGoogleCookiesForLocalTarget
} from '../../browser/cookies/browser-google-cookie-clear-target'
import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'
import { isTrustedBrowserRenderer } from './browser-renderer-trust'

export function registerGoogleCookieClearHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  const clearTarget = z.object({
    profileId: z.string().min(1),
    environmentId: z.string().min(1).nullable(),
    partition: z.string().min(1),
    routeIdentity: z.string().nullable()
  })
  if (ipc === ipcMain) {
    for (const channel of [
      'browser:session:googleCookieClearTarget',
      'browser:session:clearGoogleCookies'
    ]) {
      ipcMain.removeHandler(channel)
    }
  }
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('browser:session:googleCookieClearTarget', 'main-only', (event, args: unknown) => {
    if (!isTrustedBrowserRenderer(event.sender)) {
      return null
    }
    const parsed = clearTarget.pick({ profileId: true, environmentId: true }).parse(args)
    return googleCookieClearLocalTarget(parsed.profileId, parsed.environmentId)
  })
  trustedIpc.handle('browser:session:clearGoogleCookies', 'main-only', (event, args: unknown) => {
    if (!isTrustedBrowserRenderer(event.sender)) {
      throw new Error('Not authorized')
    }
    return clearGoogleCookiesForLocalTarget(clearTarget.parse(args))
  })
}
