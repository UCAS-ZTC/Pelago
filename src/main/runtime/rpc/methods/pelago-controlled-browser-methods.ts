// Strictly local-desktop owner-only RPC methods for Controlled Built-in Browser session & Owner Login window (R2-2).
import { scrubUrlSecrets } from '../../../../shared/model-fabric/model-fabric-url-normalization'
import {
  PelagoBrowserClearSessionParams,
  PelagoBrowserOpenLoginParams,
  PelagoBrowserStatusParams,
  type PelagoControlledBrowserClearResult,
  type PelagoControlledBrowserOpenLoginResult,
  type PelagoControlledBrowserSessionStatus
} from '../../../../shared/ztc-bots/pelago-controlled-browser-contract'
import { normalizeWebDomainList } from '../../../../shared/ztc-bots/pelago-web-access-policy'
import { readZtcSharedDefaults } from '../../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import {
  clearControlledBrowserSession,
  getControlledBrowserSessionStatus,
  openControlledBrowserOwnerLogin
} from '../../../pelago-direct/pelago-direct-browser-port'
import { scrubDirectToolText } from '../../../pelago-direct/pelago-direct-output-sanitizer'
import { collectActiveModelFabricVaultSecrets } from '../../../pelago-direct/pelago-direct-vault-secrets'
import { defineMethod } from '../core'
import { localDesktopOwnerOnly } from './bots-caller-gates'

export const PELAGO_CONTROLLED_BROWSER_METHODS = [
  defineMethod({
    name: 'pelago.browser.status',
    permission: 'workspace',
    params: PelagoBrowserStatusParams,
    handler: async (_params, context): Promise<PelagoControlledBrowserSessionStatus> => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can inspect Controlled Built-in Browser session status.'
      )
      return getControlledBrowserSessionStatus()
    }
  }),

  defineMethod({
    name: 'pelago.browser.openLoginWindow',
    permission: 'workspace',
    params: PelagoBrowserOpenLoginParams,
    handler: async (params, context): Promise<PelagoControlledBrowserOpenLoginResult> => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can open the Controlled Built-in Browser login window.'
      )
      const [defaults, vaultSecrets] = await Promise.all([
        readZtcSharedDefaults().catch(() => null),
        collectActiveModelFabricVaultSecrets().catch(() => [])
      ])
      const result = await openControlledBrowserOwnerLogin({
        url: params.url,
        blockedDomains: normalizeWebDomainList(defaults?.webAccessBlockedDomains),
        vaultSecrets
      })
      const safeUrl = result.openedUrl
        ? scrubDirectToolText(scrubUrlSecrets(result.openedUrl), vaultSecrets)
        : ''
      return {
        ...result,
        openedUrl: safeUrl,
        ...(result.error ? { error: scrubDirectToolText(result.error, vaultSecrets) } : {})
      }
    }
  }),

  defineMethod({
    name: 'pelago.browser.clearSession',
    permission: 'workspace',
    params: PelagoBrowserClearSessionParams,
    handler: async (_params, context): Promise<PelagoControlledBrowserClearResult> => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can clear Controlled Built-in Browser session data.'
      )
      return clearControlledBrowserSession()
    }
  })
] as const
