// What a turn adds about Pelago's own tools. Its engine has started by then, so it is known whether this very chat has
// them, whatever the message was written for. It goes ahead of the message, which every engine hands to the model:
// Antigravity keeps the instructions a chat began with, so an old chat can only be told here.
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { isToolEntranceEnabledCached } from '../../bots/ztc-shared/pelago-calls-tools'
import type { ZtcSharedBotTurnContext } from '../../bots/ztc-shared/ztc-shared-turn-context'
import type { StructuredAgentSessionTurnContextPlan as TurnPlan } from '../../native-chat/agent-session-wire/structured-agent-session-turn-context'
import { chatHasToolEntrance } from './tool-entrance-chats'
import { toolsNamedIn, toolWayNote } from './tool-entrance-instructions'
import type { ToolNews } from './tool-entrance-runtime'

type Ports = {
  news: (sessionId: string, isNewChat: boolean) => Promise<ToolNews | null>
  /** The chat's tools outside its list; null for a chat of no employee on an engine with the entrance. */
  toolsBesideList: (sessionId: string) => Promise<ReadonlySet<string> | null>
}

const textOf = (message: AgentJournalMessageItem): string =>
  message.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')

async function wayNote(
  ports: Ports,
  sessionId: string,
  message: AgentJournalMessageItem
): Promise<string | null> {
  const named = toolsNamedIn(textOf(message))
  const beside = named.length > 0 ? await ports.toolsBesideList(sessionId) : null
  // Switched off, the entrance turns every call away, also in a chat that has it.
  const hasTools = isToolEntranceEnabledCached() && chatHasToolEntrance(sessionId)
  return beside ? toolWayNote(named, hasTools, beside) : null
}

export function withToolEntranceTurnContext(
  base: ZtcSharedBotTurnContext,
  ports: Ports
): ZtcSharedBotTurnContext {
  const withTools = async (
    sessionId: string,
    message: AgentJournalMessageItem,
    plan: TurnPlan | null
  ): Promise<TurnPlan | null> => {
    // What cannot be read is told with the next turn; the message itself must go out.
    const [news, way] = await Promise.all([
      ports.news(sessionId, false).catch(() => null),
      wayNote(ports, sessionId, message).catch(() => null)
    ])
    const text = [plan?.text, news?.text, way].filter(Boolean).join('\n\n')
    return news || way
      ? {
          ...plan,
          text,
          given: (receipt) => {
            plan?.given(receipt)
            void news?.told().catch((error: unknown) => console.warn('[tool-entrance] not noted', error))
          }
        }
      : plan
  }
  return {
    ...base,
    launched: (sessionId, ...rest) => {
      base.launched(sessionId, ...rest)
      const [, , , delivered] = rest
      if (delivered) {
        void ports.news(sessionId, true).catch(() => null)
      }
    },
    plan: async (sessionId, message, held, clientMessageId) =>
      withTools(sessionId, message, await base.plan(sessionId, message, held, clientMessageId)),
    launchUpdate: async (sessionId, message, held) =>
      withTools(sessionId, message, (await base.launchUpdate?.(sessionId, message, held)) ?? null)
  }
}
