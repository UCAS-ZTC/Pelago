// Regression fence: an employee who looks something up for a colleague asks their manager, not the owner, who does not
// know that question. Through the real chat host, journal and mail records.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { testOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address-test-fixture'
import { HOST_TEST_SESSION } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import {
  getStructuredAgentSessionHost,
  setStructuredAgentSessionHost
} from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { unattendedWorkOfChat } from './pelago-work-turn'

describe('what an employee asks while they answer a colleague', () => {
  const before = getStructuredAgentSessionHost()
  let rig: QueuedMessageTestRig
  let db: OrchestrationDb
  beforeEach(async () => {
    rig = await createQueuedMessageTestRig()
    setStructuredAgentSessionHost(rig.host)
    db = new OrchestrationDb(':memory:')
  })
  afterEach(async () => {
    setStructuredAgentSessionHost(before)
    db.close()
    await rig.dispose()
  })

  const asks = (record: Record<string, unknown> = {}): string => {
    const party = { address: 'orca_session_id:planning', terminalHandle: null, paneKey: null }
    const runId = db.createRun({
      objective: 'mail',
      coordinatorHandle: null,
      coordinatorPaneKey: null,
      coordinatorOrcaSessionId: testOrcaSessionId('00000000-0000-4000-8000-00000000a5c0')
    }).id
    const admitted = db.admitBotRequest({
      rootKey: 'root',
      fromBotId: 'planning',
      toBotId: 'ops',
      purpose: 'question',
      depth: 1,
      record: JSON.stringify({
        fromBotId: 'planning',
        fromBotName: 'Planning',
        toBotId: 'ops',
        toBotName: 'Ops',
        purpose: 'question',
        depth: 1,
        askers: [{ kind: 'owner' }],
        request: null,
        conversation: null,
        ...record
      }),
      message: { from: party.address, to: `orca_session_id:${HOST_TEST_SESSION}`, subject: 'Budget for 60 people', type: 'question', runId }
    })
    if (admitted.kind !== 'sent') {
      throw new Error(admitted.kind)
    }
    return admitted.message.id
  }
  const workAt = async (messageId: string | null): Promise<string | null> => {
    void rig
      .send(
        'How much do we need for 60 people?',
        undefined,
        messageId
          ? {
              from: {
                kind: 'agent',
                senders: [{ party: { address: 'orca_session_id:planning', terminalHandle: null, orcaSessionId: null }, name: 'Planning', bot: true }],
                orchestration: {
                  message: 'mail-notice',
                  mailbox: `orca_session_id:${HOST_TEST_SESSION}`,
                  dispatchId: null,
                  messages: [{ messageId, runId: 'run', from: 'orca_session_id:planning' }]
                }
              }
            }
          : undefined
      )
      .result.catch(() => undefined)
    const snapshot = async () =>
      (await (await rig.host.journalReads(HOST_TEST_SESSION)).operationWindow({ latestTurns: 1 })).snapshot
    await eventually(async () => expect((await snapshot()).submissions).toHaveLength(1))
    const { clientMessageId } = (await snapshot()).submissions[0]!
    await rig.settleAccepted(clientMessageId, 'first')
    await (
      await rig.host.conversation(HOST_TEST_SESSION)
    ).journal.appendItem(
      { provider: 'orca', clientMessageId: 'the-turn' },
      { kind: 'turn', turnId: 'turn-first', state: 'running', userItemId: `orca:${clientMessageId}`, startedAt: 1 },
      { fence: 1, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these are all it reads.
    const runtime = {
      ensureStructuredAgentSessionHost: async () => rig.host,
      getOrchestrationDb: () => db,
      listAutomationRuns: () => [],
      bots: {
        list: () => [
          { id: 'ops', name: 'Ops', chatSessionId: HOST_TEST_SESSION },
          { id: 'planning', name: 'Planning', chatSessionId: null }
        ]
      }
    } as unknown as OrcaRuntimeService
    return unattendedWorkOfChat(runtime, HOST_TEST_SESSION, 'ops')
  }

  it('belongs to that question, so their manager answers', async () => {
    expect(await workAt(asks())).toBe('Planning: Budget for 60 people')
  })

  it.each([
    ['another person stands behind it', { askers: [{ kind: 'person', source: 'slack', id: 'U1', name: 'Guest' }] }],
    ['an event from outside began it', { origin: { source: 'github', name: 'guest' } }],
    ['it came from another computer', { fromBotId: null, fromPairedComputer: 'Laptop' }]
  ])('stays with the owner when %s', async (_why, record) => {
    expect(await workAt(asks(record))).toBeNull()
  })

  it('stays with the owner when a person wrote', async () => {
    expect(await workAt(null)).toBeNull()
  })
})
