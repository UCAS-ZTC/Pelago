// Light and dark visual showcase for colleague replies attached back onto the originating message.
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { NativeChatMessageList } from '../../NativeChatMessageList'
import type { NativeChatLiveSession } from '../../session/terminal/read/native-chat-live-session-contract'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatSettledTurns } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import { nativeChatMessageSenderFields } from '../../../../../../shared/native-chat-message-sender-fields'
import {
  COLLEAGUE_ASK_FRAME_KIND,
  COLLEAGUE_ASK_FRAME_PROVIDER,
  COLLEAGUE_ASK_FRAME_TEXT,
  type PelagoColleagueAskNotice
} from '../../../../../../shared/ztc-bots/pelago-colleague-ask-row'
import { DELEGATION_UPDATE_SOURCE } from '../../../../../../shared/ztc-bots/pelago-work-notice'
import type { BotChatIdentity } from '../../../bots/use-bot-chat-identity'

const BASE_TS = 1_800_000_000_000
const CHIEF_OF_STAFF: BotChatIdentity = {
  name: 'Chief of Staff',
  src: null,
  fallback: 'CS'
}

function askFrameMessage(
  id: string,
  notice: PelagoColleagueAskNotice,
  timestamp: number
): NativeChatMessage {
  const head = JSON.stringify(notice)
  return {
    id,
    role: 'system',
    source: 'transcript',
    timestamp,
    blocks: [
      {
        type: 'text',
        text: COLLEAGUE_ASK_FRAME_TEXT,
        providerFrame: {
          provider: COLLEAGUE_ASK_FRAME_PROVIDER,
          kind: COLLEAGUE_ASK_FRAME_KIND,
          payload: { head, byteLength: head.length, digest: 'fixture', truncated: false }
        }
      }
    ]
  }
}

function delegationWake(id: string, text: string, timestamp: number): NativeChatMessage {
  const body = {
    kind: 'message' as const,
    role: 'user' as const,
    blocks: [{ type: 'text' as const, text }],
    memorySource: DELEGATION_UPDATE_SOURCE
  }
  return {
    id,
    role: 'user',
    source: 'transcript',
    timestamp,
    blocks: body.blocks,
    ...nativeChatMessageSenderFields(body, 'user')
  }
}

function plain(
  id: string,
  role: 'user' | 'assistant',
  text: string,
  timestamp: number
): NativeChatMessage {
  return {
    id,
    role,
    source: 'transcript',
    timestamp,
    blocks: [{ type: 'text', text }]
  }
}

function sessionOf(rows: NativeChatMessage[], sessionId: string): NativeChatLiveSession {
  return {
    messages: rows,
    agent: 'pelago-direct',
    sessionId,
    status: 'ready',
    readPhase: 'ready',
    readCurrent: true,
    hasMore: false,
    loadingEarlier: false,
    olderHistoryGeneration: 0,
    loadEarlier: async () => 'applied'
  }
}

const inlineMessages: NativeChatMessage[] = [
  plain('u1', 'user', 'Check Q3 user growth numbers and tell me why September spiked.', BASE_TS),
  askFrameMessage(
    'ask-q3',
    {
      refId: 'D-q3-growth',
      kind: 'delegation',
      colleagueBotId: 'bot-analyst',
      colleagueName: 'Data Analyst',
      title: 'Pull Q3 user growth breakdown',
      sentAt: BASE_TS + 8_000
    },
    BASE_TS + 8_000
  ),
  plain(
    'a1',
    'assistant',
    'I asked Data Analyst to pull the Q3 user growth breakdown. I will follow up once the numbers are in.',
    BASE_TS + 15_000
  ),
  delegationWake(
    'wake-q3',
    [
      '[Pelago Delegation REPORTED \u00b7 D-q3-growth \u00b7 Data Analyst]',
      'Task: Pull Q3 user growth breakdown',
      '',
      '<<<',
      'Q3 net-new users grew 38% QoQ (142k total). September alone added 64k signups after the referral launch on Sept 4, with Day-7 retention up from 31% to 39%.',
      '>>>',
      '',
      'Next actions: `pelago bot delegation accept --id D-q3-growth`.'
    ].join('\n'),
    BASE_TS + 160_000
  ),
  plain(
    'a2',
    'assistant',
    'Data Analyst confirmed Q3 grew 38% QoQ to 142k new users. The September spike (64k signups) came from the Sept 4 referral launch, and Day-7 retention improved from 31% to 39%.',
    BASE_TS + 185_000
  )
]

const inlineSettled: NativeChatSettledTurns = new Map([
  ['u1', { startedAt: BASE_TS, workedSeconds: 130 }],
  ['wake-q3', { startedAt: BASE_TS + 160_000, workedSeconds: 43 }]
])

const multiAndStatesMessages: NativeChatMessage[] = [
  plain('mu1', 'user', 'Run launch readiness checks with Analytics, Infra, and Backend.', BASE_TS),
  askFrameMessage(
    'ask-a',
    {
      refId: 'D-launch-analytics',
      kind: 'delegation',
      colleagueBotId: 'bot-analyst',
      colleagueName: 'Data Analyst',
      title: 'Verify launch funnel dashboards',
      sentAt: BASE_TS + 5_000
    },
    BASE_TS + 5_000
  ),
  askFrameMessage(
    'ask-b',
    {
      refId: 'D-launch-infra',
      kind: 'delegation',
      colleagueBotId: 'bot-infra',
      colleagueName: 'Infra Ops',
      title: 'Check production quota headroom',
      sentAt: BASE_TS + 6_000
    },
    BASE_TS + 6_000
  ),
  askFrameMessage(
    'ask-c',
    {
      refId: 'D-launch-backend',
      kind: 'delegation',
      colleagueBotId: 'bot-backend',
      colleagueName: 'Backend Engineer',
      title: 'Run migration dry-run',
      sentAt: BASE_TS + 7_000
    },
    BASE_TS + 7_000
  ),
  plain(
    'ma1',
    'assistant',
    'Dispatched readiness checks to Data Analyst, Infra Ops, and Backend Engineer.',
    BASE_TS + 12_000
  ),
  delegationWake(
    'wake-a',
    [
      '[Pelago Delegation REPORTED \u00b7 D-launch-analytics \u00b7 Data Analyst]',
      'Task: Verify launch funnel dashboards',
      '',
      '<<<',
      'All four launch funnels are verified and streaming cleanly:',
      '1. Signup conversion dashboard reconciled against warehouse counts (<0.2% drift).',
      '2. Referral attribution events pass schema validation across iOS, desktop, and web.',
      '3. Real-time alerting thresholds updated for 3x launch traffic bursts.',
      '4. Backfilled the previous 14 days of cohort retention baselines for comparison.',
      '>>>'
    ].join('\n'),
    BASE_TS + 50_000
  ),
  plain('ma2', 'assistant', 'Analytics is green; waiting on Infra and Backend.', BASE_TS + 62_000),
  delegationWake(
    'wake-b',
    [
      '[Pelago Delegation ESCALATED \u00b7 D-launch-infra \u00b7 Infra Ops]',
      'Task: Check production quota headroom',
      '',
      '<<<',
      'Need approval to raise regional worker quota from 200 to 400 instances before launch.',
      '>>>'
    ].join('\n'),
    BASE_TS + 95_000
  ),
  plain(
    'ma3',
    'assistant',
    'Infra Ops needs sign-off to bump worker quota to 400. Backend Engineer is still running the dry-run.',
    BASE_TS + 108_000
  )
]

const bossIntervenedMessages: NativeChatMessage[] = [
  plain('bu1', 'user', 'Ask Data Analyst to audit Q3 churn by plan tier.', BASE_TS),
  askFrameMessage(
    'ask-churn',
    {
      refId: 'D-churn-audit',
      kind: 'delegation',
      colleagueBotId: 'bot-analyst',
      colleagueName: 'Data Analyst',
      title: 'Audit Q3 churn by plan tier',
      sentAt: BASE_TS + 5_000
    },
    BASE_TS + 5_000
  ),
  plain(
    'ba1',
    'assistant',
    'I asked Data Analyst to audit Q3 churn across Starter, Pro, and Enterprise tiers.',
    BASE_TS + 10_000
  ),
  plain('bu2', 'user', 'Also include the Q2 comparison table when you summarize.', BASE_TS + 40_000),
  plain('ba2', 'assistant', 'Got it — I will add the Q2 comparison table as well.', BASE_TS + 48_000),
  delegationWake(
    'wake-churn',
    [
      '[Pelago Delegation REPORTED \u00b7 D-churn-audit \u00b7 Data Analyst]',
      'Task: Audit Q3 churn by plan tier',
      '',
      '<<<',
      'Enterprise churn stayed flat at 0.8%, Pro dropped to 2.1%, and Starter rose to 5.4% after annual renewals.',
      '>>>'
    ].join('\n'),
    BASE_TS + 110_000
  ),
  plain(
    'ba3',
    'assistant',
    'Here is the Q3 vs Q2 churn breakdown with Enterprise flat at 0.8% and Starter at 5.4%.',
    BASE_TS + 125_000
  )
]

export const colleagueReplyInlineMerged = defineFixture({
  width: 640,
  render: () => (
    <div className="flex h-[560px] flex-col">
      <NativeChatMessageList
        session={sessionOf(inlineMessages, 'fixture-colleague-inline')}
        turnBot={CHIEF_OF_STAFF}
        settledTurns={inlineSettled}
        isWorking={false}
        expandSignal={false}
      />
    </div>
  )
})

export const colleagueReplyMultiAndStates = defineFixture({
  width: 640,
  render: () => (
    <div className="flex h-[680px] flex-col">
      <NativeChatMessageList
        session={sessionOf(multiAndStatesMessages, 'fixture-colleague-multi')}
        turnBot={CHIEF_OF_STAFF}
        isWorking={false}
        expandSignal={false}
      />
    </div>
  )
})

export const colleagueReplyBossIntervened = defineFixture({
  width: 640,
  render: () => (
    <div className="flex h-[640px] flex-col">
      <NativeChatMessageList
        session={sessionOf(bossIntervenedMessages, 'fixture-colleague-boss-intervened')}
        turnBot={CHIEF_OF_STAFF}
        isWorking={false}
        expandSignal={false}
      />
    </div>
  )
})
