// Regression fence: after a turn ran out of quota the owner's message is found in the real journal and goes to the next
// model by itself. The record of the failure holds no message, so the owner was always asked to send it again.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentSessionFailureFact } from '../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../shared/agent-session/failures/agent-session-failure-words'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalItemBody } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../../shared/bot-types'
import { HOST_TEST_SESSION } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { botChatSessions } from '../bot-chat-session'
import { safeRetryOfTurn } from './pelago-failover-retry-read'

const ORDER = 'Prepare the reading day from D:\\fair.md.'
const TURN = 'orca:turn-1'
const inTurn = { kind: 'turn', turnItemId: TURN } as const

describe('what goes to the next model when the quota is used up', () => {
  let rig: QueuedMessageTestRig
  const write = async (id: string, body: AgentJournalItemBody, scoped = true) =>
    (await rig.host.conversation(HOST_TEST_SESSION)).journal.appendItem({ provider: 'orca', clientMessageId: id }, body, {
      fence: 1,
      turnScope: scoped ? inTurn : AGENT_JOURNAL_THREAD_SCOPE
    })
  const turn = (userItemId: string): AgentJournalItemBody => ({
    kind: 'turn',
    turnId: userItemId,
    state: 'completed',
    outcome: 'failure',
    userItemId,
    startedAt: 1,
    completedAt: 2
  })

  beforeEach(async () => {
    rig = await createQueuedMessageTestRig()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: sending reads only these fields.
    const bot = { id: 'chief', agent: 'codex', chatSessionId: HOST_TEST_SESSION } as Bot
    void botChatSessions({
      bots: { list: () => [bot], setChatSession: async () => bot },
      host: async () => rig.host,
      createChat: async () => {},
      showTab: async () => {},
      closeChat: async () => ({ stopped: true }),
      dropUnreadMail: async () => {}
    })
      .sendToChat(bot.id, ORDER, undefined, undefined, { typedBy: { by: 'host' } })
      .catch(() => undefined)
    const sent = async () =>
      (await (await rig.host.journalReads(HOST_TEST_SESSION)).operationWindow({ latestTurns: 1 })).snapshot.submissions
    await eventually(async () => expect(await sent()).toHaveLength(1))
    const { clientMessageId } = (await sent())[0]!
    await rig.settleAccepted(clientMessageId, 'first')
    await write('turn-1', turn(`orca:${clientMessageId}`), false)
    await write('failure-1', {
      kind: 'status',
      tone: 'warning',
      ...agentSessionFailureWords(agentSessionFailureFact('usageLimitReached'), { surface: 'row' })
    })
  })
  afterEach(() => rig.dispose())

  it('is the owner\u2019s message, still marked as theirs', async () => {
    const failure = await (await rig.host.journalReads(HOST_TEST_SESSION)).requestFailure('turn', TURN)
    expect(failure.items.map(({ body }) => body.kind)).toEqual(['turn', 'status'])
    expect(await safeRetryOfTurn(rig.host, HOST_TEST_SESSION, TURN)).toEqual({
      promptText: ORDER,
      sourceKey: TURN,
      typedBy: { by: 'host' }
    })
  })

  it('is nothing once the turn had done something', async () => {
    await write('tool-1', { kind: 'tool-call', name: 'write_file', callId: 'c1', input: '{}', state: 'completed' })
    expect(await safeRetryOfTurn(rig.host, HOST_TEST_SESSION, TURN)).toBeNull()
  })

  it('is nothing for a turn that is not the newest', async () => {
    await write('turn-2', turn('orca:later'), false)
    expect(await safeRetryOfTurn(rig.host, HOST_TEST_SESSION, TURN)).toBeNull()
  })
})
