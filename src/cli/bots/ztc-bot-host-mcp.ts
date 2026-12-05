// CLI handler for `orca bot tools host-mcp` (toggle host MCP sharing or mute/unmute one server).
import { getBooleanFlag, getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'

export const ZTC_BOT_HOST_MCP_HANDLERS: Record<string, CommandHandler> = {
  'bot tools host-mcp': async ({ flags, client, json }) => {
    const botName = getOptionalStringFlag(flags, 'bot')
    const botId = botName ? (await findBot(client, botName)).id : undefined
    const target = botId ? { botId } : {}
    const on = getBooleanFlag(flags, 'on')
    const off = getBooleanFlag(flags, 'off')
    const mute = getOptionalStringFlag(flags, 'mute')
    const unmute = getOptionalStringFlag(flags, 'unmute')

    if ((on && off) || (mute && unmute)) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Pass only one of --on/--off or --mute/--unmute.'
      )
    }
    if (on || off) {
      const result = await callBots<{ hostMcpServers: boolean }>(
        client,
        'bots.tools.setHostMcpServers',
        { ...target, enabled: on }
      )
      printResult(result, json, ({ hostMcpServers }) =>
        hostMcpServers ? 'Host MCP sharing enabled.' : 'Host MCP sharing disabled.'
      )
      return
    }
    if (mute || unmute) {
      const serverId = mute ?? unmute!
      const disabled = Boolean(mute)
      const result = await callBots<{ disabledHostMcpIds: string[] }>(
        client,
        'bots.tools.setHostMcpServerDisabled',
        { ...target, serverId, disabled }
      )
      printResult(result, json, () =>
        disabled ? `Muted host MCP server ${serverId}.` : `Unmuted host MCP server ${serverId}.`
      )
      return
    }
    throw new RuntimeClientError(
      'invalid_argument',
      'Pass --on, --off, --mute <server-id>, or --unmute <server-id>.'
    )
  }
}
