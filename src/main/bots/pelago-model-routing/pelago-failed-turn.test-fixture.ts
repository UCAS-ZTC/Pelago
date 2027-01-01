// A chat on the real chat host and journal whose newest turn ran out of quota.
import { agentSessionFailureFact } from '../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../shared/agent-session/failures/agent-session-failure-words'
import type { AgentJournalTypedBy } from '../../../shared/agent-session/journal/agent-journal-typed-by'
import {
  AGENT_JOURNAL_THREAD_SCOPE,
  type AgentJournalItemBody
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../../shared/bot-types'
import { HOST_TEST_SESSION } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { createQueuedMessageTestRig } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { botChatSessions } from '../bot-chat-session'

export const CHAT = HOST_TEST_SESSION
export const TURN = 'orca:turn-1'
export const TURN_ID = 'provider-turn-1'

export async function chatOutOfQuota() {
  const rig = await createQueuedMessageTestRig()
  const write = async (id: string, body: AgentJournalItemBody, scoped = true) =>
    (await rig.host.conversation(CHAT)).journal.appendItem({ provider: 'orca', clientMessageId: id }, body, {
      fence: 1,
      turnScope: scoped ? { kind: 'turn', turnItemId: TURN } : AGENT_JOURNAL_THREAD_SCOPE
    })
  const turn = (turnId: string, userItemId: string): AgentJournalItemBody => ({
    kind: 'turn',
    turnId,
    state: 'completed',
    outcome: 'failure',
    userItemId,
    startedAt: 1,
    completedAt: 2
  })
  const submissions = async () =>
    (await (await rig.host.journalReads(CHAT)).operationWindow({ latestTurns: 1 })).snapshot.submissions
  return {
    rig,
    /** A message, and the turn on it that ran out of quota. */
    async failed(text: string, run?: { memorySource: string }, typedBy?: AgentJournalTypedBy): Promise<void> {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: sending reads only these fields.
      const bot = { id: 'chief', agent: 'codex', chatSessionId: CHAT } as Bot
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
      await eventually(async () => {
        if ((await submissions()).length !== 1) {
          throw new Error('not taken yet')
        }
      })
      const { clientMessageId } = (await submissions())[0]!
      await rig.settleAccepted(clientMessageId, 'first')
      await write('turn-1', turn(TURN_ID, `orca:${clientMessageId}`), false)
      await write('failure-1', {
        kind: 'status',
        tone: 'warning',
        ...agentSessionFailureWords(agentSessionFailureFact('usageLimitReached'), { surface: 'row' })
      })
    },
    didSomething: () =>
      write('tool-1', { kind: 'tool-call', name: 'write_file', callId: 'c1', input: '{}', state: 'completed' }),
    laterTurn: () => write('turn-2', turn('provider-turn-2', 'orca:later'), false)
  }
}
