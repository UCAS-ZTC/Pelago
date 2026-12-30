// Pure row-projection helpers for `bots.chats` and `bot list` chat summaries.
import type { AgentSessionConversationView } from '../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import type { BotRosterEntry } from '../../../../shared/bot-roster'
import type { BotChatRow } from '../../../../shared/bots/bot-chat-row'
import { isOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import { clearedInto } from '../../orchestration/addressing/session-lineage/structured-session-lineage'

/** `bot list`'s count of a bot's chats, naming the asking one when it is among them. */
export function botChatsSummary(
  chats: readonly BotChatRow[]
): NonNullable<BotRosterEntry['chats']> {
  const self = chats.find((chat) => chat.self)
  return {
    count: chats.length,
    home: chats.some((chat) => chat.home),
    ...(self ? { current: { home: self.home, title: self.title } } : {})
  }
}

/** No turn and no provider session: older chats with history predate `lastTurn` but have a session. */
export function botChatRecordEmpty(record: AgentSessionConversationView): boolean {
  return (
    !record.lastTurn &&
    record.providerHandleChain.length === 0 &&
    !record.conversationName &&
    !record.forkedFrom
  )
}

/** A record's row as the bot's chat list shows it, listed by its lineage's root; null for a record
 *  that is not an Orca chat or was cleared into a successor. Whether it takes mail is the caller's. */
export function botChatRecordRow(
  record: AgentSessionConversationView,
  rootOf: (id: string) => string,
  homeRoot: string | null
): Omit<BotChatRow, 'self' | 'closed'> | null {
  if (!isOrcaSessionId(record.sessionId) || clearedInto(record) !== null) {
    return null
  }
  const id = rootOf(record.sessionId)
  const turn = record.lastTurn
  return {
    id,
    title: record.conversationName ?? null,
    lastActivityAt: turn?.at ?? record.updatedAt,
    lastAsked: turn?.prompt ?? null,
    lastSaid: turn?.reply ?? null,
    home: id === homeRoot
  }
}
