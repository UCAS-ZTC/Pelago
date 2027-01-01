// Regression fence: one used-up quota is reported twice, as a failed request and as the end of its turn. The task went on
// by itself, and its manager still read "failed" from the second report and handed the work out twice more.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { DELEGATION_DISPATCH_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type * as HookHelpers from './pelago-model-runtime-hook-helpers'
import type * as ChatSession from '../bot-chat-session'

const app = vi.hoisted(() => ({
  host: null as unknown,
  sent: [] as { text: string; memorySource?: string }[],
  bot: { id: 'plan', agent: 'codex', name: 'Planning', paused: false }
}))
const host = () => app.host as StructuredAgentSessionHost
vi.mock('../bot-structured-host', () => ({ requireStructuredHost: async () => host() }))
vi.mock('../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => host()
}))
vi.mock('../ztc-events/ztc-event-producers', () => ({ resolveBotForZtcEventSession: () => app.bot }))
vi.mock('../bot-group-runtime', () => ({ botGroupRoomOfSession: () => null }))
vi.mock('../pelago-bot-provider-switch', () => ({
  switchBotSessionProviderInPlace: async () => ({ ok: true, result: { applied: 'now' } })
}))
vi.mock('./pelago-layered-budget', () => ({ checkBotLayeredBudgetLockReason: async () => null }))
vi.mock('./pelago-model-router-runtime', () => ({
  resolveBotModelRouteRuntime: async () => ({
    effective: { routingMode: 'auto', quotaFailover: true },
    decision: { agent: 'pelago-direct', providerId: 'next', model: 'model', tier: 'balanced', permissionStepDownRequired: false }
  })
}))
vi.mock('./pelago-model-runtime-hook-helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof HookHelpers>()),
  resolveTurnActsForOwner: async () => true,
  isBotHardBudgetLocked: async () => null
}))
vi.mock('../bot-chat-session', async (importOriginal) => ({
  ...(await importOriginal<typeof ChatSession>()),
  runtimeBotChats: () => ({
    sendToSession: async (_bot: string, _chat: string, text: string, run: { memorySource?: string }) => {
      app.sent.push({ text, memorySource: run.memorySource })
      return { outcome: { kind: 'sent', submission: { dispatchState: 'pending' } } }
    }
  })
}))

import { CHAT, chatOutOfQuota, TURN, TURN_ID } from './pelago-failed-turn.test-fixture'
import { handleBotRequestFailureFailover } from './pelago-model-runtime-failure-hook'
import { recordAndHandleBotTurnEnd } from './pelago-model-runtime-hooks'
import { resetQuotaFailoverForTest } from './pelago-quota-failover'

describe('both reports of one used-up quota', () => {
  let chat: Awaited<ReturnType<typeof chatOutOfQuota>>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hooks read only these fields.
  const runtime = { bots: { list: () => [app.bot as unknown as Bot], enabled: () => true }, pelagoOrg: { listDepartments: async () => [] } } as unknown as OrcaRuntimeService
  const asRequest = () =>
    handleBotRequestFailureFailover(runtime, {
      sessionId: CHAT,
      agent: 'codex',
      kind: 'turn',
      id: TURN,
      outcome: 'failure',
      read: async () => (await host().journalReads(CHAT)).requestFailure('turn', TURN)
    })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the outcome is read.
  const asTurnEnd = () => recordAndHandleBotTurnEnd(runtime, CHAT, TURN_ID, { outcome: 'failure' } as never)

  beforeEach(async () => {
    resetQuotaFailoverForTest()
    app.sent.length = 0
    chat = await chatOutOfQuota()
    app.host = chat.rig.host
    await chat.failed('Write the speech.', { memorySource: DELEGATION_DISPATCH_SOURCE })
  })
  afterEach(() => chat.rig.dispose())

  it.each([
    ['the request first', [asRequest, asTurnEnd]],
    ['the turn first', [asTurnEnd, asRequest]]
  ])('hear that the work goes on, and it is sent once (%s)', async (_name, reports) => {
    const heard = await Promise.all(reports.map((report) => report()))
    expect(heard).toEqual([{ failoverAutoRetried: true }, { failoverAutoRetried: true }])
    expect(app.sent).toEqual([{ text: 'Write the speech.', memorySource: DELEGATION_DISPATCH_SOURCE }])
  })
})
