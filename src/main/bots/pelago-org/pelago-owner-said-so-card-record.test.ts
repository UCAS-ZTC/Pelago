// The owner's answer on a card, read back from a real chat record: the card is no message, so a fake record hid for weeks
// that no answer on a card ever counted.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { agentJournalItemKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { claudeProviderHandle } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { SqlAgentSessionJournal } from '../../native-chat/agent-session-journal/journal-sql-store'
import {
  closeTestAgentSessionRecordStores,
  openTestAgentSessionDatabase,
  openTestAgentSessionRecordStore
} from '../../runtime/agent-session/records/agent-session-record-store-test-harness'
import type { AgentSessionRecordStore } from '../../runtime/agent-session/records/agent-session-record-store'
import { checkOwnerSaidSo, type OwnerSaidSoActionRequest } from './pelago-owner-said-so'

const BASE_TIME = 1_800_000_000_000
const WORKSPACE_ID = 'workspace-1'
const CHAT = 'chat-owner-card'
const roots: string[] = []
const journals: SqlAgentSessionJournal[] = []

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

const identity = (uuid: string) => ({ provider: 'claude' as const, sessionId: CHAT, uuid })
const inTurn = (id: string) => ({ kind: 'turn' as const, turnItemId: agentJournalItemKey(identity(id)) })
const turn = (id: string, at: number) => ({
  identity: identity(id),
  observedAt: BASE_TIME + at,
  body: { kind: 'turn', turnId: id, state: 'running', startedAt: BASE_TIME + at },
  turnScope: inTurn(id)
})
const card = (id: string, turnId: string, at: number, other: string) => ({
  identity: identity(id),
  observedAt: BASE_TIME + at,
  body: {
    kind: 'question',
    question: '要留哪几份？',
    options: ['甲', '乙', '丙'].map((name, index) => ({ id: `${index + 1}`, label: `方案-${name}.txt` })),
    freeTextQuestionId: 'q1',
    resolution: {
      state: 'resolved',
      selectedOptionId: 'question-group:x',
      answers: [{ questionId: 'q1', optionIds: [], other }],
      resolvedBy: 'desktop-renderer',
      resolvedAt: BASE_TIME + at + 1
    }
  },
  turnScope: inTurn(turnId)
})

async function chatWith(items: readonly object[]): Promise<SqlAgentSessionJournal> {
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
  await journal.write({
    kind: 'epoch-replace',
    reason: 'legacy_import',
    fence,
    items: items.map((item) => ({ ...item, ownerFence: fence })) as never
  })
  return journal
}

const deleting = (name: string): OwnerSaidSoActionRequest => ({
  boundary: 'lasting_delete',
  actionKind: 'lasting_delete',
  destination: `/shared/${name}`,
  requiredDestinations: [{ primary: `/shared/${name}`, fileName: name, parentDirName: 'shared' }],
  isLastingDelete: true
})
const isFree = async (journal: SqlAgentSessionJournal, turnId: string, name: string): Promise<boolean> =>
  (await checkOwnerSaidSo(
    { sessionId: CHAT, turnId, governancePolicy: 'balanced', actsForOwner: true, request: deleting(name) },
    { readJournal: async () => journal.reads }
  )) !== null

it('finds the answer of this turn, and only of this turn', async () => {
  const journal = await chatWith([
    turn('t1', 0),
    card('card-1', 't1', 1, '留第 2 个，其他的删掉。'),
    turn('t2', 10),
    card('card-2', 't2', 11, '留第 1 个，其他的删掉。')
  ])
  expect(await isFree(journal, 't1', '方案-甲.txt')).toBe(true)
  expect(await isFree(journal, 't1', '方案-乙.txt')).toBe(false)
  expect(await isFree(journal, 't2', '方案-乙.txt')).toBe(true)
  expect(await isFree(journal, 't2', '方案-甲.txt')).toBe(false)
  expect(await isFree(journal, 't3', '方案-甲.txt')).toBe(false)
})
