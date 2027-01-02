// Regression fence: a manager called because something failed below them asks their own manager, not the owner, who
// does not read that chat. Through the real chat host and journal.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HOST_TEST_SESSION } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../../shared/bot-types'
import { managerMayAnswer } from '../../../shared/ztc-bots/pelago-approval-managers'
import { markOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { DUTY_CALL_SOURCE, dutyMessage } from '../../../shared/ztc-events/pelago-duty-message'
import type { ZtcEventEnvelope } from '../../../shared/ztc-events/ztc-event-types'
import { botChatSessions } from '../bot-chat-session'
import { dutyOfTurn } from './pelago-work-turn'

const call = dutyMessage({
  role: 'people',
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the message reads only these fields.
  events: [
    { type: 'automation.failed', source: 'automation', payload: { automationName: 'Daily paper', doneBy: 'Ada' } }
  ] as unknown as ZtcEventEnvelope[],
  locale: 'en',
  cli: 'pelago',
  now: 1_800_000_000_000,
  internal: true
})

describe('what a called manager asks', () => {
  let rig: QueuedMessageTestRig
  beforeEach(async () => {
    rig = await createQueuedMessageTestRig()
  })
  afterEach(() => rig.dispose())

  const write = (text: string, memorySource?: string): void => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: sending reads only these fields.
    const bot = { id: 'lead', agent: 'codex', chatSessionId: HOST_TEST_SESSION } as Bot
    void botChatSessions({
      bots: { list: () => [bot], setChatSession: async () => bot },
      host: async () => rig.host,
      createChat: async () => {},
      showTab: async () => {},
      closeChat: async () => ({ stopped: true }),
      dropUnreadMail: async () => {}
    })
      .sendToChat(bot.id, text, undefined, memorySource ? { memorySource } : undefined)
      .catch(() => undefined)
  }
  const snapshot = async () =>
    (await (await rig.host.journalReads(HOST_TEST_SESSION)).operationWindow({ latestTurns: 1, turnShape: true })).snapshot
  const settled = async () => {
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
    return dutyOfTurn(await snapshot())
  }

  it('belongs to the matter they were called for', async () => {
    write(call, DUTY_CALL_SOURCE)
    expect(await settled()).toBe('Scheduled task failed: Daily paper')
  })

  it('stays with the owner when the owner writes there', async () => {
    write('Look into the daily paper, please.')
    expect(await settled()).toBeNull()
  })

  it('stays with the owner when the call holds words from outside', async () => {
    write(call, markOutsideWords(DUTY_CALL_SOURCE))
    expect(await settled()).toBeNull()
  })

  it('a look at a file is then for a manager to answer, as in a scheduled task', () => {
    const look = (scheduledTask?: string) => ({
      action: 'exec.shell' as const,
      targetId: 'D:\\papers',
      actorBotId: 'lead',
      payloadJson: JSON.stringify({
        kind: 'exec_approval',
        externalReadGrant: { kind: 'dir', path: 'D:\\papers' },
        ...(scheduledTask ? { scheduledTask } : {})
      })
    })
    expect(managerMayAnswer(look('Scheduled task failed: Daily paper'), 'balanced')).toBe(true)
    expect(managerMayAnswer(look(), 'balanced')).toBe(false)
  })
})
