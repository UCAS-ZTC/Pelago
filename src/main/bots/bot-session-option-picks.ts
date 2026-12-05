// A model or option picked in one of a bot's own conversations belongs to that bot, not to the owner's chats.
import { botLaunchWithPicks } from '../../shared/bots/bot-launch'
import { BOT_AGENTS, type BotAgent } from '../../shared/bots/bot-record-schemas'
import type { NativeChatSessionOptionSettingsMutation } from '../../shared/native-chat/input/native-chat-session-options'
import type { BotController } from './bot-controller'
import { botOfSession } from './bot-session-tabs'

type SessionLookup = Parameters<typeof botOfSession>[2]

const BOT_AGENT_SET = new Set<string>(BOT_AGENTS)

/**
 * Intercepts option picks made inside a bot's sessions so they never leak into the owner's global
 * chat defaults. Only Home Chat picks update that bot's saved per-agent launch; temporary picks in
 * side chats, delegations, look-around runs, or automations stay scoped to that session.
 */
export async function keepSessionPicksOnBot(
  bots: Pick<BotController, 'enabled' | 'list' | 'update'>,
  mutation: NativeChatSessionOptionSettingsMutation,
  host?: SessionLookup
): Promise<boolean> {
  if (mutation.type !== 'apply-picks' || !mutation.sessionId || !bots.enabled()) {
    return false
  }
  const bot = botOfSession(bots, mutation.sessionId, host)
  if (!bot) {
    return false
  }
  if (mutation.sessionId !== bot.chatSessionId || !BOT_AGENT_SET.has(mutation.agent)) {
    return true
  }
  const pickedAgent = mutation.agent as BotAgent
  const baseLaunch = bot.agent === pickedAgent ? bot.launch : bot.launchByAgent?.[pickedAgent]
  const nextLaunch = botLaunchWithPicks(baseLaunch, mutation.picks)
  if (sameLaunch(nextLaunch, baseLaunch)) {
    return true
  }
  await bots
    .update(bot.id, (current) => {
      if (current.agent === pickedAgent) {
        return { launch: botLaunchWithPicks(current.launch, mutation.picks) ?? null }
      }
      const prevForAgent = current.launchByAgent?.[pickedAgent]
      return {
        launchByAgent: {
          [pickedAgent]: botLaunchWithPicks(prevForAgent, mutation.picks) ?? null
        }
      }
    })
    .catch((error: unknown) => {
      console.warn("[bots] could not keep a chat's model pick on its bot", error)
    })
  return true
}

function sameLaunch(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}
