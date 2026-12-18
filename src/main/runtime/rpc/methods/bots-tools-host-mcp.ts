// bots.tools.setHostMcpServers: whether a bot's sessions also take its host's MCP server list. The
// choice lives on the bot's record, which the bot can't write (its home folder it can), and only a
// person sets it from Orca or a phone: the transport names the caller, and any agent's `orca` CLI
// is refused whatever it claims, so a bot never grants itself the user's servers and sign-ins.
import {
  BotToolsSetHostMcpServerDisabled,
  BotToolsSetHostMcpServers
} from '../../../../shared/rpc-contract/bots-tools-params'
import { botHomeFolder } from '../../../bots/bot-home'
import { ztcBotHostMcpEnabled } from '../../../../shared/ztc-bot-host-mcp-default'
import {
  ztcIsHostMcpDisabledForBot,
  ztcToggleDisabledHostMcpId
} from '../../../../shared/ztc-bots/ztc-bot-shared-defaults'
import { advanceBotToolsEpoch } from '../../../bots/bot-tools-revision'
import { botToolRelay } from '../../../bots/tool-relay/bot-tool-relay'
import { invalidatePelagoDirectMcpForBot } from '../../../pelago-direct/pelago-direct-mcp-bridge'
import { mcpHostListFolder } from '../../../mcp-servers/mcp-host-list-folder'
import { mcpServerEntriesForLaunch } from '../../../mcp-servers/mcp-host-list-launch'
import { defineMethod, InvalidArgumentError } from '../core'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { targetBot } from './bots-tools-target'

async function syncBotHostMcpRelayBlocks(
  botId: string,
  agent: string,
  disabledIds: readonly string[] | undefined
): Promise<void> {
  if (!disabledIds?.length) {
    botToolRelay.setHostMcpBlocked(botId, [])
    return
  }
  const blocked: string[] = []
  try {
    const { entries } = await mcpServerEntriesForLaunch(agent, 'any', mcpHostListFolder())
    for (const { id, server } of entries) {
      if (!ztcIsHostMcpDisabledForBot(id, server.name, disabledIds)) {
        continue
      }
      blocked.push(`process:${id}`)
      if ('url' in server && server.credential) {
        blocked.push(server.credential)
      }
    }
  } catch {
    for (const id of disabledIds) {
      blocked.push(`process:${id}`)
    }
  }
  botToolRelay.setHostMcpBlocked(botId, blocked)
}

export const BOT_TOOLS_HOST_MCP_METHODS = [
  defineMethod({
    name: 'bots.tools.setHostMcpServers',
    permission: 'workspace',
    params: BotToolsSetHostMcpServers,
    handler: async (params, context) => {
      if (!context.caller || isAgentRpcCaller(context.caller)) {
        throw new InvalidArgumentError('Change which servers a bot gets in Pelago.')
      }
      let changed = false
      const bot = await context.runtime.bots.update(targetBot(params, context).id, (current) => {
        changed = ztcBotHostMcpEnabled(current.hostMcpServers) !== params.enabled
        return { hostMcpServers: params.enabled }
      })
      // A tools change: the bot's running chats relaunch with it on their next turn.
      if (changed) {
        const home = botHomeFolder(bot)
        advanceBotToolsEpoch(home)
        if (!params.enabled) {
          await botToolRelay.revokeHostMcp(bot.id, home)
          await invalidatePelagoDirectMcpForBot(bot.id)
        }
      }
      return { hostMcpServers: ztcBotHostMcpEnabled(bot.hostMcpServers) }
    }
  }),
  defineMethod({
    name: 'bots.tools.setHostMcpServerDisabled',
    permission: 'workspace',
    params: BotToolsSetHostMcpServerDisabled,
    handler: async (params, context) => {
      if (!context.caller || isAgentRpcCaller(context.caller)) {
        throw new InvalidArgumentError('Change which servers a bot gets in Pelago.')
      }
      let changed = false
      const bot = await context.runtime.bots.update(targetBot(params, context).id, (current) => {
        const next = ztcToggleDisabledHostMcpId(
          current.disabledHostMcpIds,
          params.serverId,
          params.disabled
        )
        const prevKey = (current.disabledHostMcpIds ?? []).join('\0')
        const nextKey = (next ?? []).join('\0')
        changed = prevKey !== nextKey
        return { disabledHostMcpIds: next }
      })
      if (changed) {
        advanceBotToolsEpoch(botHomeFolder(bot))
        await syncBotHostMcpRelayBlocks(bot.id, bot.agent, bot.disabledHostMcpIds)
        await invalidatePelagoDirectMcpForBot(bot.id)
      }
      return { disabledHostMcpIds: bot.disabledHostMcpIds ?? [] }
    }
  })
] as const
