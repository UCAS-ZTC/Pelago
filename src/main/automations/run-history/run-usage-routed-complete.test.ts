import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { AgentJournalSnapshot } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { Bot } from '../../../shared/bot-types'
import type * as LedgerStoreModule from '../../bots/pelago-model-routing/pelago-model-ledger-store'
import { PelagoModelLedgerStore } from '../../bots/pelago-model-routing/pelago-model-ledger-store'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { runBotAutomationWatch } from '../bot-automation-outcome-flow'
import { automationRunOperationId } from '../launch/automation-run-operation'
import { clearAutomationRunResultRegistryForTests } from './automation-run-result-registry'
import { collectAutomationRunUsage } from './run-usage-collection'

const state = vi.hoisted(() => ({ ledger: null as LedgerStoreModule.PelagoModelLedgerStore | null }))
vi.mock('../../runtime/orchestration/addressing/session-lineage/structured-session-lineage', () => ({
  readAgentSessionRecordStore: () => null
}))
vi.mock('../../bots/pelago-model-routing/pelago-model-ledger-store', async (importOriginal) => {
  const original = await importOriginal<typeof LedgerStoreModule>()
  const remote = {
    readSessionUsage: async (
      ...args: Parameters<LedgerStoreModule.PelagoModelLedgerStore['readSessionUsage']>
    ) => state.ledger!.readSessionUsage(...args),
    readSessionsUsage: async (
      ...args: Parameters<LedgerStoreModule.PelagoModelLedgerStore['readSessionsUsage']>
    ) => state.ledger!.readSessionsUsage(...args),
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
const SESSION = 'chat-usage-1'

const BOT = {
  id: 'bot-usage-1',
  name: 'Finance Bot',
  agent: 'pelago-direct',
  folderWorkspaceId: 'fw-usage-1'
} as unknown as Bot

function makeAutomation(agentId: Automation['agentId']): Automation {
  return {
    id: 'auto-usage-1',
    name: 'Expense Check',
    agentId,
    executionTargetType: 'local',
    timezone: 'UTC',
    bot: { botId: BOT.id, runsIn: 'new', resultsTo: 'chat' }
  } as unknown as Automation
}

function makeRun(id = 'run-usage-1'): AutomationRun {
  return {
    id,
    automationId: 'auto-usage-1',
    title: 'Expense Check #1',
    scheduledFor: NOW,
    status: 'completed',
    trigger: 'scheduled',
    workspaceId: 'folder:fw-usage-1',
    sessionKind: 'chat',
    chatSessionId: SESSION,
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: null,
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: NOW,
    dispatchedAt: NOW,
    createdAt: NOW
  }
}

type TurnSpec = { id: string; message: string; from: number; to: number }

function installJournal(turns: readonly TurnSpec[]): void {
  const snapshot = {
    sessionId: SESSION,
    submissions: turns.map(({ message }) => ({
      clientMessageId: message,
      fence: 1,
      payloadFingerprint: 'fp',
      dispatchState: 'accepted',
      providerItemId: null,
      reason: null
    })),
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
    deps: { store: { getRecord: () => null, listRecords: () => [] } },
    journalReads: async () => ({
      operationWindow: async ({ operationIds }: { operationIds: readonly string[] }) => {
        const wanted = new Set(operationIds)
        const matchingSubmissions = snapshot.submissions.filter((s) => wanted.has(s.clientMessageId))
        const matchingUserIds = new Set(
          matchingSubmissions.map((s) => agentJournalSubmissionKey(s.clientMessageId))
        )
        const matchingItems = snapshot.items.filter((item) => {
          if (matchingUserIds.has(item.itemId)) {
            return true
          }
          const body = item.body as { kind?: string; userItemId?: string }
          return body.kind === 'turn' && Boolean(body.userItemId && matchingUserIds.has(body.userItemId))
        })
        return {
          snapshot: {
            ...snapshot,
            submissions: matchingSubmissions,
            items: matchingItems
          } as unknown as AgentJournalSnapshot,
          complete: true
        }
      }
    })
  } as never)
}

function recordUsage(input: {
  id: string
  createdAt: number
  inputTokens: number
  outputTokens: number
  costUsd: number
  agent?: string
  model?: string
}): void {
  state.ledger!.recordUsageEvent({
    id: input.id,
    botId: BOT.id,
    sessionId: SESSION,
    agent: input.agent ?? 'pelago-direct',
    model: input.model ?? 'gateway/model-a',
    tier: 'balanced',
    billingKind: 'api',
    quotaWeight: 1,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    costUsd: input.costUsd,
    costBasis: 'measured',
    routingSource: 'user',
    createdAt: input.createdAt
  })
}

describe('routed automation usage covers Claude via Model Routing Center and multi-turn runs without double counting', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW + 120_000, toFake: ['Date'] })
    state.ledger = PelagoModelLedgerStore.open(':memory:')
  })

  afterEach(() => {
    vi.useRealTimers()
    setStructuredAgentSessionHost(null)
    clearAutomationRunResultRegistryForTests()
    state.ledger?.close()
    state.ledger = null
  })

  it('counts a Claude automation routed through Model Routing Center from the ledger without double counting claudeUsage', async () => {
    const run = makeRun('run-claude-routed')
    const openMsg = automationRunOperationId(run, 'run-message')
    installJournal([{ id: 'turn-claude-1', message: openMsg, from: NOW + 1_000, to: NOW + 5_000 }])
    recordUsage({
      id: 'req-claude-routed-1',
      createdAt: NOW + 2_500,
      inputTokens: 500,
      outputTokens: 150,
      costUsd: 0.025,
      agent: 'claude',
      model: 'custom-proxy/claude-sonnet'
    })

    const claudeScanner = vi.fn(async () => ({
      status: 'known' as const,
      provider: 'claude' as const,
      model: 'native-claude',
      inputTokens: 999,
      outputTokens: 999,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningOutputTokens: null,
      totalTokens: 1998,
      estimatedCostUsd: 9.99,
      estimatedCostSource: 'api_equivalent' as const,
      providerSessionId: 'native-sess',
      attribution: 'provider_session_time_window' as const,
      collectedAt: NOW + 10_000,
      unavailableReason: null,
      unavailableMessage: null
    }))

    const usage = await collectAutomationRunUsage({
      automation: makeAutomation('claude'),
      run,
      claudeUsage: { getAutomationRunUsage: claudeScanner },
      codexUsage: null
    })

    expect(usage).toMatchObject({
      status: 'known',
      provider: 'claude',
      model: 'custom-proxy/claude-sonnet',
      inputTokens: 500,
      outputTokens: 150,
      totalTokens: 650,
      estimatedCostUsd: 0.025
    })
    expect(claudeScanner).not.toHaveBeenCalled()
  })

  it('sums opening turn, approval continuation turn, and outcome-followup turn completely with zero double counting across overlapping windows', async () => {
    const automation = makeAutomation('pelago-direct')
    const run = makeRun('run-multi-turn-1')
    const openMsg = automationRunOperationId(run, 'run-message')
    const contMsg = 'tool-approval-cont-1'
    const followupMsg = automationRunOperationId(run, 'outcome-followup')

    // Drive the real bot automation watch through Turn 1 -> approval continuation -> outcome-followup.
    let nextCalled = 0
    await runBotAutomationWatch({
      turns: {
        next: async () => ({ outcome: 'success', message: 'Requesting approval first.' }),
        dispose: () => {}
      },
      send: { sessionId: SESSION, clientMessageId: openMsg, fingerprint: 'fp' },
      automation,
      run,
      bot: BOT,
      now: NOW,
      outcomeHooks: {
        enabled: true,
        nextResultMessage: async () => {
          nextCalled += 1
          return nextCalled === 1
            ? { sessionId: SESSION, clientMessageId: contMsg, fingerprint: 'fp' }
            : null
        }
      },
      sessions: {
        sendToSession: async (_bot, sessionId, _text, fields) => ({
          sessionId,
          clientMessageId: fields?.messageId ?? followupMsg,
          fingerprint: 'fp'
        }),
        release: async () => {}
      },
      watchFresh: async () => ({
        next: async () => ({ outcome: 'success', message: 'Completed after approval.' }),
        dispose: () => {}
      }),
      gateOpen: () => true,
      releaseOwnChat: false,
      deliver: async () => ({ status: 'completed' }),
      withdrawnError: () => 'withdrawn'
    })

    // Layout: earlier unrelated turn, opening turn, continuation turn starting only 200ms after opening ended
    // (inside GATEWAY_USAGE_WAIT_MS = 500ms!), outcome-followup turn, and later unrelated turn.
    const EARLIER: TurnSpec = { id: 't-earlier', message: 'owner-before', from: NOW - 30_000, to: NOW - 5_000 }
    const OPEN: TurnSpec = { id: 't-open', message: openMsg, from: NOW + 1_000, to: NOW + 10_000 }
    const CONT: TurnSpec = { id: 't-cont', message: contMsg, from: NOW + 10_200, to: NOW + 20_000 }
    const FOLLOW: TurnSpec = { id: 't-follow', message: followupMsg, from: NOW + 20_100, to: NOW + 25_000 }
    const LATER: TurnSpec = { id: 't-later', message: 'owner-after', from: NOW + 30_000, to: NOW + 40_000 }
    installJournal([EARLIER, OPEN, CONT, FOLLOW, LATER])

    recordUsage({ id: 'req-earlier', createdAt: NOW - 10_000, inputTokens: 9_000, outputTokens: 0, costUsd: 9 })
    recordUsage({ id: 'req-open', createdAt: NOW + 5_000, inputTokens: 100, outputTokens: 20, costUsd: 0.1 })
    // Boundary call inside OPEN.to + 500 AND >= CONT.from: MUST be counted exactly ONCE!
    recordUsage({ id: 'req-cont-edge', createdAt: NOW + 10_300, inputTokens: 200, outputTokens: 40, costUsd: 0.2 })
    // Main continuation call well outside OPEN.to + 500: MUST be counted!
    recordUsage({ id: 'req-cont-main', createdAt: NOW + 15_000, inputTokens: 120, outputTokens: 30, costUsd: 0.12 })
    recordUsage({ id: 'req-follow', createdAt: NOW + 22_000, inputTokens: 50, outputTokens: 10, costUsd: 0.05 })
    recordUsage({ id: 'req-later', createdAt: NOW + 35_000, inputTokens: 8_000, outputTokens: 0, costUsd: 8 })

    const usage = await collectAutomationRunUsage({
      automation,
      run,
      claudeUsage: null,
      codexUsage: null
    })

    expect(usage).toMatchObject({
      status: 'known',
      provider: 'pelago-direct',
      inputTokens: 470,
      outputTokens: 100,
      totalTokens: 570,
      estimatedCostUsd: 0.47
    })
  })
})
