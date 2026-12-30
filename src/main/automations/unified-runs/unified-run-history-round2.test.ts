// Round 2 reproduction & regression tests for Unified Run History (Items 7, 8, 9, 10, 11, 12, 14):
// 7) Skipped runs (skipped_*) map to `skipped` ("没跑"), excluded from todaySummary.total
// 8) Stopped/canceled runs map to `stopped` ("已停止"), not `unspecified`
// 9) ztc-events wake_bot outcome derives from woken chat session (running/done/failed/stopped/unspecified), never blindly done; plain human summary
// 10) Delegations escalated/stalled/submitted distinguish owner vs manager ("等 <主管> 处理" / "等 <主管> 验收")
// 11) Zero internal codes (gate_escalated, reasoning_only_empty_response, raw run IDs) in reasons & CLI/native text in owner's UI language
// 12) sourceErrors localized plain sentence with raw error tucked into details
// 14) Trial scheduled AutomationRun (optional trial: true, trialKind) maps to `trial`, excluded from todaySummary.done
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoPipelineDefinition, PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoOrgStore } from '../../bots/pelago-org/pelago-org-store'
import { PelagoPipelinesStore } from '../../bots/pelago-pipelines/pelago-pipelines-store'
import { ZtcEventsStore } from '../../bots/ztc-events/ztc-events-store'
import {
  getRuntimeDesktopSurface,
  setRuntimeDesktopSurface
} from '../../runtime/construction/runtime-desktop-surface'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { formatUnifiedRunsText } from './unified-run-history-helpers'
import { queryUnifiedRunHistory } from './unified-run-history-service'

let dir: string
let orgStore: PelagoOrgStore
let pipeStore: PelagoPipelinesStore
let evtStore: ZtcEventsStore
let savedSurface: ReturnType<typeof getRuntimeDesktopSurface>

const BOT_LEAD = { id: 'bot-lead', name: '王主管', org: { role: 'lead' } } as unknown as Bot
const BOT_ALICE = { id: 'bot-alice', name: 'Alice', org: { role: 'member', managerBotId: 'bot-lead' } } as unknown as Bot

function makeAuto(id: string, name: string, botId: string): Automation {
  return {
    id,
    name,
    enabled: true,
    timezone: 'UTC',
    createdAt: 1_000,
    updatedAt: 1_000,
    bot: { botId }
  } as unknown as Automation
}

function makeAutoRun(
  overrides: Partial<AutomationRun> & { id: string; automationId: string } & {
    trial?: boolean
    trialKind?: string
  }
): AutomationRun {
  const now = overrides.createdAt ?? overrides.scheduledFor ?? Date.now()
  return {
    title: 'Run',
    scheduledFor: now,
    status: 'completed',
    trigger: 'scheduled',
    workspaceId: 'ws-1',
    workspaceDisplayName: 'Home',
    sessionKind: 'chat',
    chatSessionId: `sess-${overrides.id}`,
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: { format: 'plain_text', content: 'ok', capturedAt: now + 2_000, truncated: false },
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: now,
    dispatchedAt: now,
    createdAt: now,
    ...overrides
  } as AutomationRun
}

function makePipelineDef(id: string, name: string, ownerBotId: string): PelagoPipelineDefinition {
  return {
    pipelineId: id,
    name,
    description: '',
    version: 1,
    enabled: true,
    rootNode: {
      nodeId: 'n1',
      kind: 'sequence',
      children: [{ nodeId: 's1', kind: 'step', name: 'S1', botId: ownerBotId, promptTemplate: 'go' }]
    },
    defaultState: {},
    defaultWorktreeId: null,
    requiresWorkspace: false,
    schedule: null,
    maxTotalCostUsd: 5,
    maxDurationMs: 600_000,
    maxConcurrentRuns: 1,
    cooldownMs: 0,
    ownerBotId,
    createdAt: 1_000,
    updatedAt: 1_000
  } as unknown as PelagoPipelineDefinition
}

function makePipelineRun(
  overrides: Partial<PelagoPipelineRun> & { runId: string; pipelineId: string; pipelineName: string }
): PelagoPipelineRun {
  const ts = overrides.createdAt ?? Date.now()
  return {
    pipelineVersion: 1,
    status: 'completed',
    pausedReason: null,
    pauseRequested: false,
    triggerKind: 'schedule',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: null,
    correlationId: `corr-${overrides.runId}`,
    parentRunId: null,
    pipelineDepth: 0,
    dryRunSinks: false,
    modelOverrides: {},
    worktreeId: null,
    input: {},
    state: {},
    cursor: { currentNodeId: null, completedNodeIds: [], iterationCounts: {} },
    artifactIds: [],
    output: null,
    errorMessage: null,
    totalCostUsd: 0,
    startedAt: ts,
    updatedAt: ts + 1_000,
    settledAt: ts + 1_000,
    createdAt: ts,
    ...overrides
  } as unknown as PelagoPipelineRun
}

function makeRuntime(opts: {
  automations?: Automation[]
  runsByAuto?: Record<string, AutomationRun[]>
  pipeError?: Error
}): OrcaRuntimeService {
  return {
    bots: { list: () => [BOT_LEAD, BOT_ALICE] },
    listAutomations: () => opts.automations ?? [],
    listAutomationRuns: (automationId?: string) =>
      automationId ? (opts.runsByAuto?.[automationId] ?? []) : Object.values(opts.runsByAuto ?? {}).flat(),
    pelagoOrg: {
      hasActiveStoreStrict: async () => true,
      listDepartments: async () => [],
      listDelegationsKeyset: async (p: Parameters<PelagoOrgStore['listDelegationsKeyset']>[0]) =>
        orgStore.listDelegationsKeyset(p)
    },
    pelagoPipelines: {
      hasActiveStoreStrict: async () => {
        if (opts.pipeError) {
          throw opts.pipeError
        }
        return true
      },
      listDefinitions: async () => {
        if (opts.pipeError) {
          throw opts.pipeError
        }
        return pipeStore.listDefinitions(false)
      },
      listRunsKeyset: async (p: Parameters<PelagoPipelinesStore['listRunsKeyset']>[0]) => {
        if (opts.pipeError) {
          throw opts.pipeError
        }
        return pipeStore.listRunsKeyset(p)
      }
    },
    ztcEvents: {
      hasActiveStoreStrict: async () => true,
      engine: { listRules: async () => evtStore.listRules() },
      listDispatchesKeyset: async (p: Parameters<ZtcEventsStore['listDispatchesKeyset']>[0]) =>
        evtStore.listDispatchesKeyset(p)
    },
    pelagoArtifacts: { getManySummaries: async () => [] }
  } as unknown as OrcaRuntimeService
}

beforeEach(() => {
  savedSurface = getRuntimeDesktopSurface()
  dir = mkdtempSync(join(tmpdir(), 'pelago-unified-r2-'))
  orgStore = PelagoOrgStore.open(join(dir, 'pelago-org.sqlite'))
  pipeStore = PelagoPipelinesStore.open(join(dir, 'pelago-pipelines.sqlite'))
  evtStore = ZtcEventsStore.open(join(dir, 'ztc-events.sqlite'))
})

afterEach(() => {
  setRuntimeDesktopSurface(savedSurface)
  setStructuredAgentSessionHost(null)
  orgStore.dispose()
  pipeStore.dispose()
  evtStore.dispose()
  rmSync(dir, { recursive: true, force: true })
})

describe('Unified Run History — Round 2 accuracy & wording', () => {
  it('Items 7, 8 & 14: maps skipped_* to skipped (excluded from today total), canceled/stopped to stopped, and trial AutomationRuns to trial (excluded from done)', async () => {
    const now = Date.now()
    const auto = makeAuto('a1', 'Daily Check', BOT_ALICE.id)
    const runs: AutomationRun[] = [
      makeAutoRun({
        id: 'r-overlap',
        automationId: 'a1',
        status: 'skipped_unavailable',
        errorCode: 'overlapRunning',
        error: 'The previous run is still going.',
        createdAt: now - 10_000
      }),
      makeAutoRun({
        id: 'r-missed',
        automationId: 'a1',
        status: 'skipped_missed',
        errorCode: 'missedGraceWindow',
        error: 'Missed grace window',
        createdAt: now - 20_000
      }),
      makeAutoRun({
        id: 'r-paused-today',
        automationId: 'a1',
        status: 'skipped_unavailable',
        errorCode: 'needsOwnerPausedToday',
        error: 'Paused today',
        createdAt: now - 30_000
      }),
      makeAutoRun({
        id: 'r-stopped',
        automationId: 'a1',
        status: 'dispatch_failed',
        errorCode: 'stopped',
        error: 'Stopped by user',
        createdAt: now - 40_000
      }),
      makeAutoRun({
        id: 'r-trial-auto',
        automationId: 'a1',
        status: 'completed',
        outcome: 'achieved',
        trial: true,
        trialKind: 'dry_run',
        createdAt: now - 50_000
      }),
      makeAutoRun({
        id: 'r-done-real',
        automationId: 'a1',
        status: 'completed',
        outcome: 'achieved',
        createdAt: now - 60_000
      })
    ]

    pipeStore.upsertDefinition(makePipelineDef('p1', 'WF', BOT_ALICE.id))
    pipeStore.createRun(
      makePipelineRun({
        runId: 'pr-canceled',
        pipelineId: 'p1',
        pipelineName: 'WF',
        status: 'canceled',
        errorMessage: 'Canceled by owner.',
        createdAt: now - 45_000
      })
    )

    const delCanceled = orgStore.createDelegation(
      { assigneeBotId: BOT_ALICE.id, title: 'Canceled Task', body: 'work' },
      now - 46_000
    )
    orgStore.updateDelegation(
      delCanceled.delegationId,
      { status: 'canceled', settledAt: now - 45_500 },
      now - 45_500
    )

    const page = await queryUnifiedRunHistory(
      makeRuntime({ automations: [auto], runsByAuto: { a1: runs } }),
      null,
      { limit: 50, now }
    )

    const byId = new Map(page.items.map((item) => [item.id, item]))
    expect(byId.get('auto:r-overlap')?.outcome).toBe('skipped')
    expect(byId.get('auto:r-missed')?.outcome).toBe('skipped')
    expect(byId.get('auto:r-paused-today')?.outcome).toBe('skipped')
    expect(byId.get('auto:r-stopped')?.outcome).toBe('stopped')
    expect(byId.get('pipe:pr-canceled')?.outcome).toBe('stopped')
    expect(byId.get(`del:${delCanceled.delegationId}`)?.outcome).toBe('stopped')
    expect(byId.get('auto:r-trial-auto')?.outcome).toBe('trial')
    expect(byId.get('auto:r-trial-auto')?.isTrial).toBe(true)

    // 3 skipped runs are excluded from todaySummary.total! Remaining 5: stopped(3), trial(1), done(1).
    expect(page.todaySummary.total).toBe(5)
    // Trial run MUST NOT increment todaySummary.done!
    expect(page.todaySummary.done).toBe(1)
  })

  it('Item 9: wake_bot derives outcome from woken session (never blindly done) and replaces internal summary wording', async () => {
    const now = Date.now()
    evtStore.upsertRule({
      id: 'rule-wake',
      name: 'Issue Alert',
      enabled: true,
      eventTypes: ['github.issue'],
      routes: [
        {
          id: 'rt-1',
          name: 'Wake Alice',
          action: { kind: 'wake_bot', botId: BOT_ALICE.id, target: 'new_chat', prompt: 'Check' }
        }
      ] as never
    })
    const addWake = (dispatchId: string, sessionId: string, startedAt: number) => {
      evtStore.appendEvent({
        eventId: `e-${dispatchId}`,
        type: 'github.issue',
        source: 'github',
        correlationId: `c-${dispatchId}`,
        rootKey: `rk-${dispatchId}`,
        depth: 0,
        payload: {},
        result: {},
        occurredAt: startedAt
      })
      evtStore.appendDispatch({
        dispatchId,
        eventId: `e-${dispatchId}`,
        ruleId: 'rule-wake',
        ruleName: 'Issue Alert',
        routeId: 'rt-1',
        routeName: 'Wake Alice',
        correlationId: `c-${dispatchId}`,
        actionKind: 'wake_bot',
        status: 'ok',
        summary: `Started chat ${sessionId} for bot Alice`,
        metadata: { botId: BOT_ALICE.id, sessionId, target: 'new_chat' },
        startedAt,
        finishedAt: startedAt + 500
      })
    }

    addWake('d-running', 'sess-wake-running', now - 10_000)
    addWake('d-done', 'sess-wake-done', now - 20_000)
    addWake('d-failed', 'sess-wake-failed', now - 30_000)
    addWake('d-unknown', 'sess-wake-missing', now - 40_000)

    const records: Record<string, unknown> = {
      'sess-wake-running': {
        sessionId: 'sess-wake-running',
        lastTurn: { state: 'open', at: now - 9_500 },
        lease: { claimStatus: 'live' }
      },
      'sess-wake-done': {
        sessionId: 'sess-wake-done',
        lastTurn: { state: 'settled', outcome: 'success', at: now - 18_000 },
        lease: { claimStatus: 'released' }
      },
      'sess-wake-failed': {
        sessionId: 'sess-wake-failed',
        lastTurn: { state: 'settled', outcome: 'failure', at: now - 28_000 },
        lease: { claimStatus: 'released' }
      }
    }
    setStructuredAgentSessionHost({
      deps: { store: { getRecord: (id: string) => records[id] ?? null } },
      readStatusSummary: (id: string) =>
        id === 'sess-wake-running' ? { status: 'working' } : { status: 'idle' }
    } as never)

    const page = await queryUnifiedRunHistory(makeRuntime({}), null, { limit: 20, now })
    const byId = new Map(page.items.map((item) => [item.id, item]))
    expect(byId.get('evt:d-running')?.outcome).toBe('running')
    expect(byId.get('evt:d-done')?.outcome).toBe('done')
    expect(byId.get('evt:d-failed')?.outcome).toBe('failed')
    expect(byId.get('evt:d-unknown')?.outcome).toBe('unspecified')

    // Internal "Started chat <id> for bot Alice" MUST be human-readable without sessionId!
    const summary = byId.get('evt:d-running')?.summary ?? ''
    expect(summary).not.toContain('sess-wake-running')
    expect(summary).not.toMatch(/^Started chat /)
  })

  it('Item 10: delegations distinguish owner vs manager on escalated, stalled, and submitted', async () => {
    const now = Date.now()
    const delOwnerStalled = orgStore.createDelegation(
      { issuerBotId: null, assigneeBotId: BOT_ALICE.id, title: 'Owner Stalled', body: 'x' },
      now - 10_000
    )
    orgStore.updateDelegation(delOwnerStalled.delegationId, { status: 'stalled' }, now - 9_000)

    const delMgrEscalated = orgStore.createDelegation(
      { issuerBotId: BOT_LEAD.id, assigneeBotId: BOT_ALICE.id, title: 'Team Escalated', body: 'x' },
      now - 20_000
    )
    orgStore.updateDelegation(delMgrEscalated.delegationId, { status: 'escalated' }, now - 19_000)

    const delMgrSubmitted = orgStore.createDelegation(
      { issuerBotId: BOT_LEAD.id, assigneeBotId: BOT_ALICE.id, title: 'Team Submitted', body: 'x' },
      now - 30_000
    )
    orgStore.updateDelegation(delMgrSubmitted.delegationId, { status: 'submitted', summary: 'Ready' }, now - 29_000)

    const page = await queryUnifiedRunHistory(makeRuntime({}), null, { limit: 20, now })
    const byId = new Map(page.items.map((i) => [i.id, i]))

    expect(byId.get(`del:${delOwnerStalled.delegationId}`)?.outcome).toBe('needs_owner')
    expect(byId.get(`del:${delMgrEscalated.delegationId}`)?.outcome).not.toBe('needs_owner')
    expect((byId.get(`del:${delMgrEscalated.delegationId}`) as { waitingFor?: unknown })?.waitingFor).toEqual({
      kind: 'handle',
      botId: BOT_LEAD.id,
      botName: '王主管'
    })
    expect(byId.get(`del:${delMgrSubmitted.delegationId}`)?.outcome).not.toBe('done')
    expect((byId.get(`del:${delMgrSubmitted.delegationId}`) as { waitingFor?: unknown })?.waitingFor).toEqual({
      kind: 'review',
      botId: BOT_LEAD.id,
      botName: '王主管'
    })
    // Only the owner-issued stalled delegation counts toward owner's needsOwner!
    expect(page.todaySummary.needsOwner).toBe(1)
    expect(page.todaySummary.done).toBe(0)
  })

  it('Items 11 & 12: strips internal codes (gate_escalated, reasoning_only_empty_response) and formats CLI/tool output in owner UI language', async () => {
    const now = Date.now()
    // Simulate Chinese owner UI language on host desktop surface.
    const zhDict: Record<string, string> = {
      'ztc.org.delegation.systemError.emptyAnswer': '这次只想了想，没有写出回答。',
      'automations.unifiedRuns.pausedReason.gateEscalated': '检查未通过，需要你决定。',
      'automations.unifiedRuns.kind.workflow': '工作流',
      'automations.unifiedRuns.sourceLoadFailed': '{{source}}的记录没读出来，其余照常显示'
    }
    setRuntimeDesktopSurface({
      ...savedSurface,
      translateNotification: (key, english, params) => {
        const tpl = zhDict[key] ?? english
        return tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params?.[k] ?? ''))
      }
    })

    const auto = makeAuto('a1', '日报', BOT_ALICE.id)
    const runs: AutomationRun[] = [
      makeAutoRun({
        id: 'r-empty',
        automationId: 'a1',
        status: 'dispatch_failed',
        error: 'reasoning_only_empty_response: model produced 0 visible characters',
        createdAt: now - 5_000
      })
    ]
    pipeStore.upsertDefinition(makePipelineDef('p1', '发布流程', BOT_ALICE.id))
    pipeStore.createRun(
      makePipelineRun({
        runId: 'pr-gate',
        pipelineId: 'p1',
        pipelineName: '发布流程',
        status: 'input-required',
        pausedReason: 'gate_escalated',
        createdAt: now - 10_000
      })
    )

    const page = await queryUnifiedRunHistory(
      makeRuntime({ automations: [auto], runsByAuto: { a1: runs } }),
      null,
      { limit: 20, now }
    )
    const emptyItem = page.items.find((i) => i.id === 'auto:r-empty')!
    const gateItem = page.items.find((i) => i.id === 'pipe:pr-gate')!

    expect(emptyItem.errorText).not.toContain('reasoning_only_empty_response')
    expect(emptyItem.errorText).toContain('这次只想了想')
    expect(gateItem.needsText).not.toContain('gate_escalated')
    expect(gateItem.needsText).toContain('检查未通过')

    // Partial source failure in CLI text uses plain localized sentence.
    const errPage = await queryUnifiedRunHistory(
      makeRuntime({ automations: [auto], runsByAuto: { a1: runs }, pipeError: new Error('SQLITE_BUSY') }),
      null,
      { limit: 20, now }
    )
    const cliText = formatUnifiedRunsText(errPage)
    expect(cliText).toContain('工作流的记录没读出来，其余照常显示')
    expect(cliText).not.toContain('reasoning_only_empty_response')
  })
})
