// Regression fence: a manager's turn that took a request and ended without an answer brings the request back to them,
// through the real end of a turn, the real chat host and journal.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../../shared/bot-types'
import { APPROVAL_REQUEST_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { HOST_TEST_SESSION } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import {
  getStructuredAgentSessionHost,
  setStructuredAgentSessionHost
} from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botChatSessions } from '../bot-chat-session'
import { PelagoApprovalDesk } from './pelago-approval-desk'
import { approvalRequestsOfTurn } from './pelago-approval-desk-runtime'
import { handleOrgBotTurnFinished, type PelagoOrgBotHookDeps } from './pelago-org-host-bot-events'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

describe('a request a manager read and did not answer', () => {
  const before = getStructuredAgentSessionHost()
  let rig: QueuedMessageTestRig
  let store: PelagoOrgStore
  let desk: PelagoApprovalDesk
  let asked: string[]
  let hooks: PelagoOrgBotHookDeps

  beforeEach(async () => {
    rig = await createQueuedMessageTestRig()
    setStructuredAgentSessionHost(rig.host)
    store = PelagoOrgStore.open(':memory:')
    asked = []
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: reading a chat needs only its host.
    const runtime = { ensureStructuredAgentSessionHost: async () => rig.host } as unknown as OrcaRuntimeService
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the desk and sending read only these.
    const bots = [
      { id: 'lead', name: 'Lead', agent: 'codex', paused: false, chatSessionId: HOST_TEST_SESSION, org: { role: 'chief' } },
      { id: 'writer', name: 'Writer', agent: 'codex', paused: false, org: { role: 'member', managerBotId: 'lead' } }
    ] as unknown as Bot[]
    const org = inProcessPelagoOrg(() => store)
    desk = new PelagoApprovalDesk({
      store: () => org,
      listBots: () => bots,
      listDepartments: async () => [],
      readPolicy: async () => 'balanced',
      send: async (bot, _sessionId, prompt) => {
        asked.push(prompt)
        void botChatSessions({
          bots: { list: () => bots, setChatSession: async () => bot },
          host: async () => rig.host,
          createChat: async () => {},
          showTab: async () => {},
          closeChat: async () => ({ stopped: true }),
          dropUnreadMail: async () => {}
        })
          .sendToChat(bot.id, prompt, undefined, { memorySource: APPROVAL_REQUEST_SOURCE })
          .catch(() => undefined)
        return { delivered: true }
      },
      withdraw: async () => undefined,
      isTurnRunning: () => false,
      requestsOfTurn: (sessionId, turnId) => approvalRequestsOfTurn(runtime, sessionId, turnId),
      askOwner: () => undefined,
      changed: () => undefined
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the end of a turn uses only these.
    hooks = {
      hasActiveStore: async () => true,
      approvals: desk,
      supervisor: {
        onSubordinateTurnFinished: async () => undefined,
        onIssuerTurnFinished: async () => 0,
        remindOfOwnerWords: async () => undefined,
        flushPendingBatchInterimReviews: async () => 0
      }
    } as unknown as PelagoOrgBotHookDeps
  })
  afterEach(async () => {
    setStructuredAgentSessionHost(before)
    desk.dispose()
    store.dispose()
    await rig.dispose()
  })

  const askAndRead = async (): Promise<void> => {
    const task = store.createDelegation({ issuerBotId: 'lead', assigneeBotId: 'writer', title: 'Script', body: 'Do it' })
    const saved = store.createProposal({
      actorBotId: 'writer',
      actorBotName: 'Writer',
      delegationId: task.delegationId,
      approverBotId: 'lead',
      action: 'exec.shell',
      targetId: 'npm test',
      summary: 'Run npm test',
      payloadJson: JSON.stringify({ kind: 'exec_approval', command: 'npm test', matterScope: 'work' })
    })
    await desk.ask(saved, { silent: false })
    const window = async () =>
      (await (await rig.host.journalReads(HOST_TEST_SESSION)).operationWindow({ latestTurns: 3 })).snapshot
    await eventually(async () => expect((await window()).submissions).toHaveLength(1))
    const { clientMessageId } = (await window()).submissions[0]!
    await rig.settleAccepted(clientMessageId, 'first')
    await (
      await rig.host.conversation(HOST_TEST_SESSION)
    ).journal.appendItem(
      { provider: 'orca', clientMessageId: 'the-turn' },
      { kind: 'turn', turnId: 'turn-first', state: 'completed', userItemId: `orca:${clientMessageId}`, startedAt: 1 },
      { fence: 1, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
  }
  const ends = (turnId: string, outcome = 'success') =>
    handleOrgBotTurnFinished(hooks, { botId: 'lead', sessionId: HOST_TEST_SESSION, turnId, outcome })

  it('is put to them again when that turn ends', async () => {
    await askAndRead()
    await ends('turn-first')
    await vi.waitFor(() => expect(asked).toHaveLength(2))
    expect(asked[1]).toContain('gave no answer')
  })

  it('is not when another turn ends, or the owner stopped this one', async () => {
    await askAndRead()
    await ends('turn-other')
    await ends('turn-first', 'interrupted')
    expect(asked).toHaveLength(1)
  })
})
