// Window-only: this desktop's own Orca account creates a paired computer's bot app with its Slack
// grant, from a click in this app's window. No runtime RPC reaches this, so no paired client can.
import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from './renderer-requests/main-renderer-sender-trust'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { ConnectorCloud } from '../connector-cloud/connector-cloud'
import { withBotsCloudClient } from '../connector-cloud/bots-cloud-client'
import type {
  BotSlackResult,
  ConnectorBotSlackAppResponse
} from '../../shared/connector-bot-slack-contract'

// The cloud's own bound on a code.
const RedeemArgs = lazyZodSchema(() => z.object({ code: z.string().min(1).max(128) }))

export function registerSlackHandOffHandlers(
  cloud: () => ConnectorCloud | null,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  if (ipc === ipcMain) {
    ipcMain.removeHandler('slackHandOff:redeem')
  }
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle(
    'slackHandOff:redeem',
    'main-only',
    (_event, raw: unknown): Promise<BotSlackResult<ConnectorBotSlackAppResponse>> => {
      const { code } = RedeemArgs.parse(raw)
      return withBotsCloudClient(cloud(), (client) => client.redeemSlackHandOff(code))
    }
  )
}
