// Something a chat was told when its agent started and that may change while it runs, on the engines that keep their
// instructions: each turn says what is different from what this agent was last told. Pelago Direct builds its
// instructions anew for every turn and needs nothing here.
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type { StructuredAgentSessionTurnContextPlan as TurnPlan } from '../../native-chat/agent-session-wire/structured-agent-session-turn-context'
import type { ZtcSharedBotTurnContext } from './ztc-shared-turn-context'

export type ToldChat = { provider: string; sessionId: string }

export function withToldTurnContext<T>(
  base: ZtcSharedBotTurnContext,
  what: {
    /** What holds for the employee now; null when it has none of it. */
    read: (botId: string) => Promise<T | null>
    /** Null: nothing worth a word changed. */
    news: (before: T, now: T, chat: ToldChat) => string | null
  }
): ZtcSharedBotTurnContext {
  const told = new BoundedMap<string, { botId: string; provider: string; held: Promise<T | null> }>({
    maxEntries: 500
  })
  const withNews = async (sessionId: string, plan: TurnPlan | null): Promise<TurnPlan | null> => {
    const chat = told.get(sessionId)
    if (!chat) {
      return plan
    }
    // What cannot be read is told with a later turn; the message itself must go out.
    const [before, now] = [await chat.held, await what.read(chat.botId).catch(() => null)]
    if (!now) {
      return plan
    }
    const news = before && what.news(before, now, { provider: chat.provider, sessionId })
    const remember = (): void => {
      if (told.get(sessionId) === chat) {
        told.set(sessionId, { ...chat, held: Promise.resolve(now) })
      }
    }
    if (!news) {
      remember()
      return plan
    }
    return {
      ...plan,
      text: [plan?.text, news].filter(Boolean).join('\n\n'),
      given: (receipt) => {
        plan?.given(receipt)
        remember()
      }
    }
  }
  return {
    ...base,
    launched: (sessionId, botId, ...rest) => {
      base.launched(sessionId, botId, ...rest)
      const provider = rest.at(-1)
      const known = told.get(sessionId)
      if (typeof provider === 'string' && provider !== 'pelago-direct') {
        // The same engine started again goes on with the conversation, and with what was said in it.
        const goesOn = known?.botId === botId && known.provider === provider
        told.set(sessionId, {
          botId,
          provider,
          held: goesOn ? known.held : what.read(botId).catch(() => null)
        })
      } else {
        told.delete(sessionId)
      }
    },
    plan: async (sessionId, message, held, clientMessageId) =>
      withNews(sessionId, await base.plan(sessionId, message, held, clientMessageId)),
    launchUpdate: async (sessionId, message, held) =>
      withNews(sessionId, (await base.launchUpdate?.(sessionId, message, held)) ?? null)
  }
}
