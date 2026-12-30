// A bot's chats as a read shows them: its base's chats with live status, tabs, read state and seen
// marks laid over them, read fresh on every read.
import type { AgentStatusIpcPayload } from '../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { AgentListVerdict } from '../../shared/agent-status/presentation/agent-list-status'
import type { BotChatFacts } from '../../shared/bots/bot-chat-tree-model'
import type { placeBotChatDispatches } from '../../shared/bots/bot-chat-tree-model'
import type { BotChatFinishedTask } from '../../shared/bots/bot-finished-task-chats'
import type { BotChatRoutineRun } from '../../shared/bots/bot-routine-run-chats'
import type { BotChatBaseChat, BotChatInputs } from './bot-chat-tree-base'
import { chatLive, chatReadUnread, terminalRunChats } from './bot-chat-tree-rows'

/** A worker started in the bot's home runs in a chat there too; it lists once, as the worker row under
 *  the chat that started it, unless workers of its own sit under it. The omitted chats are kept for search. */
export function partitionWorkerChats<T extends { chatId: string }>(
  chats: readonly T[],
  placed: ReturnType<typeof placeBotChatDispatches>,
  rootOf: (sessionId: string) => string
): { shown: T[]; hidden: T[] } {
  const workerChats = new Set(
    placed.flatMap(({ dispatch, chatId }) => {
      const own = dispatch.workerSessionId ? rootOf(dispatch.workerSessionId) : null
      return own && own !== chatId ? [own] : []
    })
  )
  const starters = new Set(placed.map(({ chatId }) => chatId))
  const shown: T[] = []
  const hidden: T[] = []
  for (const chat of chats) {
    if (!workerChats.has(chat.chatId) || starters.has(chat.chatId)) {
      shown.push(chat)
    } else {
      hidden.push(chat)
    }
  }
  return { shown, hidden }
}

/** The base's chats as a read shows them: each with its live status, tab, read state and seen mark,
 *  then the automation runs that have no chat of their own. */
export function overlayBotChats(
  chats: readonly BotChatBaseChat[],
  inputs: BotChatInputs,
  live: {
    rowByPaneKey: ReadonlyMap<string, AgentStatusIpcPayload>
    readVerdicts: Readonly<Record<string, AgentListVerdict>> | undefined
    /** Each chat's tab title, by chat. */
    tabTitles: ReadonlyMap<string, string>
    tabbed: ReadonlySet<string>
    unseen: ReadonlySet<string>
    finishedTasks?: ReadonlyMap<string, BotChatFinishedTask>
    routineRuns?: ReadonlyMap<string, BotChatRoutineRun>
  }
): BotChatFacts[] {
  const shown = chats.filter((chat) => !chat.empty || live.tabbed.has(chat.chatId))
  return [
    ...shown.map((chat): BotChatFacts => {
      const status = live.rowByPaneKey.get(chat.paneKey)
      const finishedTask = live.finishedTasks?.get(chat.chatId)
      const routineRun = live.routineRuns?.get(chat.chatId)
      return {
        chatId: chat.chatId,
        title: chat.home ? chat.title : live.tabTitles.get(chat.chatId) || chat.title,
        origin: chat.origin,
        ...(chat.originLabel ? { originLabel: chat.originLabel } : {}),
        live: chatLive(status),
        ...(chat.liveSessionId ? { liveSessionId: chat.liveSessionId } : {}),
        lastActiveAt: chat.lastActiveAt,
        // The desktop window's read verdict, so the phone shows what it shows; a desktop re-reads against its own acks.
        unread: chatReadUnread(live.readVerdicts?.[chat.paneKey]),
        ...(status?.state === 'done' && status.stateStartedAt
          ? { turnDone: { paneKey: chat.paneKey, at: status.stateStartedAt } }
          : {}),
        closed: chat.closed,
        ...(chat.closed ? { closedAt: chat.lastActiveAt } : {}),
        ...(chat.preview ? { preview: chat.preview } : {}),
        tab: live.tabbed.has(chat.chatId),
        ...(live.unseen.has(chat.chatId) ? { unseen: true } : {}),
        ...(finishedTask ? { finishedTask } : {}),
        ...(routineRun ? { routineRun } : {})
      }
    }),
    ...terminalRunChats(inputs.runs, inputs.automationById, live.rowByPaneKey)
  ]
}
