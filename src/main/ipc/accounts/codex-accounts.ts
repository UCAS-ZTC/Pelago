import { ipcMain } from 'electron'
import type { CodexAccountService } from '../../codex-accounts/service'
import type { CodexAccountAddTarget } from '../../codex-accounts/account-management/codex-account-service-types'
import type { CodexAccountSelectionTarget } from '../../../shared/agent-accounts/codex/codex-selection-lane'
import { broadcastCodexPendingLoginUrl } from './codex-pending-login-url-broadcast'
import { openAccountSignInLink } from './account-sign-in-link-opener'
import { listRecordedCodexPaneLanes } from '../../codex/configuration/homes/codex-pane-account-registry'
import {
  forgetStaleCodexPanes,
  listStaleCodexPanes
} from '../../codex/configuration/homes/codex-stale-pane-accounts'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'

export function registerCodexAccountHandlers(
  codexAccounts: CodexAccountService,
  getSettings?: () => GlobalSettings,
  ipc: IpcHandleRegistrar = ipcMain,
  options: { registerStartupListeners?: boolean } = {}
): void {
  if (options.registerStartupListeners !== false) {
    // Settings reads the current link on mount; broadcasts carry later changes.
    codexAccounts.onPendingLoginUrlChanged(broadcastCodexPendingLoginUrl)
    codexAccounts.setWslLoginUrlOpener((url) => openAccountSignInLink('codex', url))
  }
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle(
    'codexAccounts:listStalePanes',
    'main-only',
    (_event, args: { ptyIds?: unknown }) => {
      const settings = getSettings?.()
      if (!settings || !Array.isArray(args?.ptyIds)) {
        return []
      }
      return listStaleCodexPanes({
        ptyIds: args.ptyIds.filter((ptyId): ptyId is string => typeof ptyId === 'string'),
        settings
      })
    }
  )
  trustedIpc.handle(
    'codexAccounts:listRecordedPaneLanes',
    'main-only',
    (_event, args: { ptyIds?: unknown }) => {
      if (!Array.isArray(args?.ptyIds)) {
        return {}
      }
      return listRecordedCodexPaneLanes(
        args.ptyIds.filter((ptyId): ptyId is string => typeof ptyId === 'string')
      )
    }
  )
  trustedIpc.handle(
    'codexAccounts:forgetStalePanes',
    'main-only',
    (_event, args: { ptyIds?: unknown }) => {
      if (!Array.isArray(args?.ptyIds)) {
        return
      }
      forgetStaleCodexPanes(
        args.ptyIds.filter((ptyId): ptyId is string => typeof ptyId === 'string')
      )
    }
  )
  trustedIpc.handle('codexAccounts:list', 'main-only', () => codexAccounts.listAccounts())
  trustedIpc.handle(
    'codexAccounts:add',
    'main-only',
    (_event, args?: CodexAccountAddTarget) => codexAccounts.addAccount(args)
  )
  trustedIpc.handle('codexAccounts:cancelPendingLogin', 'main-only', () =>
    codexAccounts.cancelPendingLogin()
  )
  trustedIpc.handle('codexAccounts:pendingLoginUrl', 'main-only', () =>
    codexAccounts.getPendingLoginUrl()
  )
  trustedIpc.handle(
    'codexAccounts:reauthenticate',
    'main-only',
    (_event, args: { accountId: string; activateIfSelectionWasEmpty?: boolean }) =>
      codexAccounts.reauthenticateAccount(args.accountId, {
        activateIfSelectionWasEmpty: args.activateIfSelectionWasEmpty === true
      })
  )
  trustedIpc.handle('codexAccounts:remove', 'main-only', (_event, args: { accountId: string }) =>
    codexAccounts.removeAccount(args.accountId)
  )
  trustedIpc.handle(
    'codexAccounts:rename',
    'main-only',
    (_event, args: { accountId: string; displayName: string | null }) =>
      codexAccounts.renameAccount(args.accountId, args.displayName)
  )
  trustedIpc.handle(
    'codexAccounts:select',
    'main-only',
    (_event, args: { accountId: string | null } & CodexAccountSelectionTarget) => {
      if (!args.runtime) {
        // Legacy renderers omit runtime; infer it from the account so valid WSL selection still works.
        return codexAccounts.selectAccount(args.accountId)
      }
      return codexAccounts.selectAccountForTarget(args.accountId, args)
    }
  )
}
