// Regression fence: wakes and failover retries go through the real chat host, which refuses malformed ids.
import { afterEach, describe, expect, it } from 'vitest'
import { evaluateAgentSessionOperation } from '../../../shared/agent-session/lifecycle/operations/agent-session-operation-ledger'
import type { Bot } from '../../../shared/bot-types'
import { HOST_TEST_SESSION } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { botChatSessions } from '../bot-chat-session'
import { mintFailoverRetryMessageId } from '../pelago-model-routing/pelago-failover-retry-id'
import {
  buildDelegationWakeMessageId,
  homeChatWakeMessageId,
  isDeliveredTurnAccepted,
  isQueuedWakeForDelegation
} from './pelago-delegation-wake-guard'

const NOW = 1_798_435_173_745
const DAY = 24 * 60 * 60 * 1000
const settled = {
  delegationId: 'D-13ce110cb8c24e33',
  revisionCount: 0,
  settledAt: NOW,
  updatedAt: NOW
}

function admission(operationId: string, now = NOW) {
  return evaluateAgentSessionOperation({
    rows: new Map(),
    callerKey: 'bot-chat:lead',
    operationId,
    fingerprint: 'f',
    now
  }).decision
}

describe('ids Pelago gives its own chat messages', () => {
  it('are ids the chat host admits', () => {
    const wake = buildDelegationWakeMessageId(settled, 'reported', NOW)
    expect(admission(wake)).toBe('admit')
    expect(admission(homeChatWakeMessageId(wake))).toBe('admit')
    expect(admission(mintFailoverRetryMessageId(NOW))).toBe('admit')
    expect(admission('pelago-wake:D-13ce110cb8c24e33:r0:reported')).toBe('refused')
  })

  it('stay the same for one wake, and differ by kind, revision and delegation', () => {
    const id = buildDelegationWakeMessageId(settled, 'reported', NOW)
    expect(buildDelegationWakeMessageId(settled, 'reported', NOW + 60_000)).toBe(id)
    const others = [
      buildDelegationWakeMessageId(settled, 'failed', NOW),
      buildDelegationWakeMessageId({ ...settled, revisionCount: 1 }, 'reported', NOW),
      buildDelegationWakeMessageId({ ...settled, delegationId: 'D-2' }, 'reported', NOW),
      homeChatWakeMessageId(id)
    ]
    expect(new Set([id, ...others]).size).toBe(5)
  })

  it('still admits the wake of a delegation that last changed days ago', () => {
    const later = NOW + 3 * DAY
    expect(admission(buildDelegationWakeMessageId(settled, 'stalled', later), later)).toBe('admit')
  })

  it('names the delegation, so its queued wakes can be withdrawn', () => {
    const wake = buildDelegationWakeMessageId(settled, 'reported', NOW)
    for (const messageId of [wake, homeChatWakeMessageId(wake)]) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only id and body are read.
      const row = { messageId, body: { blocks: [] } } as never
      expect(isQueuedWakeForDelegation(row, settled.delegationId)).toBe(true)
      expect(isQueuedWakeForDelegation(row, 'D-2')).toBe(false)
    }
  })
})

describe('a wake sent through the real chat host', () => {
  let rig: QueuedMessageTestRig | undefined
  afterEach(async () => {
    await rig?.dispose()
    rig = undefined
  })

  it('reaches the busy superior once, while a malformed id is refused', async () => {
    rig = await createQueuedMessageTestRig()
    const { host } = rig
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: sending reads only these fields.
    const bot = { id: 'lead', agent: 'codex', chatSessionId: HOST_TEST_SESSION } as Bot
    const chats = botChatSessions({
      bots: { list: () => [bot], setChatSession: async () => bot },
      host: async () => host,
      createChat: async () => {},
      showTab: async () => {},
      closeChat: async () => ({ stopped: true }),
      dropUnreadMail: async () => {}
    })
    await rig.workingSend()
    const send = async (messageId: string) =>
      (await chats.sendToSession(bot.id, HOST_TEST_SESSION, 'report is in', { messageId })).outcome
    const now = Date.now()
    const wake = buildDelegationWakeMessageId(
      { ...settled, settledAt: now, updatedAt: now },
      'reported',
      now
    )

    expect(isDeliveredTurnAccepted(await send('pelago-wake:D-1:r0:reported'))).toBe(false)
    expect(isDeliveredTurnAccepted(await send(wake))).toBe(true)
    expect(isDeliveredTurnAccepted(await send(wake))).toBe(true)

    const { journal } = await host.conversation(HOST_TEST_SESSION)
    const waiting = (await journal.queuedMessages.list()).map((row) => row.messageId)
    expect(waiting).toEqual([wake])
  })
})
