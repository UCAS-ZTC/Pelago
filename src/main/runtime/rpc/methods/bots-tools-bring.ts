// `pelago bot tools connect <name>` for a tool of this computer's list, on every engine: it is tried again, and when it
// needs the owner (a sign-in, a key, a program to open) they get a line with a button in the employee's chat.
import type { Bot } from '../../../../shared/bot-types'
import type { BotToolBrought } from '../../../../shared/bot-tools'
import { ztcBotHostMcpEnabled } from '../../../../shared/ztc-bot-host-mcp-default'
import { botHomeFolder } from '../../../bots/bot-home'
import { advanceBotToolsEpoch } from '../../../bots/bot-tools-revision'
import {
  companyToolStates,
  type CompanyToolRef
} from '../../../bots/pelago-company-tools/pelago-company-tool-state'
import { titleOfToolEntry } from '../../../bots/pelago-company-tools/pelago-company-tool-title'
import { listedToolServers } from '../../../bots/pelago-company-tools/pelago-company-tool-use'
import { tryInBackground } from '../../../bots/pelago-company-tools/pelago-company-tool-watch'
import { tellChatAboutTool } from '../../../bots/pelago-company-tools/pelago-tool-chat-notice'
import { readChatTurn } from '../../../bots/pelago-org/pelago-delegation-chat-turn'
import { isRunningScheduledTask } from '../../../bots/pelago-org/pelago-unattended-work'
import type { sendWorkMessageToBot } from '../../../bots/pelago-org/pelago-work-message'
import { slowStarterIds, startSlowStarter } from '../../../mcp-servers/mcp-slow-starters'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { mcpHostListFolder } from '../../../mcp-servers/mcp-host-list-folder'
import { mcpServerEntriesForLaunch } from '../../../mcp-servers/mcp-host-list-launch'

const WAIT_MS = 20_000

export type BringPorts = {
  runtime?: OrcaRuntimeService
  waitMs?: number
  send?: typeof sendWorkMessageToBot
}

/** Whether the turn that asks, which began at `startedAt`, has to do without it: it is not ready, or was not then. */
async function missedTurn(tool: CompanyToolRef, startedAt: number | null): Promise<boolean> {
  const states = companyToolStates()
  if ((await states.reachOf([tool]))[0]?.state === 'starting') {
    return true
  }
  return startedAt !== null && states.wasStartingSince(tool, startedAt)
}

const tries = new Map<string, Promise<boolean>>()

/** Whoever asks meanwhile waits for the same try: two starts of `npx` at once can break the package they fetch. */
function tryOnce(key: string, start: () => Promise<boolean>): Promise<boolean> {
  const running = tries.get(key) ?? start().finally(() => tries.delete(key))
  tries.set(key, running)
  return running
}

/** Null when the employee has no such tool from this computer's list. */
export async function bringHostTool(
  bot: Bot,
  name: string,
  sessionId: string | undefined,
  { runtime, waitMs = WAIT_MS, send }: BringPorts = {}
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
  // Pelago Direct takes it in while the turn runs, and a scheduled run has no next turn.
  const mayGoOn =
    runtime !== undefined && sessionId !== undefined && bot.agent !== 'pelago-direct' &&
    !isRunningScheduledTask(runtime, sessionId)
  const askedAt = Date.now()
  const startedAt = mayGoOn ? ((await readChatTurn(sessionId))?.startedAt ?? null) : null
  const isMissed = mayGoOn && (await missedTurn(tool, startedAt))
  // One that starts slowly is kept running for the turn to come; a try alone would end it again.
  const isSlow = async (): Promise<boolean> => (await slowStarterIds([found])).has(id)
  const trying = tryOnce(`${folder}\0${id}`, async () => {
    if (await isSlow()) {
      return startSlowStarter(id, server, folder)
    }
    const isThere = await tryInBackground(id, folder, undefined, true)
    return isThere && (await isSlow()) ? startSlowStarter(id, server, folder) : isThere
  })
  await Promise.race([trying, new Promise((resolve) => setTimeout(resolve, waitMs).unref())])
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
  const isToldWhenReady = mayGoOn && (reach.state === 'starting' || (isMissed && reach.state === 'works'))
  if (isToldWhenReady) {
    // Loaded when used: writing to a chat reaches back into the modules that launch one.
    const { goOnWhenToolStarted } = await import('../../../bots/pelago-company-tools/pelago-tool-start-follow-up')
    const started = trying.then((isThere) => {
      advanceBotToolsEpoch(folder)
      return isThere
    })
    void goOnWhenToolStarted(
      {
        runtime,
        botId: bot.id,
        sessionId,
        tool: { id, name: server.name, title: titles.get(server.name) ?? server.name },
        since: startedAt ?? askedAt
      },
      started,
      send
    )
  }
  return {
    authorizationUrl: null,
    brought: {
      name: server.name,
      reach,
      told: sessionId !== undefined && reach.state !== 'works',
      ...(isToldWhenReady ? { isToldWhenReady: true as const } : {})
    }
  }
}
