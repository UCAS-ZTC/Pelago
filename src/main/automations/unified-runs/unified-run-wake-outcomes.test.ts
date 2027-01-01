// Every trigger that had woken one chat took the result of that chat's newest turn, so "73 completed" jumped by dozens
// with each answer. Read here from the real chat tables, one turn per trigger.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { codexProviderHandle } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionSendBodyFingerprint } from '../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { PelagoOrgStore } from '../../bots/pelago-org/pelago-org-store'
import { executeZtcEventRoute } from '../../bots/ztc-events/ztc-event-route-runner'
import { ZtcEventsStore } from '../../bots/ztc-events/ztc-events-store'
import { codexTurnLifecycleIdentity } from '../../codex/structured/journal/codex-structured-journal-translation-turns'
import { ensureAgentSessionAttachmentClaimTables } from '../../native-chat/agent-session-attachments/agent-session-attachment-claims'
import { applyJournalDomainDispatch } from '../../native-chat/agent-session-journal/journal-domain-dispatch'
import { applyJournalDomainItem } from '../../native-chat/agent-session-journal/journal-domain-item'
import {
  readJournalDomainOperationWindow,
  type JournalOperationWindowAnchors
} from '../../native-chat/agent-session-journal/journal-domain-operation-window'
import { migrateJournalDomainSchema } from '../../native-chat/agent-session-journal/journal-domain-schema'
import { applyJournalDomainSubmission } from '../../native-chat/agent-session-journal/journal-domain-submission-admission'
import { JournalSqlScope } from '../../native-chat/agent-session-journal/journal-sql-scope'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import Database from '../../sqlite/sync-database'
import { queryBriefingRecentRuns } from './unified-run-briefing-service'
import { queryUnifiedRunHistory } from './unified-run-history-service'

const NOW = 1_800_000_000_000
const target = { sessionId: 'chat', epoch: 'epoch' }
const facts = {
  identity: {
    sessionId: 'chat',
    workspaceId: 'workspace',
    hostId: 'host',
    agent: 'codex' as const,
    providerHandle: codexProviderHandle('thread')
  }
}

let directory: string
let journal: Database
let events: ZtcEventsStore
let org: PelagoOrgStore
let clock = NOW - 100_000
let reads = 0

/** One message into the chat and the turn it opened. */
function turn(messageId: string, end: 'success' | 'failure' | 'running', answer: string): void {
  journal.exec('BEGIN IMMEDIATE')
  writeTurn(messageId, end, answer)
  journal.exec('COMMIT')
}

function writeTurn(messageId: string, end: 'success' | 'failure' | 'running', answer: string): void {
  const identity = codexTurnLifecycleIdentity('chat', `turn-${messageId}`)
  const body: AgentJournalMessageItem = {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: messageId }]
  }
  applyJournalDomainSubmission(
    journal,
    directory,
    target,
    {
      kind: 'submission',
      input: {
        clientMessageId: messageId,
        body,
        payloadFingerprint: agentSessionSendBodyFingerprint('chat', body),
        fence: 1,
        origin: 'client',
        source: { kind: 'user' },
        handoverRecorded: true
      }
    },
    facts,
    clock++
  )
  applyJournalDomainDispatch(
    journal,
    target,
    {
      kind: 'dispatch',
      input: {
        clientMessageId: messageId,
        fence: 1,
        state: 'accepted',
        providerIdentity: { provider: 'codex', threadId: 'thread', turnId: 'echo', ordinal: clock },
        answeredInTurn: { turn: identity, via: 'start' }
      }
    },
    clock++
  )
  applyJournalDomainItem(
    journal,
    target,
    {
      kind: 'item',
      identity,
      body: {
        kind: 'turn',
        turnId: `turn-${messageId}`,
        userItemId: agentJournalSubmissionKey(messageId),
        ...(end === 'running' ? { state: 'running' } : { state: 'completed', outcome: end })
      },
      options: { turnScope: { kind: 'thread' }, fence: 1 }
    },
    clock++
  )
  const row = journal
    .prepare("SELECT item_id FROM journal_items WHERE kind = 'turn' ORDER BY rowid DESC LIMIT 1")
    .get()
  applyJournalDomainItem(
    journal,
    target,
    {
      kind: 'item',
      identity: { provider: 'orca', clientMessageId: `answer-${messageId}` },
      body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: answer }] },
      options: { turnScope: { kind: 'turn', turnItemId: String(row?.item_id) }, fence: 1 }
    },
    clock++
  )
}

function trigger(
  dispatchId: string,
  at: number,
  metadata: Record<string, unknown>,
  actionKind = 'wake_bot'
): void {
  events.appendEvent({
    eventId: `e-${dispatchId}`,
    type: 'pipeline.run.completed',
    source: 'pipeline',
    correlationId: dispatchId,
    rootKey: dispatchId,
    depth: 0,
    payload: {},
    result: {},
    occurredAt: at
  })
  events.appendDispatch({
    dispatchId,
    eventId: `e-${dispatchId}`,
    ruleId: 'rule',
    ruleName: `Rule ${dispatchId}`,
    routeId: 'route',
    routeName: 'Route',
    correlationId: dispatchId,
    actionKind: actionKind as 'wake_bot',
    status: 'ok',
    summary: 'Sent to Ada chat (chat)',
    metadata: { botId: 'ada', sessionId: 'chat', target: 'chat', ...metadata },
    startedAt: at,
    finishedAt: at + 1
  })
}

function runtime(): OrcaRuntimeService {
  return {
    bots: { enabled: () => true, list: () => [{ id: 'ada', name: 'Ada', paused: false }] },
    listAutomations: () => [],
    listAutomationRuns: () => [],
    pelagoOrg: {
      listDepartments: async () => [],
      listDelegationsKeyset: async () => [],
      automationGuards: {
        queryBriefingDelegations: async (
          filter: Parameters<PelagoOrgStore['queryBriefingDelegations']>[0]
        ) => org.queryBriefingDelegations(filter)
      }
    },
    pelagoPipelines: {
      listDefinitions: async () => [],
      listRunsKeyset: async () => [],
      queryBriefingRuns: async () => ({
        items: [],
        doneCount: 0,
        failedCount: 0,
        existingRunIds: [],
        linkedArtifactIds: [],
        linkedTaskIds: [],
        linkedContextIds: [],
        linkedSessionIds: []
      })
    },
    ztcEvents: {
      engine: { listRules: async () => [] },
      listDispatchesKeyset: async (filter: Parameters<ZtcEventsStore['listDispatchesKeyset']>[0]) =>
        events.listDispatchesKeyset(filter),
      listFinishedDispatches: async (
        filter: Parameters<ZtcEventsStore['listFinishedDispatches']>[0]
      ) => events.listFinishedDispatches(filter)
    },
    pelagoArtifacts: { getManySummaries: async () => [], listInWindow: async () => [] }
  } as unknown as OrcaRuntimeService
}

const briefing = () =>
  queryBriefingRecentRuns(runtime(), null, { sinceMs: NOW - 1_000_000, untilMs: NOW, now: NOW })

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'pelago-wake-outcomes-'))
  journal = new Database(join(directory, 'journal.sqlite'))
  migrateJournalDomainSchema(journal)
  ensureAgentSessionAttachmentClaimTables(journal)
  journal
    .prepare(
      `INSERT INTO journal_chat_state(session_id,workspace_id,epoch,last_sequence,highest_fence)
       VALUES('chat','workspace','epoch',0,1)`
    )
    .run()
  events = ZtcEventsStore.open(join(directory, 'events.sqlite'))
  org = PelagoOrgStore.open(join(directory, 'org.sqlite'))
  reads = 0
  setStructuredAgentSessionHost({
    deps: {
      store: {
        getRecord: () => ({ lastTurn: { state: 'settled', outcome: 'success', at: NOW } })
      }
    },
    readStatusSummary: () => ({ status: 'idle' }),
    journalReads: async () => ({
      operationWindow: async (anchors: JournalOperationWindowAnchors) => {
        reads += 1
        return readJournalDomainOperationWindow(
          new JournalSqlScope(journal, 'chat', 'epoch'),
          anchors
        )
      }
    })
  } as never)
})

afterEach(() => {
  setStructuredAgentSessionHost(null)
  journal.close()
  events.dispose()
  org.dispose()
  rmSync(directory, { recursive: true, force: true })
})

describe('what a trigger that woke a chat is worth', () => {
  it('judges each trigger by its own turn, and later turns change nothing', async () => {
    turn('one-ok', 'success', 'Checked the orders.')
    turn('one-failed', 'failure', '')
    turn('one-quiet', 'success', 'NO_REPLY')
    trigger('ok', NOW - 900, { messageId: 'one-ok' })
    trigger('failed', NOW - 800, { messageId: 'one-failed' })
    trigger('quiet', NOW - 700, { messageId: 'one-quiet' })
    const before = await briefing()
    expect(before.items.map((item) => [item.title, item.outcome])).toEqual([
      ['Rule failed', 'failed'],
      ['Rule ok', 'done']
    ])
    expect([before.doneCount, before.failedCount]).toEqual([1, 1])

    turn('one-later', 'success', 'Something else.')
    const readBefore = reads
    const after = await briefing()
    expect([after.doneCount, after.failedCount]).toEqual([1, 1])
    // A turn that ended is not read again.
    expect(reads).toBe(readBefore)
  })

  it('leaves out a delivered message whose turn is not known, on Home and as an outcome in the run records', async () => {
    trigger('old-a', NOW - 900, {})
    trigger('old-b', NOW - 800, {})
    trigger('gone', NOW - 700, { messageId: 'two-unknown' })
    expect(await briefing()).toMatchObject({ items: [], doneCount: 0, failedCount: 0 })
    const page = await queryUnifiedRunHistory(runtime(), null, { limit: 20, now: NOW })
    expect(page.items.map((item) => item.outcome)).toEqual([
      'unspecified',
      'unspecified',
      'unspecified'
    ])
  })

  it('counts neither a sent notice nor a started automation, which has a row of its own', async () => {
    trigger('notice', NOW - 900, {}, 'notify_im')
    trigger('started', NOW - 800, {}, 'run_automation')
    expect((await briefing()).doneCount).toBe(0)
  })

  it('shows a turn that still runs as running', async () => {
    turn('three-running', 'running', '')
    trigger('running', NOW - 900, { messageId: 'three-running' })
    const page = await queryUnifiedRunHistory(runtime(), null, { limit: 20, now: NOW })
    expect(page.items.map((item) => item.outcome)).toEqual(['running'])
  })
})

it('keeps the message a trigger sent with its record, by which its turn is found', async () => {
  const record = await executeZtcEventRoute(
    {
      wakeBot: async () => ({
        summary: 'Sent',
        botId: 'ada',
        sessionId: 'chat',
        target: 'chat',
        messageId: 'm-1'
      })
    } as never,
    { id: 'rule', name: 'Rule', routes: [] } as never,
    {
      id: 'route',
      name: 'Route',
      action: { kind: 'wake_bot', botId: 'ada', promptTemplate: 'Check it' }
    } as never,
    {
      eventId: 'e',
      type: 'x',
      source: 's',
      correlationId: 'c',
      rootKey: 'r',
      depth: 0,
      payload: {},
      result: {},
      occurredAt: 1
    } as never
  )
  expect(record).toMatchObject({ status: 'ok', metadata: { sessionId: 'chat', messageId: 'm-1' } })
})

describe('a result handed in to the owner', () => {
  it('stands among the news at once, waiting for the owner, without counting as completed', async () => {
    const hand = (title: string, issuerBotId: string | null, at: number, summary = 'Done.') => {
      const { delegationId } = org.createDelegation(
        { issuerBotId, assigneeBotId: 'ada', title, body: 'x' },
        at
      )
      org.updateDelegation(delegationId, { status: 'submitted', summary, settledAt: at }, at)
      return delegationId
    }
    hand('Holiday notice', null, NOW - 100)
    hand('Between employees', 'lead', NOW - 90)
    hand('Patrol', null, NOW - 80, 'HEARTBEAT_OK')
    const done = hand('Accepted before', null, NOW - 500)
    org.updateDelegation(done, { status: 'accepted' }, NOW - 400)
    const page = await briefing()
    expect(page.items.map((item) => [item.title, item.outcome])).toEqual([
      ['Holiday notice', 'needs_owner'],
      ['Accepted before', 'done']
    ])
    expect(page.doneCount).toBe(1)
  })
})
