import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { AgentJournalSnapshot } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { installToolEntrance } from '../../pelago-tools/entrance/tool-entrance-runtime'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { automationRunOperationId } from '../launch/automation-run-operation'
import { observeWholeAutomationChatRun } from './runtime-chat-run-observer'

const BASE_NOW = Date.parse('2026-11-25T09:00:00Z')

function makeChatRun(now = Date.now()): AutomationRun {
  return {
    id: 'run-abort-1',
    automationId: 'auto-1',
    title: 'Approval Run',
    scheduledFor: now,
    status: 'dispatched',
    trigger: 'scheduled',
    workspaceId: 'ws-1',
    sessionKind: 'chat',
    chatSessionId: 'chat-abort-1',
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: null,
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: now,
    dispatchedAt: now,
    createdAt: now
  }
}

function completedTurnSnapshot(sessionId: string, messageId: string): AgentJournalSnapshot {
  return {
    sessionId,
    cursor: { epoch: 'e', sequence: 1 },
    submissions: [
      {
        clientMessageId: messageId,
        fence: 1,
        payloadFingerprint: '',
        dispatchState: 'accepted',
        providerItemId: null,
        reason: null
      }
    ],
    items: [
      {
        itemId: 'turn-1',
        body: {
          kind: 'turn',
          turnId: 'turn-1',
          state: 'completed',
          outcome: 'success',
          userItemId: agentJournalSubmissionKey(messageId)
        }
      },
      {
        itemId: 'reply-1',
        turnScope: { kind: 'turn', turnItemId: 'turn-1' },
        body: {
          kind: 'message',
          role: 'assistant',
          blocks: [{ type: 'text', text: 'Waiting on approval.' }]
        }
      }
    ]
  } as unknown as AgentJournalSnapshot
}

function setupRuntimeWithOpenApprovalTicket(run: AutomationRun) {
  const messageId = automationRunOperationId(run, 'run-message')
  const snapshot = completedTurnSnapshot(run.chatSessionId!, messageId)

  setStructuredAgentSessionHost({
    automationRun: async () => snapshot,
    queuedSendAnswer: async () => null,
    currentWork: async () => ({ working: () => false, hasActionablePrompt: () => false }),
    subscribeTurnCompletions: () => () => {},
    observeConversationPublications: (
      _sessionId: string,
      observer: { next: (hint: unknown) => void }
    ) => {
      queueMicrotask(() => observer.next({ kind: 'snapshot', journal: null, source: 'local' }))
      return () => {}
    }
  } as never)

  const runtime = {
    ensureStructuredAgentSessionHost: async () => {},
    openAgentSessionRecordStore: async () => ({
      getOperationRow: () => undefined,
      getConversation: () => ({ provider: 'claude', location: { workspaceId: 'ws-1' } })
    }),
    pelagoOrg: {
      listUndeliveredToolTickets: async () => [
        {
          ticketId: 'ticket-approval-1',
          botId: 'bot-1',
          sessionId: run.chatSessionId!,
          tool: 'email_send',
          argsJson: '{}',
          status: 'open',
          resultJson: null,
          createdAt: (run.dispatchedAt ?? run.createdAt) + 100,
          deliveredAt: null
        }
      ],
      store: () => ({
        saveToolEntranceKey: async () => {},
        findToolEntranceKey: async () => null,
        saveToolTicket: async () => {},
        markToolTicketDelivered: async () => {}
      })
    }
  } as unknown as OrcaRuntimeService

  const entrance = installToolEntrance(runtime)
  return { runtime, entrance }
}

describe('observeWholeAutomationChatRun while a request waits for a yes', () => {
  afterEach(() => {
    vi.useRealTimers()
    setStructuredAgentSessionHost(null)
  })

  it('ends at once when the run is stopped', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: BASE_NOW })
    const run = makeChatRun(BASE_NOW)
    const { runtime, entrance } = setupRuntimeWithOpenApprovalTicket(run)
    const controller = new AbortController()

    const pending = observeWholeAutomationChatRun(runtime, run, controller.signal, true)
    // Let turn 1 finish and enter nextToolResultMessage wait.
    await vi.advanceTimersByTimeAsync(50)

    controller.abort()
    let outcome: { kind: 'resolved'; value: unknown } | { kind: 'rejected'; error: unknown }
    try {
      outcome = { kind: 'resolved', value: await pending }
    } catch (error) {
      outcome = { kind: 'rejected', error }
    }

    // Clean up open ticket if still present.
    entrance.tickets.stopWhere(() => true)

    expect(outcome.kind).toBe('rejected')
    if (outcome.kind === 'rejected') {
      expect(outcome.error).toBeInstanceOf(Error)
      expect((outcome.error as Error).message).toBe('request_aborted')
    }
  })
})
