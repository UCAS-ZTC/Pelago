// Chats as the app keeps them: rows in a real journal database, read through the same reader the app uses.
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { getStructuredAgentSessionHost, setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { runJournalTransaction } from '../../native-chat/agent-session-journal/database/journal-database'
import { writeJournalDomainCurrentItem } from '../../native-chat/agent-session-journal/journal-domain-current-item'
import { migrateJournalDomainSchema } from '../../native-chat/agent-session-journal/journal-domain-schema'
import { readJournalSqlPoint } from '../../native-chat/agent-session-journal/journal-sql-point-read'
import { journalSqlReads } from '../../native-chat/agent-session-journal/journal-sql-reads'
import { installChatRecordHost } from './chat-record-host'
import Database from '../../sqlite/sync-database'

export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE
export const START = new Date(2026, 11, 1, 9, 0).getTime()
export const OWN_CHAT = '11111111-1111-4111-8111-111111111111'
export const OTHER_CHAT = '22222222-2222-4222-8222-222222222222'
const HOME = 'folder:home'

type Body = AgentJournalRenderItem['body']

/** Writes a chat as it happens; every step takes ten seconds unless `wait` says more. */
export class ChatScript {
  readonly items: AgentJournalRenderItem[] = []
  now = START

  wait(ms: number): this {
    this.now += ms
    return this
  }
  private add(body: object): this {
    const sequence = this.items.length + 1
    this.items.push({
      itemId: `row-${sequence}`,
      revision: 1,
      sequence,
      observedAt: this.now,
      turnScope: { kind: 'thread' },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: bodies as the journal keeps them.
      body: body as Body
    })
    return this.wait(10_000)
  }
  owner(text: string): this {
    return this.add({ kind: 'message', role: 'user', typedBy: { by: 'host' }, blocks: [{ type: 'text', text }] })
  }
  pelago(text: string): this {
    return this.add({ kind: 'message', role: 'user', memorySource: 'Delegation update', blocks: [{ type: 'text', text }] })
  }
  call(name: string, input: object, answer = '', state: 'completed' | 'failed' = 'completed'): this {
    const output = { head: answer, byteLength: Buffer.byteLength(answer), digest: 'd', truncated: false }
    return this.add({ kind: 'tool-call', name, callId: `call-${this.items.length}`, input, state, output })
  }
  says(text: string): this {
    return this.add({ kind: 'message', role: 'assistant', blocks: [{ type: 'text', text }] })
  }
  /** An order done within its turn, with three long looks in between. */
  errand(words: string, file: string, outcome: string): this {
    const look = `RAW-${file} ${'the quick brown fox jumps over the lazy dog. '.repeat(180)}`
    return this.owner(words)
      .call('read_file', { path: 'notes.md' }, look)
      .call('grep', { pattern: 'fox' }, look)
      .call('list_files', { path: '.' }, look)
      .call('write_file', { path: `D:\\work\\${file}`, content: 'x' }, `Created ${file} (1 bytes).`)
      .says(outcome)
  }
}

export function openChats(chats: Readonly<Record<string, ChatScript>>) {
  const db = new Database(':memory:')
  migrateJournalDomainSchema(db)
  const write = (sessionId: string, items: readonly AgentJournalRenderItem[]): void => {
    db.prepare('DELETE FROM journal_chat_state WHERE session_id = ?').run(sessionId)
    db.prepare(
      `INSERT INTO journal_chat_state(session_id,workspace_id,epoch,last_sequence,highest_fence) VALUES(?,?,'epoch',?,1)`
    ).run(sessionId, HOME, items.length)
    runJournalTransaction(db, () => {
      for (const item of items) {
        writeJournalDomainCurrentItem(db, { sessionId, epoch: 'epoch' }, { item, hidden: false, ownerFence: 1 })
      }
    })
  }
  Object.entries(chats).forEach(([id, { items }]) => write(id, items))
  const reads = (sessionId = OWN_CHAT) =>
    journalSqlReads({ point: async (request) => readJournalSqlPoint(db, request) }, sessionId)
  const records = Object.entries(chats).map(([sessionId, { now }]) => ({
    sessionId,
    updatedAt: now,
    conversationName: sessionId === OWN_CHAT ? 'Home' : 'Side chat',
    location: { workspaceId: HOME }
  }))
  const before = getStructuredAgentSessionHost()
  installChatRecordHost()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the record is read through these members only.
  setStructuredAgentSessionHost({
    journalReads: async (id: string) => reads(id),
    deps: {
      store: {
        getConversation: (id: string) => records.find(({ sessionId }) => sessionId === id) ?? null,
        listConversations: () => records,
        getVisibleSessionTabIndex: () => ({ present: false, sessionIds: [] })
      }
    }
  } as never)
  return {
    reads,
    rows: () => db.prepare('SELECT * FROM journal_items ORDER BY session_id, ordinal').all(),
    close: (): void => {
      setStructuredAgentSessionHost(before)
      db.close()
    }
  }
}
