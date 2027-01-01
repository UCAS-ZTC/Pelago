// A chat record as the host really keeps it, in a database of its own, for the rules that read the owner's words.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import { agentJournalItemKey, agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { claudeProviderHandle } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { SqlAgentSessionJournal } from '../../native-chat/agent-session-journal/journal-sql-store'
import {
  closeTestAgentSessionRecordStores,
  openTestAgentSessionDatabase,
  openTestAgentSessionRecordStore
} from '../../runtime/agent-session/records/agent-session-record-store-test-harness'
import type { AgentSessionRecordStore } from '../../runtime/agent-session/records/agent-session-record-store'
import { agentSessionSendBodyFingerprint } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'

export const BASE_TIME = 1_800_000_000_000
const WORKSPACE_ID = 'workspace-1'
export const CHAT = 'chat-owner-card'
const roots: string[] = []
const journals: SqlAgentSessionJournal[] = []
const fences = new WeakMap<SqlAgentSessionJournal, number>()

afterEach(async () => {
  await Promise.allSettled(journals.splice(0).map((journal) => journal.close()))
  await closeTestAgentSessionRecordStores()
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

async function createLiveRecord(
  store: AgentSessionRecordStore,
  sessionId: string,
  operationSuffix = '1'
) {
  const reserved = await store.reserveOwner({
    sessionId,
    location: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: WORKSPACE_ID,
      workspaceKind: 'git-worktree'
    },
    provider: 'claude',
    accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: '/home/dev/.claude' },
    expectedFence: null,
    spawnToken: `spawn-${operationSuffix}`,
    claimKeyId: 'key-1',
    handoffOperationId: null,
    probe: { outcome: 'reservation-unused' },
    operation: {
      callerKey: 'client-1',
      operationId: `${BASE_TIME}-${operationSuffix.repeat(32)}`,
      fingerprint: `fp-${operationSuffix}`
    },
    now: BASE_TIME
  })
  const fence = reserved.record.lease.runtimeFence
  await store.commitProcessIdentity({
    sessionId,
    fence,
    process: {
      hostId: 'local',
      pid: 4001,
      processStartTimeMs: BASE_TIME,
      spawnToken: `spawn-${operationSuffix}`
    },
    now: BASE_TIME
  })
  return store.proveOwner({
    sessionId,
    fence,
    link: {
      linkId: `link-${operationSuffix}`,
      handle: claudeProviderHandle(`provider-${operationSuffix}`, null),
      origin: 'created',
      mintedAtFence: fence,
      observedAt: BASE_TIME
    },
    now: BASE_TIME
  })
}

export const identity = (uuid: string) => ({ provider: 'claude' as const, sessionId: CHAT, uuid })
export const inTurn = (id: string) => ({ kind: 'turn' as const, turnItemId: agentJournalItemKey(identity(id)) })
export const turn = (id: string, at: number) => ({
  identity: identity(id),
  observedAt: BASE_TIME + at,
  body: { kind: 'turn', turnId: id, state: 'running', startedAt: BASE_TIME + at },
  turnScope: inTurn(id)
})
/** What the employee says in a turn that came to its end. */
export const reply = (id: string, turnId: string, at: number, text: string, more: object = {}) => ({
  identity: identity(id),
  observedAt: BASE_TIME + at,
  body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text }], ...more },
  turnScope: inTurn(turnId)
})
export const endedTurn = (id: string, at: number, more: object = {}) => {
  const running = turn(id, at)
  return { ...running, body: { ...running.body, state: 'completed', outcome: 'success', completedAt: BASE_TIME + at + 5, ...more } }
}

/** Sent through the chat's own door, as the window does it: the send, its row, and the turn it opens. */
export async function send(
  journal: SqlAgentSessionJournal,
  message: { id: string; text: string; opens?: string; into?: string; body?: object; source?: 'user' | 'agent' }
): Promise<void> {
  const fence = fences.get(journal)!
  const body = {
    kind: 'message' as const,
    role: 'user' as const,
    blocks: [{ type: 'text' as const, text: message.text }],
    typedBy: { by: 'host' as const },
    ...message.body
  }
  await journal.write({
    kind: 'submission',
    input: {
      clientMessageId: message.id,
      body,
      payloadFingerprint: agentSessionSendBodyFingerprint(CHAT, body),
      fence,
      origin: 'client',
      source: { kind: message.source ?? 'user' } as never,
      handoverRecorded: true
    }
  })
  if (message.into) {
    await journal.write({
      kind: 'dispatch',
      input: { clientMessageId: message.id, fence, state: 'pending', turnScope: inTurn(message.into) }
    })
  }
  await journal.write({ kind: 'dispatch', input: { clientMessageId: message.id, fence, state: 'accepted', providerIdentity: null } })
  if (message.opens) {
    await journal.write({
      kind: 'item',
      identity: identity(message.opens),
      body: {
        kind: 'turn', turnId: message.opens, state: 'running', startedAt: BASE_TIME, userItemId: agentJournalSubmissionKey(message.id)
      } as never,
      options: { fence, observedAt: BASE_TIME, turnScope: inTurn(message.opens) } as never
    })
  }
}

export async function chatWith(items: readonly object[]): Promise<SqlAgentSessionJournal> {
  const root = await mkdtemp(join(tmpdir(), 'pelago-card-record-'))
  roots.push(root)
  const store = await openTestAgentSessionRecordStore(root)
  const record = await createLiveRecord(store, CHAT)
  const journal = await SqlAgentSessionJournal.open({
    database: await openTestAgentSessionDatabase(root),
    identity: {
      sessionId: CHAT,
      workspaceId: WORKSPACE_ID,
      hostId: 'local',
      agent: 'claude',
      providerHandle: claudeProviderHandle('provider-1', null)
    },
    now: () => BASE_TIME
  })
  journals.push(journal)
  const fence = record.lease.runtimeFence
  fences.set(journal, fence)
  await journal.write({
    kind: 'epoch-replace',
    reason: 'legacy_import',
    fence,
    items: items.map((item) => ({ ...item, ownerFence: fence })) as never
  })
  return journal
}

