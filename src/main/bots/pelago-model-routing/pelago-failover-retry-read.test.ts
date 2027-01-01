// Regression fence: after a turn ran out of quota the owner's message is found in the real journal and goes to the next
// model by itself. The record of the failure holds no message, so the owner was always asked to send it again.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentJournalTypedBy } from '../../../shared/agent-session/journal/agent-journal-typed-by'
import { agentSessionFailureFact } from '../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../shared/agent-session/failures/agent-session-failure-words'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalItemBody } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../../shared/bot-types'
import { markOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { DELEGATION_DISPATCH_SOURCE, DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { HOST_TEST_SESSION } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import {
  clearTurnExternalReadsForTests,
  markTurnReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import { botChatSessions } from '../bot-chat-session'
import { whyItFailed } from '../pelago-org/pelago-org-host-bot-events'
import { isNonEscalatableErrorText } from './pelago-auto-escalation'
import { safeRetryOfTurn } from './pelago-failover-retry-read'
import { claimFailoverAutoRetrySlot } from './pelago-quota-failover-retry'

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

  /** A message, and the turn on it that ran out of quota. */
  const failed = async (text: string, run?: { memorySource: string }, typedBy?: AgentJournalTypedBy) => {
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
      .sendToChat(bot.id, text, undefined, run, { typedBy })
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
  }
  const didSomething = () =>
    write('tool-1', { kind: 'tool-call', name: 'write_file', callId: 'c1', input: '{}', state: 'completed' })
  const retry = () => safeRetryOfTurn(rig.host, HOST_TEST_SESSION, TURN)

  beforeEach(async () => {
    rig = await createQueuedMessageTestRig()
    clearTurnExternalReadsForTests()
  })
  afterEach(() => rig.dispose())

  it('is the owner\u2019s message, still marked as theirs', async () => {
    await failed(ORDER, undefined, { by: 'host' })
    const failure = await (await rig.host.journalReads(HOST_TEST_SESSION)).requestFailure('turn', TURN)
    expect(failure.items.map(({ body }) => body.kind)).toEqual(['turn', 'status'])
    expect(await retry()).toEqual({
      promptText: ORDER,
      sourceKey: TURN,
      typedBy: { by: 'host' }
    })
  })

  it('is nothing once the turn of the owner had done something', async () => {
    await failed(ORDER, undefined, { by: 'host' })
    await didSomething()
    expect(await retry()).toBeNull()
  })

  it('is nothing for a turn that is not the newest', async () => {
    await failed(ORDER, undefined, { by: 'host' })
    await write('turn-2', turn('orca:later'), false)
    expect(await retry()).toBeNull()
  })

  // A new chat for the same task met the same used-up quota; the manager then changed the employee's program for good.
  it('is the task itself, sent as Pelago\u2019s message again and not as the owner\u2019s', async () => {
    await failed('Write the speech.', { memorySource: DELEGATION_DISPATCH_SOURCE })
    const task = await retry()
    expect(task).toEqual({ promptText: 'Write the speech.', sourceKey: TURN, memorySource: DELEGATION_DISPATCH_SOURCE })
    expect(claimFailoverAutoRetrySlot(HOST_TEST_SESSION, task!, true, false)).toEqual(task)
  })

  it('goes on with a task half done, in the same chat', async () => {
    await failed('Write the speech.', { memorySource: DELEGATION_DISPATCH_SOURCE })
    await didSomething()
    const task = await retry()
    expect(task).toMatchObject({ memorySource: DELEGATION_UPDATE_SOURCE })
    expect(task?.promptText).toMatch(/used up its quota.*go on from there/s)
    expect(task?.promptText).not.toContain('Write the speech.')
  })

  it('repeats nothing that holds or followed words from outside', async () => {
    await failed('The page says so.', { memorySource: markOutsideWords(DELEGATION_UPDATE_SOURCE) })
    expect(await retry()).toBeNull()
    markTurnReadExternalContent(HOST_TEST_SESSION)
    const task = { promptText: 'Write it.', sourceKey: 'another', memorySource: DELEGATION_DISPATCH_SOURCE }
    expect(claimFailoverAutoRetrySlot(HOST_TEST_SESSION, task, true, false)).toBeNull()
  })
})

describe('what the manager reads when a task could not go on', () => {
  it('is the cause, and a used-up quota is not tried again on the same program', async () => {
    const line = agentSessionFailureWords(agentSessionFailureFact('usageLimitReached'), { surface: 'row', agentName: 'Antigravity' })
    const said = await whyItFailed({
      agent: 'antigravity',
      outcome: 'failure',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the items are read.
      read: async () => ({ items: [{ itemId: 'f', sequence: 1, body: { kind: 'status', tone: 'warning', ...line } }] }) as never
    })
    expect(said).toBe('Antigravity hit its usage limit.')
    expect(isNonEscalatableErrorText(said)).toBe(true)
  })
})
