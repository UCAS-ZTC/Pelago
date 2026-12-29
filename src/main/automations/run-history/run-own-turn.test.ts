// A chat keeps answering others around a run, so the run's usage is that of its own turn alone.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { AgentJournalSnapshot } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type * as LedgerStoreModule from '../../bots/pelago-model-routing/pelago-model-ledger-store'
import { PelagoModelLedgerStore } from '../../bots/pelago-model-routing/pelago-model-ledger-store'
import { persistModelFabricUsageRecord } from '../../model-fabric/model-fabric-usage-costing'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { automationRunOperationId } from '../launch/automation-run-operation'
import { collectAutomationRunUsage } from './run-usage-collection'

const state = vi.hoisted(() => ({ ledger: null as LedgerStoreModule.PelagoModelLedgerStore | null }))
vi.mock('../../bots/pelago-model-routing/pelago-model-ledger-store', async (importOriginal) => {
  const original = await importOriginal<typeof LedgerStoreModule>()
  const remote = {
    readSessionUsage: async (
      ...args: Parameters<LedgerStoreModule.PelagoModelLedgerStore['readSessionUsage']>
    ) => state.ledger!.readSessionUsage(...args),
    recordUsageEvent: async (
      event: Parameters<LedgerStoreModule.PelagoModelLedgerStore['recordUsageEvent']>[0]
    ) => state.ledger!.recordUsageEvent(event)
  }
  return {
    ...original,
    getHostModelLedgerRemote: () => remote,
    getHostModelLedgerStore: () => state.ledger,
    resolveModelLedgerRemote: () => remote
  }
})

const NOW = Date.parse('2026-12-01T09:00:00Z')
const SESSION = 'chat-1'
const automation = {
  id: 'auto-1',
  agentId: 'pelago-direct',
  executionTargetType: 'local',
  bot: { botId: 'bot-1' }
} as unknown as Automation
const run = {
  id: 'run-1',
  automationId: 'auto-1',
  status: 'completed',
  sessionKind: 'chat',
  chatSessionId: SESSION,
  startedAt: NOW,
  createdAt: NOW
} as unknown as AutomationRun
const runMessage = automationRunOperationId(run, 'run-message')

type Turn = { id: string; message: string; from: number; to: number }
/** The run queued behind a turn that was still working, and a third came right after it. */
const EARLIER: Turn = { id: 'earlier', message: 'm-earlier', from: NOW - 60_000, to: NOW + 20_000 }
const OWN: Turn = { id: 'own', message: runMessage, from: NOW + 21_000, to: NOW + 40_000 }
const LATER: Turn = { id: 'later', message: 'm-later', from: NOW + 41_000, to: NOW + 55_000 }

function installChat(turns: readonly Turn[], extraSubmissions: readonly unknown[] = []): void {
  const snapshot = {
    sessionId: SESSION,
    submissions: [
      ...turns.map(({ message }) => ({
        clientMessageId: message,
        fence: 1,
        payloadFingerprint: 'fp',
        dispatchState: 'accepted',
        providerItemId: null,
        reason: null
      })),
      ...extraSubmissions
    ],
    items: turns.flatMap(({ id, message, from, to }) => [
      {
        itemId: agentJournalSubmissionKey(message),
        body: { kind: 'message', role: 'user', blocks: [] }
      },
      {
        itemId: `row-${id}`,
        body: {
          kind: 'turn',
          turnId: id,
          state: 'completed',
          outcome: 'success',
          userItemId: agentJournalSubmissionKey(message),
          startedAt: from,
          completedAt: to
        }
      }
    ])
  } as unknown as AgentJournalSnapshot
  setStructuredAgentSessionHost({
    deps: { store: {} },
    journalReads: async () => ({ operationWindow: async () => ({ snapshot, complete: true }) })
  } as never)
}

const record = (
  id: string,
  createdAt: number,
  inputTokens: number,
  costBasis: 'measured' | 'unmetered' = 'measured'
) =>
  state.ledger!.recordUsageEvent({
    id,
    botId: 'bot-1',
    sessionId: SESSION,
    agent: 'pelago-direct',
    model: 'gateway/model',
    tier: 'economy',
    billingKind: 'api',
    quotaWeight: 1,
    inputTokens,
    outputTokens: 0,
    costUsd: 0,
    costBasis,
    routingSource: 'user',
    createdAt
  })

const collect = () =>
  collectAutomationRunUsage({ automation, run, claudeUsage: null, codexUsage: null })

beforeEach(() => {
  vi.useFakeTimers({ now: NOW + 60_000, toFake: ['Date'] })
  state.ledger = PelagoModelLedgerStore.open(':memory:')
})

afterEach(() => {
  vi.useRealTimers()
  setStructuredAgentSessionHost(null)
  state.ledger?.close()
  state.ledger = null
})

it('counts the calls of its own turn, not of the turns before and after it', async () => {
  installChat([EARLIER, OWN, LATER])
  record('req-earlier', EARLIER.to - 5_000, 1_000)
  record('req-own-1', OWN.from + 1_000, 10)
  // The gateway may report the last call just after the turn's end.
  record('req-own-2', OWN.to + 200, 5)
  record('req-later', LATER.to, 2_000)
  expect(await collect()).toMatchObject({ status: 'known', inputTokens: 15 })
})

it("counts its own turn's total and no other's where the gateway measured nothing", async () => {
  installChat([EARLIER, OWN])
  record(`turn:${SESSION}:earlier`, EARLIER.to + 2_000, 1_000)
  record(`turn:${SESSION}:own`, OWN.to + 3_000, 7)
  expect(await collect()).toMatchObject({ status: 'known', inputTokens: 7 })
})

it("never gives the guess for a turn on an engine's own login as what the run used", async () => {
  installChat([OWN])
  record(`turn:${SESSION}:own`, OWN.to + 3_000, 7, 'unmetered')
  expect(await collect()).toMatchObject({ status: 'unavailable', totalTokens: null })
})

it('has no usage of its own when another message was answered in the same turn', async () => {
  installChat(
    [OWN],
    [
      {
        clientMessageId: 'm-steer',
        dispatchState: 'accepted',
        payloadFingerprint: 'fp',
        providerItemId: null,
        answeredInTurn: { turnItemId: 'row-own', via: 'steer' }
      }
    ]
  )
  record('req-own-1', OWN.from + 1_000, 10)
  expect(await collect()).toMatchObject({
    status: 'unavailable',
    unavailableReason: 'ambiguous_session'
  })
})

it('counts nothing when its turn cannot be found', async () => {
  installChat([EARLIER])
  record('req-earlier', EARLIER.to - 5_000, 1_000)
  expect(await collect()).toMatchObject({
    status: 'unavailable',
    unavailableReason: 'no_matching_session'
  })
})

it('dates a gateway call by when it ended, however late its row is written', async () => {
  installChat([OWN, LATER])
  vi.setSystemTime(OWN.to)
  let providerRead = (): void => {}
  const written = persistModelFabricUsageRecord(
    { getProvider: () => new Promise((resolve) => (providerRead = () => resolve(null))) } as never,
    null,
    {
      requestId: 'req-own',
      sessionId: SESSION,
      agent: 'pelago-direct',
      providerId: 'gateway',
      modelId: 'model',
      protocol: 'openai-chat',
      routingSource: 'user',
      usage: { inputTokens: 9, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }
    } as never,
    true
  )
  vi.setSystemTime(LATER.to)
  providerRead()
  expect(await written).toBe(true)
  expect(await collect()).toMatchObject({ status: 'known', inputTokens: 9 })
})
