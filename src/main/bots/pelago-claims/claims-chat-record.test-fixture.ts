// Real chat records for the tests here: a journal in a real database, read through the host as the app reads it.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentJournalItemKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { claudeProviderHandle } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { SqlAgentSessionJournal } from '../../native-chat/agent-session-journal/journal-sql-store'
import {
  closeTestAgentSessionRecordStores,
  openTestAgentSessionDatabase,
  openTestAgentSessionRecordStore
} from '../../runtime/agent-session/records/agent-session-record-store-test-harness'

const WORKSPACE_ID = 'workspace-1'

export type ChatRow =
  | { says: string }
  | { calls: string; input?: object; state?: 'running' | 'completed' | 'failed'; answer?: string }
  | { patches: string }

const bounded = (text: string) => ({ head: text, byteLength: Buffer.byteLength(text), digest: 'd', truncated: false })

const bodyOf = (row: ChatRow): object =>
  'says' in row
    ? { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: row.says }] }
    : 'patches' in row
      ? { kind: 'diff', path: row.patches, patch: bounded('@@') }
      : {
          kind: 'tool-call',
          callId: 'call-1',
          name: row.calls,
          input: row.input ?? {},
          state: row.state ?? 'completed',
          ...(row.answer === undefined ? {} : { output: bounded(row.answer) })
        }

/** `write` replaces what the chat holds. */
export async function openChatRecords() {
  const root = await mkdtemp(join(tmpdir(), 'pelago-claims-record-'))
  const store = await openTestAgentSessionRecordStore(root)
  const chats = new Map<string, { journal: SqlAgentSessionJournal; fence: number }>()

  async function open(sessionId: string, now: number) {
    const mark = String(chats.size + 1)
    const reserved = await store.reserveOwner({
      sessionId,
      location: { executionHostId: 'local', wslDistro: null, workspaceId: WORKSPACE_ID, workspaceKind: 'git-worktree' },
      provider: 'claude',
      accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: '/home/dev/.claude' },
      expectedFence: null,
      spawnToken: `spawn-${mark}`,
      claimKeyId: 'key-1',
      handoffOperationId: null,
      probe: { outcome: 'reservation-unused' },
      operation: { callerKey: 'client-1', operationId: `${now}-${mark.padStart(32, '0')}`, fingerprint: `fp-${mark}` },
      now
    })
    const fence = reserved.record.lease.runtimeFence
    const handle = claudeProviderHandle(`provider-${mark}`, null)
    await store.commitProcessIdentity({
      sessionId,
      fence,
      process: { hostId: 'local', pid: 4_000 + chats.size, processStartTimeMs: now, spawnToken: `spawn-${mark}` },
      now
    })
    await store.proveOwner({
      sessionId,
      fence,
      link: { linkId: `link-${mark}`, handle, origin: 'created', mintedAtFence: fence, observedAt: now },
      now
    })
    const journal = await SqlAgentSessionJournal.open({
      database: await openTestAgentSessionDatabase(root),
      identity: { sessionId, workspaceId: WORKSPACE_ID, hostId: 'local', agent: 'claude', providerHandle: handle },
      now: () => now
    })
    const chat = { journal, fence }
    chats.set(sessionId, chat)
    return chat
  }

  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the check reads only the journal of a chat.
  setStructuredAgentSessionHost({
    journalReads: async (sessionId: string) => {
      const chat = chats.get(sessionId)
      if (!chat) {
        throw new Error('no such chat')
      }
      return chat.journal.reads
    }
  } as never)

  return {
    async write(sessionId: string, rows: readonly ChatRow[], at = Date.now()): Promise<void> {
      const { journal, fence } = chats.get(sessionId) ?? (await open(sessionId, at))
      const identity = (uuid: string) => ({ provider: 'claude' as const, sessionId, uuid })
      const turnScope = { kind: 'turn' as const, turnItemId: agentJournalItemKey(identity('t1')) }
      const items = [
        { identity: identity('t1'), body: { kind: 'turn', turnId: 't1', state: 'running', startedAt: at } },
        ...rows.map((row, index) => ({ identity: identity(`row-${index}`), body: bodyOf(row) }))
      ]
      await journal.write({
        kind: 'epoch-replace',
        reason: 'legacy_import',
        fence,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: rows as the journal keeps them.
        items: items.map((item) => ({ ...item, observedAt: at, turnScope, ownerFence: fence })) as never
      })
    },
    /** Whole turns one after the other, each opened by the first of what was said to the employee; the rest came into it. */
    async writeTurns(sessionId: string, turns: readonly { id: string; told: readonly { text: string; source?: string }[]; rows: readonly ChatRow[]; at: number }[]): Promise<void> {
      const { journal, fence } = chats.get(sessionId) ?? (await open(sessionId, Date.now()))
      const identity = (uuid: string) => ({ provider: 'claude' as const, sessionId, uuid })
      const items = turns.flatMap(({ id, told, rows, at }) => {
        const turnItemId = agentJournalItemKey(identity(id))
        const inTurn = { kind: 'turn' as const, turnItemId }
        const messages = told.map(({ text, source }, index) => ({
          identity: identity(`${id}-told-${index}`),
          body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }], ...(source ? { memorySource: source } : { typedBy: { by: 'host' } }) },
          turnScope: index === 0 ? { kind: 'thread' as const } : inTurn,
          observedAt: at
        }))
        const turn = {
          identity: identity(id),
          body: { kind: 'turn', turnId: id, state: 'completed', outcome: 'success', startedAt: at, completedAt: at, userItemId: agentJournalItemKey(identity(`${id}-told-0`)) },
          turnScope: inTurn,
          observedAt: at
        }
        return [messages[0]!, turn, ...messages.slice(1), ...rows.map((row, index) => ({ identity: identity(`${id}-row-${index}`), body: bodyOf(row), turnScope: inTurn, observedAt: at }))]
      })
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: rows as the journal keeps them.
      await journal.write({ kind: 'epoch-replace', reason: 'legacy_import', fence, items: items.map((item) => ({ ...item, ownerFence: fence })) as never })
    },
    async close(): Promise<void> {
      setStructuredAgentSessionHost(null)
      await Promise.allSettled([...chats.values()].map(({ journal }) => journal.close()))
      await closeTestAgentSessionRecordStores()
      await rm(root, { recursive: true, force: true })
    }
  }
}

export type ChatRecords = Awaited<ReturnType<typeof openChatRecords>>
