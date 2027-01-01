// `pelago bot tools connect <name>` for a tool of this computer's list, on every engine: it is tried again, and when it
// needs the owner (a sign-in, a key, a program to open) they get a line with a button in the employee's chat.
import type { Bot } from '../../../../shared/bot-types'
import type { BotToolBrought } from '../../../../shared/bot-tools'
import { ztcBotHostMcpEnabled } from '../../../../shared/ztc-bot-host-mcp-default'
import { botHomeFolder } from '../../../bots/bot-home'
import { advanceBotToolsEpoch } from '../../../bots/bot-tools-revision'
import { companyToolStates } from '../../../bots/pelago-company-tools/pelago-company-tool-state'
import { titleOfToolEntry } from '../../../bots/pelago-company-tools/pelago-company-tool-title'
import { listedToolServers } from '../../../bots/pelago-company-tools/pelago-company-tool-use'
import { tryInBackground } from '../../../bots/pelago-company-tools/pelago-company-tool-watch'
import { tellChatAboutTool } from '../../../bots/pelago-company-tools/pelago-tool-chat-notice'
import { mcpHostListFolder } from '../../../mcp-servers/mcp-host-list-folder'
import { mcpServerEntriesForLaunch } from '../../../mcp-servers/mcp-host-list-launch'

const WAIT_MS = 20_000

/** Null when the employee has no such tool from this computer's list. */
export async function bringHostTool(
  bot: Bot,
  name: string,
  sessionId: string | undefined
): Promise<{ authorizationUrl: null; brought: BotToolBrought } | null> {
  if (!ztcBotHostMcpEnabled(bot.hostMcpServers)) {
    return null
  }
  const folder = mcpHostListFolder()
  const [{ entries }, all] = await Promise.all([
    mcpServerEntriesForLaunch(bot.agent, { botId: bot.id }, folder, undefined, bot.disabledHostMcpIds),
    listedToolServers(folder)
  ])
  const titles = new Map(all.map((entry) => [entry.server.name, titleOfToolEntry(entry)]))
  if ((await listedToolServers(botHomeFolder(bot))).some((own) => own.server.name === name)) {
    // The employee's own tool of that name wins over the computer's.
    return null
  }
  const wanted = name.trim().toLowerCase()
  const found = entries.find(
    ({ server }) => server.name.toLowerCase() === wanted || titles.get(server.name)?.toLowerCase() === wanted
  )
  if (!found?.id) {
    return null
  }
  const { id, server } = found
  const tool = { kind: 'tool_server' as const, id }
  const trying = tryInBackground(id, folder, undefined, true)
  await Promise.race([trying, new Promise((resolve) => setTimeout(resolve, WAIT_MS).unref())])
  const [known] = await companyToolStates().reachOf([tool])
  if (!known) {
    return null
  }
  const { okAt, isLeftAlone: _left, ...reach } = known
  if (reach.state === 'works') {
    // A chat of another engine that began without it takes it in with its next turn.
    advanceBotToolsEpoch(folder)
  } else if (sessionId) {
    const title = titles.get(server.name) ?? server.name
    await tellChatAboutTool({ sessionId, botId: bot.id }, { name: server.name, title, serverId: id, reach, okAt })
  }
  return {
    authorizationUrl: null,
    brought: { name: server.name, reach, told: sessionId !== undefined && reach.state !== 'works' }
  }
}
