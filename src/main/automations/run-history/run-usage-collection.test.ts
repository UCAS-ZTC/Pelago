import { afterEach, expect, it, vi } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { agentSessionConversationView } from '../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { claudeProviderHandle } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { agentSessionRecordFixture } from '../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { resolveAutomationRunUsage } from '../../claude-usage/claude-usage-automation-attribution'
import {
  BOT_CLAUDE_SESSION_ID,
  BOT_FOLDER_WORKSPACE_ID,
  BOT_RUN_COMPLETED_AT,
  BOT_RUN_STARTED_AT,
  botRunClaudeUsageState,
  claudeUsageStateAccess
} from '../../claude-usage/claude-usage-automation-attribution.test-fixture'
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { readAutomationRunOwnTurn } from './run-own-turn'
import { collectAutomationRunUsage } from './run-usage-collection'

vi.mock('./run-own-turn', () => ({ readAutomationRunOwnTurn: vi.fn() }))

const readSessionUsage = vi.hoisted(() => vi.fn())
vi.mock('../../bots/pelago-model-routing/pelago-model-ledger-store', () => ({
  getHostModelLedgerRemote: () => ({ readSessionUsage })
}))

vi.mock(
  '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage',
  () => ({
    readAgentSessionRecordStore: vi.fn()
  })
)

afterEach(() => {
  vi.useRealTimers()
})

const AUTOMATION: Automation = {
  id: 'a-1',
  name: 'Scout',
  prompt: 'Look around',
  precheck: null,
  agentId: 'claude',
  runContext: null,
  projectId: 'repo-1',
  executionTargetType: 'local',
  executionTargetId: 'local',
  schedulerOwner: 'local_host_service',
  workspaceMode: 'existing',
  workspaceId: BOT_FOLDER_WORKSPACE_ID,
  baseBranch: null,
  reuseSession: false,
  timezone: 'UTC',
  rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
  dtstart: 1,
  enabled: true,
  nextRunAt: 2,
  missedRunPolicy: 'run_once_within_grace',
  missedRunGraceMinutes: 720,
  createdAt: 1,
  updatedAt: 1
}

const CHAT_RUN: AutomationRun = {
  id: 'run-1',
  automationId: 'a-1',
  title: 'Scout #1',
  scheduledFor: 10,
  status: 'completed',
  trigger: 'scheduled',
  workspaceId: BOT_FOLDER_WORKSPACE_ID,
  sessionKind: 'chat',
  chatSessionId: 'session-alpha-1',
  terminalSessionId: null,
  terminalPaneKey: null,
  terminalPtyId: null,
  outputSnapshot: null,
  precheckResult: null,
  usage: null,
  error: null,
  startedAt: BOT_RUN_STARTED_AT,
  dispatchedAt: BOT_RUN_STARTED_AT,
  createdAt: 10
}

it("matches a chat run's Claude usage by the head of its record's provider handle chain", async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: BOT_RUN_COMPLETED_AT })
  const record = agentSessionRecordFixture()
  const view = agentSessionConversationView({
    ...record,
    providerHandleChain: [
      ...record.providerHandleChain,
      {
        linkId: 'link-2',
        origin: 'resumed',
        mintedAtFence: record.lease.runtimeFence,
        observedAt: 2_000,
        handle: claudeProviderHandle(BOT_CLAUDE_SESSION_ID, null)
      }
    ]
  })
  vi.mocked(readAgentSessionRecordStore).mockReturnValue({
    getRecord: (sessionId) => (sessionId === view.sessionId ? view : null),
    listRecords: () => [view]
  })
  const state = botRunClaudeUsageState()

  const usage = await collectAutomationRunUsage({
    automation: AUTOMATION,
    run: CHAT_RUN,
    claudeUsage: {
      getAutomationRunUsage: (input) =>
        resolveAutomationRunUsage(input, claudeUsageStateAccess(state))
    },
    codexUsage: null
  })

  expect(usage).toMatchObject({
    status: 'known',
    providerSessionId: BOT_CLAUDE_SESSION_ID,
    totalTokens: 1500
  })
})

it('reads what a built-in agent run spent from the Model Routing Center', async () => {
  vi.mocked(readAutomationRunOwnTurn).mockResolvedValue({
    kind: 'own',
    turnId: 'turn-1',
    startedAt: BOT_RUN_STARTED_AT + 10,
    completedAt: BOT_RUN_COMPLETED_AT
  })
  const collect = () =>
    collectAutomationRunUsage({
      automation: { ...AUTOMATION, agentId: 'pelago-direct' } as Automation,
      run: CHAT_RUN,
      claudeUsage: null,
      codexUsage: null
    })
  readSessionUsage.mockResolvedValueOnce({
    calls: 3,
    countedCalls: 3,
    model: 'gateway/model',
    inputTokens: 100,
    outputTokens: 20,
    cacheReadTokens: 30,
    cacheWriteTokens: 5,
    costUsd: 0.12
  })
  expect(await collect()).toMatchObject({
    status: 'known',
    provider: 'pelago-direct',
    model: 'gateway/model',
    totalTokens: 155,
    estimatedCostUsd: 0.12
  })
  expect(readSessionUsage).toHaveBeenCalledWith(
    'session-alpha-1',
    BOT_RUN_STARTED_AT + 10,
    BOT_RUN_COMPLETED_AT + 500,
    'turn-1'
  )
  readSessionUsage.mockResolvedValueOnce(null)
  expect(await collect()).toMatchObject({ status: 'unavailable', unavailableReason: 'no_matching_session' })
})

it('reads Codex Model Routing Center usage from the ledger before falling back to local Codex logs', async () => {
  vi.mocked(readAutomationRunOwnTurn).mockResolvedValue({
    kind: 'own',
    turnId: 'turn-codex-1',
    startedAt: BOT_RUN_STARTED_AT + 10,
    completedAt: BOT_RUN_COMPLETED_AT
  })
  readSessionUsage.mockResolvedValueOnce({
    calls: 2,
    model: 'ztc-fuse/gpt-5-codex',
    inputTokens: 400,
    outputTokens: 120,
    cacheReadTokens: 80,
    cacheWriteTokens: 0,
    costUsd: 0.045,
    countedCalls: 2
  })
  const codexScanner = vi.fn()
  const usage = await collectAutomationRunUsage({
    automation: { ...AUTOMATION, agentId: 'codex' } as Automation,
    run: CHAT_RUN,
    claudeUsage: null,
    codexUsage: { getAutomationRunUsage: codexScanner }
  })
  expect(usage).toMatchObject({
    status: 'known',
    provider: 'codex',
    model: 'ztc-fuse/gpt-5-codex',
    totalTokens: 600,
    estimatedCostUsd: 0.045,
    estimatedCostSource: 'api_equivalent'
  })
  expect(codexScanner).not.toHaveBeenCalled()
})

it('counts an Antigravity run only where its calls were counted, never from how full its window is', async () => {
  const collect = (used: object | null) => {
    vi.mocked(readAutomationRunOwnTurn).mockResolvedValueOnce({
      kind: 'own',
      turnId: 'turn-agy',
      startedAt: BOT_RUN_STARTED_AT,
      completedAt: BOT_RUN_COMPLETED_AT
    })
    readSessionUsage.mockResolvedValueOnce(used)
    return collectAutomationRunUsage({
      automation: { ...AUTOMATION, agentId: 'antigravity' } as Automation,
      run: CHAT_RUN,
      claudeUsage: null,
      codexUsage: null
    })
  }
  const used = {
    calls: 1,
    model: 'gemini-3-pro',
    inputTokens: 1200,
    outputTokens: 300,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0.01
  }
  const unknown = {
    status: 'unavailable',
    provider: 'antigravity',
    totalTokens: null,
    unavailableMessage: 'Antigravity runs on its own login and does not say what a run used.'
  }
  expect(await collect({ ...used, countedCalls: 0 })).toMatchObject(unknown)
  expect(await collect(null)).toMatchObject(unknown)
  expect(await collect({ ...used, countedCalls: 1 })).toMatchObject({
    status: 'known',
    provider: 'antigravity',
    totalTokens: 1500
  })
})
