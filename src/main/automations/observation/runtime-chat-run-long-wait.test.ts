// A run may wait for the owner's yes overnight, and the turn after it has a time of its own.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { automationRunOperationId } from '../launch/automation-run-operation'
import { observeWholeAutomationChatRun } from './runtime-chat-run-observer'

const HOUR = 60 * 60 * 1000
const START = Date.parse('2026-11-25T20:00:00Z')
const waits = vi.hoisted(() => ({ results: [] as (() => Promise<unknown>)[] }))
vi.mock('../../pelago-tools/entrance/tool-entrance-runtime', () => ({
  nextToolResultMessage: () => waits.results.shift()?.() ?? Promise.resolve(null)
}))

const run = {
  id: 'run-1', automationId: 'auto-1', status: 'dispatched', chatSessionId: 'chat-1',
  dispatchedAt: START, createdAt: START
} as AutomationRun

let working: Set<string>
let publish: (() => void)[]

function snapshotOf(messageId: string): unknown {
  const isWorking = working.has(messageId)
  return {
    sessionId: 'chat-1',
    cursor: { epoch: 'e', sequence: 1 },
    submissions: [
      { clientMessageId: messageId, fence: 1, payloadFingerprint: '', dispatchState: 'accepted', providerItemId: null, reason: null }
    ],
    items: [
      {
        itemId: `turn-${messageId}`,
        body: {
          kind: 'turn', turnId: `turn-${messageId}`, state: isWorking ? 'running' : 'completed',
          ...(isWorking ? {} : { outcome: 'success' }), userItemId: agentJournalSubmissionKey(messageId)
        }
      },
      {
        itemId: `reply-${messageId}`,
        turnScope: { kind: 'turn', turnItemId: `turn-${messageId}` },
        body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: messageId }] }
      }
    ]
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: START })
  working = new Set()
  publish = []
  setStructuredAgentSessionHost({
    automationRun: async (_sessionId: string, messageId: string) => snapshotOf(messageId),
    queuedSendAnswer: async () => null,
    currentWork: async () => ({ working: () => working.size > 0, hasActionablePrompt: () => false }),
    subscribeTurnCompletions: () => () => {},
    observeConversationPublications: (_id: string, observer: { next: (hint: unknown) => void }) => {
      const tell = (): void => observer.next({ kind: 'snapshot', journal: null, source: 'local' })
      publish.push(tell)
      queueMicrotask(tell)
      return () => {}
    }
  } as never)
})
afterEach(() => {
  vi.useRealTimers()
  setStructuredAgentSessionHost(null)
  waits.results = []
})

const runtime = {
  ensureStructuredAgentSessionHost: async () => {},
  openAgentSessionRecordStore: async () => ({
    getOperationRow: () => undefined,
    getConversation: () => ({ provider: 'codex', location: { workspaceId: 'ws-1' } })
  })
} as unknown as OrcaRuntimeService

it('is not over because the owner sleeps, and works on after the yes', async () => {
  waits.results = [
    () => new Promise((resolve) => setTimeout(() => resolve({ sessionId: 'chat-1', clientMessageId: 'yes', fingerprint: '' }), 10 * HOUR))
  ]
  working.add('yes')
  let result: { status: string } | null = null
  void observeWholeAutomationChatRun(runtime, run, new AbortController().signal, true).then((value) => (result = value))
  await vi.advanceTimersByTimeAsync(9 * HOUR)
  expect(result).toBeNull()
  await vi.advanceTimersByTimeAsync(2 * HOUR)
  expect(result).toBeNull()
  working.delete('yes')
  publish.at(-1)!()
  await vi.advanceTimersByTimeAsync(1000)
  expect(result).toMatchObject({ status: 'completed' })
})

it('a run taken up again after a long time off is still read before it is given up', async () => {
  vi.setSystemTime(START + 12 * HOUR)
  const pending = observeWholeAutomationChatRun(runtime, run, new AbortController().signal, true)
  await vi.advanceTimersByTimeAsync(1000)
  expect((await pending).status).toBe('completed')
})

it('an employee that never answers is still given up', async () => {
  working.add(automationRunOperationId(run, 'run-message'))
  const pending = observeWholeAutomationChatRun(runtime, run, new AbortController().signal, true)
  await vi.advanceTimersByTimeAsync(6 * HOUR + 1000)
  expect(await pending).toMatchObject({ status: 'dispatch_failed' })
})
