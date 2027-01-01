// Where a message to a colleague belongs: both work on the same order, and the colleague does their part in a chat of
// its own. Their own chat knows nothing of it. "60 people now, not 40", sent there, was answered with "I have no such
// notice", and the two agreed to keep the old number.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { sameChat, wholeOrderOf } from './pelago-order-change'
import type { PelagoOrgRemote } from './pelago-org-ops'

const isIn = (sessionId: string | null, chat: string): sessionId is string =>
  sessionId !== null && sameChat(sessionId) === chat

/** The chat in which `colleagueId` has to do with what `senderSessionId` is at work on; null when there is none, or
 *  when it is their own chat anyway. */
export async function taskChatOfColleague(
  store: PelagoOrgRemote,
  sender: { botId: string; sessionId: string },
  colleague: { id: string; chatSessionId?: string | null }
): Promise<string | null> {
  const here = sameChat(sender.sessionId)
  const own = await store.findActiveDelegationBySession(here)
  // A manager writes from the chat that handed the work out.
  const starts = own
    ? [own]
    : (await store.listDelegations({ botId: sender.botId, activeOnly: true, limit: 50 })).filter(
        ({ issuerSessionId }) => isIn(issuerSessionId, here)
      )
  const seen = new Map<string, PelagoDelegationRecord>()
  for (const start of starts) {
    if (!seen.has(start.delegationId)) {
      for (const task of (await wholeOrderOf(store, start)).tasks) {
        seen.set(task.delegationId, task)
      }
    }
  }
  const chats = [...seen.values()]
    .filter(({ status }) => status !== 'accepted' && status !== 'canceled')
    .toSorted((a, b) => Number(a.status === 'submitted') - Number(b.status === 'submitted') || b.createdAt - a.createdAt)
    .flatMap(({ assigneeBotId, assigneeSessionId, issuerBotId, issuerSessionId }) =>
      assigneeBotId === colleague.id
        ? [assigneeSessionId]
        : issuerBotId === colleague.id
          ? [issuerSessionId]
          : []
    )
  const chat = chats.find((sessionId) => sessionId !== null && sameChat(sessionId) !== here) ?? null
  return chat && colleague.chatSessionId && isIn(chat, sameChat(colleague.chatSessionId)) ? null : chat
}
