// Reads the record of chats from the host that keeps them. Opening a chat to read it starts no agent.
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  clearedInto,
  readAgentSessionRecordStore
} from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { readChatRecord, type ChatRecordSource } from './chat-record-read'
import { setChatRecordReader } from './chat-record-tool'
import type { ChatRecordItem } from './chat-turns'

async function itemsOf(sessionId: string): Promise<ChatRecordItem[]> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    throw new Error('The record of this chat cannot be read here.')
  }
  const reads = await host.journalReads(sessionId)
  const items: ChatRecordItem[] = []
  await reads.visitItems({ kinds: ['message', 'tool-call', 'status'] }, (_id, _sequence, _body, _attribution, item) => {
    items.push(item)
  })
  return items
}

export const installChatRecordHost = (): void =>
  setChatRecordReader((path, sessionId, mayRead) => readChatRecord(path, hostChatRecordSource(sessionId, mayRead)))

function hostChatRecordSource(
  sessionId: string,
  mayRead?: (targetSessionId: string) => boolean
): ChatRecordSource {
  const store = mayRead ? readAgentSessionRecordStore() : null
  const home = store?.getRecord(sessionId)?.location.workspaceId
  const others = (): { sessionId: string; title: string | null; wentOnIn: string | null }[] =>
    !store || !home
      ? []
      : store
          .listRecords()
          .filter(
            (record) =>
              record.sessionId !== sessionId &&
              record.location.workspaceId === home &&
              isOrcaSessionId(record.sessionId) &&
              mayRead!(record.sessionId)
          )
          .toSorted((a, b) => b.updatedAt - a.updatedAt)
          .map((record) => ({
            sessionId: record.sessionId,
            title: record.conversationName ?? null,
            wentOnIn: clearedInto(record)
          }))
  return {
    sessionId,
    itemsOf,
    otherChats: others,
    chatNamed: (id) => {
      const named = id.length === sessionId.length ? null : sessionId.startsWith(id)
      if (id === sessionId || named) {
        return { sessionId, title: null, wentOnIn: null }
      }
      const found = others().filter((chat) => chat.sessionId.startsWith(id))
      return found.length === 1 ? found[0]! : null
    }
  }
}
