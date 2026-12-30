// Tests for Unified Run History (Part I): cross-source merge, keyset pagination at scale,
// partial-failure isolation, 7 outcomes, honest unknown cost, deliverables, role scoping, and parity.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { Bot } from '../../../shared/bot-types'
import {
  compareUnifiedRunsDesc,
  UNIFIED_RUN_OUTCOMES,
  type UnifiedRunItem
} from '../../../shared/automations/unified-run-history'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoOrgStore } from '../../bots/pelago-org/pelago-org-store'
import { PelagoPipelinesStore } from '../../bots/pelago-pipelines/pelago-pipelines-store'
import { ZtcEventsStore } from '../../bots/ztc-events/ztc-events-store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { queryUnifiedRunHistory } from './unified-run-history-service'

let dir: string
let orgStore: PelagoOrgStore
let pipeStore: PelagoPipelinesStore
let evtStore: ZtcEventsStore

const BOT_CHIEF = {
  id: 'bot-chief',
  name: 'Chief',
  org: { role: 'chief' }
} as unknown as Bot
const BOT_LEAD = {
  id: 'bot-lead',
  name: 'Lead',
  org: { role: 'lead', managerBotId: 'bot-chief' }
} as unknown as Bot
const BOT_MEMBER_A = {
  id: 'bot-a',
  name: 'Alice',
  org: { role: 'member', managerBotId: 'bot-lead' }
} as unknown as Bot
const BOT_MEMBER_B = {
  id: 'bot-b',
  name: 'Bob',
  org: { role: 'member', managerBotId: 'bot-chief' }
} as unknown as Bot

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
  overrides: Partial<AutomationRun> & { id: string; automationId: string }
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
    outputSnapshot: { format: 'plain_text', content: 'ok', capturedAt: now + 5_000, truncated: false },
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: now,
    dispatchedAt: now,
    createdAt: now,
    ...overrides
  }
}

function makePipelineDef(id: string, name: string, ownerBotId: string): PelagoPipelineDefinition {
  return {
    pipelineId: id,
    name,
    description: 'Check build',
    version: 1,
    enabled: true,
    rootNode: {
      nodeId: 'n1',
      kind: 'sequence',
      children: [
        {
          nodeId: 's1',
          kind: 'step',
          name: 'Step 1',
          botId: ownerBotId,
          promptTemplate: 'Check'
        }
      ]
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
    updatedAt: ts + 3_000,
    settledAt: ts + 3_000,
    createdAt: ts,
    ...overrides
  } as unknown as PelagoPipelineRun
}

function makeRuntime(opts: {
  automations?: Automation[]
  runsByAuto?: Record<string, AutomationRun[]>
  orgError?: Error
  pipeError?: Error
  evtError?: Error
  autoError?: Error
  bots?: Bot[]
  artifacts?: { artifactId: string; title: string; sourcePath?: string }[]
}): OrcaRuntimeService {
  const bots = opts.bots ?? [BOT_CHIEF, BOT_LEAD, BOT_MEMBER_A, BOT_MEMBER_B]
  return {
    bots: { list: () => bots },
    listAutomations: () => {
      if (opts.autoError) {
        throw opts.autoError
      }
      return opts.automations ?? []
    },
    listAutomationRuns: (automationId?: string) => {
      if (opts.autoError) {
        throw opts.autoError
      }
      if (!automationId) {
        return Object.values(opts.runsByAuto ?? {}).flat()
      }
      return opts.runsByAuto?.[automationId] ?? []
    },
    pelagoOrg: {
      hasActiveStoreStrict: async () => {
        if (opts.orgError) {
          throw opts.orgError
        }
        return true
      },
      listDepartments: async () => [],
      listDelegationsKeyset: async (
        params: Parameters<PelagoOrgStore['listDelegationsKeyset']>[0]
      ) => {
        if (opts.orgError) {
          throw opts.orgError
        }
        return orgStore.listDelegationsKeyset(params)
      }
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
      listRunsKeyset: async (params: Parameters<PelagoPipelinesStore['listRunsKeyset']>[0]) => {
        if (opts.pipeError) {
          throw opts.pipeError
        }
        return pipeStore.listRunsKeyset(params)
      }
    },
    ztcEvents: {
      hasActiveStoreStrict: async () => {
        if (opts.evtError) {
          throw opts.evtError
        }
        return true
      },
      engine: {
        listRules: async () => {
          if (opts.evtError) {
            throw opts.evtError
          }
          return evtStore.listRules()
        }
      },
      listDispatchesKeyset: async (
        params: Parameters<ZtcEventsStore['listDispatchesKeyset']>[0]
      ) => {
        if (opts.evtError) {
          throw opts.evtError
        }
        return evtStore.listDispatchesKeyset(params)
      }
    },
    pelagoArtifacts: {
      getManySummaries: async (ids: readonly string[]) =>
        (opts.artifacts ?? []).filter((a) => ids.includes(a.artifactId))
    }
  } as unknown as OrcaRuntimeService
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-unified-runs-'))
  orgStore = PelagoOrgStore.open(join(dir, 'pelago-org.sqlite'))
  pipeStore = PelagoPipelinesStore.open(join(dir, 'pelago-pipelines.sqlite'))
  evtStore = ZtcEventsStore.open(join(dir, 'ztc-events.sqlite'))
})

afterEach(() => {
  orgStore.dispose()
  pipeStore.dispose()
  evtStore.dispose()
  rmSync(dir, { recursive: true, force: true })
})

describe('Unified Run History service (Part I)', () => {
  it('merges all 4 sources ordered by time, covers all 7 outcomes, keeps unknown cost honest (never 0), and extracts deliverables', async () => {
    const now = Date.now()
    const auto = makeAuto('auto-1', 'Daily Ops', BOT_MEMBER_A.id)
    const runs: AutomationRun[] = [
      makeAutoRun({
        id: 'r-done',
        automationId: 'auto-1',
        trigger: 'scheduled',
        status: 'completed',
        outcome: 'achieved',
        outcomeSummary: 'Published report',
        deliverables: [{ name: 'daily-report.md', path: '/tmp/daily-report.md' }],
        usage: {
          status: 'known',
          provider: 'pelago-direct',
          model: 'test-model',
          inputTokens: 2000,
          outputTokens: 2200,
          cacheReadTokens: null,
          cacheWriteTokens: null,
          reasoningOutputTokens: null,
          totalTokens: 4200,
          estimatedCostUsd: 0.14,
          estimatedCostSource: 'api_equivalent',
          providerSessionId: null,
          attribution: null,
          collectedAt: now,
          unavailableReason: null,
          unavailableMessage: null
        },
        createdAt: now - 10_000,
        scheduledFor: now - 10_000,
        startedAt: now - 10_000,
        outputSnapshot: { format: 'plain_text', content: 'ok', capturedAt: now - 2_000, truncated: false }
      }),
      makeAutoRun({
        id: 'r-nothing',
        automationId: 'auto-1',
        trigger: 'event',
        status: 'completed',
        outcome: 'nothing_to_do',
        usage: {
          status: 'unavailable',
          provider: 'claude',
          model: null,
          inputTokens: null,
          outputTokens: null,
          cacheReadTokens: null,
          cacheWriteTokens: null,
          reasoningOutputTokens: null,
          totalTokens: null,
          estimatedCostUsd: null,
          estimatedCostSource: null,
          providerSessionId: null,
          attribution: null,
          collectedAt: now,
          unavailableReason: 'engine_own_login',
          unavailableMessage: null
        },
        createdAt: now - 20_000,
        scheduledFor: now - 20_000
      }),
      makeAutoRun({
        id: 'r-needs',
        automationId: 'auto-1',
        trigger: 'scheduled',
        status: 'completed',
        outcome: 'needs_owner',
        outcomeNeeds: 'Approve refund',
        createdAt: now - 30_000,
        scheduledFor: now - 30_000
      }),
      makeAutoRun({
        id: 'r-failed',
        automationId: 'auto-1',
        trigger: 'scheduled',
        status: 'dispatch_failed',
        error: 'Host unreachable',
        createdAt: now - 40_000,
        scheduledFor: now - 40_000
      }),
      makeAutoRun({
        id: 'r-running',
        automationId: 'auto-1',
        trigger: 'scheduled',
        status: 'dispatched',
        outputSnapshot: null,
        createdAt: now - 5_000,
        scheduledFor: now - 5_000
      }),
      makeAutoRun({
        id: 'r-unspec',
        automationId: 'auto-1',
        trigger: 'scheduled',
        status: 'completed',
        createdAt: now - 50_000,
        scheduledFor: now - 50_000
      }),
      makeAutoRun({
        id: 'r-trial',
        automationId: 'auto-1',
        trigger: 'manual',
        status: 'completed',
        outcome: 'achieved',
        createdAt: now - 60_000,
        scheduledFor: now - 60_000
      }),
      makeAutoRun({
        id: 'r-stopped',
        automationId: 'auto-1',
        trigger: 'scheduled',
        status: 'dispatch_failed',
        errorCode: 'stopped',
        error: 'Stopped by user',
        createdAt: now - 61_000,
        scheduledFor: now - 61_000
      }),
      makeAutoRun({
        id: 'r-skipped',
        automationId: 'auto-1',
        trigger: 'scheduled',
        status: 'skipped_unavailable',
        errorCode: 'overlapRunning',
        error: 'Previous run is still going.',
        createdAt: now - 62_000,
        scheduledFor: now - 62_000
      })
    ]

    // Workflow run with totalCostUsd = 0 (unmetered/own-login -> MUST be reported as unknown, never 0!)
    // Plus a trial workflow run (dryRunSinks = true -> maps to `trial` outcome).
    pipeStore.upsertDefinition(makePipelineDef('pipe-1', 'Release Check', BOT_MEMBER_B.id))
    const pipeRun = pipeStore.createRun(
      makePipelineRun({
        runId: 'prun-1',
        pipelineId: 'pipe-1',
        pipelineName: 'Release Check',
        totalCostUsd: 0,
        artifactIds: ['art-wf-1'],
        createdAt: now - 15_000
      })
    )
    pipeStore.createRun(
      makePipelineRun({
        runId: 'prun-trial',
        pipelineId: 'pipe-1',
        pipelineName: 'Release Check',
        dryRunSinks: true,
        totalCostUsd: 0,
        createdAt: now - 65_000
      })
    )

    // Event dispatch (wake_bot) + duplicate run_pipeline dispatch (should deduplicate with pipeRun!)
    evtStore.upsertRule({
      id: 'rule-1',
      name: 'PR Alert',
      enabled: true,
      eventTypes: ['github.pr'],
      routes: [
        {
          id: 'rt-1',
          name: 'Wake Alice',
          action: { kind: 'wake_bot', botId: BOT_MEMBER_A.id, target: 'new_chat', prompt: 'Review' }
        }
      ] as never
    })
    evtStore.appendEvent({
      eventId: 'evt-row-1',
      type: 'github.pr',
      source: 'github',
      correlationId: 'corr-1',
      rootKey: 'rk-1',
      depth: 0,
      payload: {},
      result: {},
      occurredAt: now - 25_000
    })
    evtStore.appendDispatch({
      dispatchId: 'disp-wake',
      eventId: 'evt-row-1',
      ruleId: 'rule-1',
      ruleName: 'PR Alert',
      routeId: 'rt-1',
      routeName: 'Wake Alice',
      correlationId: 'corr-1',
      actionKind: 'wake_bot',
      status: 'ok',
      metadata: { botId: BOT_MEMBER_A.id, sessionId: 'sess-evt-1', target: 'new_chat' },
      startedAt: now - 25_000,
      finishedAt: now - 24_000
    })
    evtStore.appendDispatch({
      dispatchId: 'disp-pipe-dup',
      eventId: 'evt-row-1',
      ruleId: 'rule-1',
      ruleName: 'PR Alert',
      routeId: 'rt-2',
      routeName: 'Run WF',
      correlationId: 'corr-1',
      actionKind: 'run_pipeline',
      status: 'ok',
      metadata: { runId: pipeRun.runId },
      startedAt: now - 15_000,
      finishedAt: now - 14_000
    })

    // Delegation -> unmetered cost MUST be unknown, never 0!
    const del = orgStore.createDelegation(
      {
        assigneeBotId: BOT_LEAD.id,
        assigneeSessionId: 'sess-del-1',
        title: 'Audit Q4 spend',
        body: 'Check invoices'
      },
      now - 12_000
    )
    orgStore.updateDelegation(
      del.delegationId,
      {
        status: 'accepted',
        summary: 'All invoices reconciled',
        resultJson: JSON.stringify({
          deliverablePaths: ['/tmp/q4-audit.csv']
        }),
        settledAt: now - 8_000,
        lastActivityAt: now - 8_000
      },
      now - 8_000
    )

    const runtime = makeRuntime({
      automations: [auto],
      runsByAuto: { 'auto-1': runs },
      artifacts: [
        { artifactId: 'art-wf-1', title: 'release-notes.pdf', sourcePath: '/tmp/release-notes.pdf' }
      ]
    })

    const page = await queryUnifiedRunHistory(runtime, null, { limit: 50, now })
    expect(page.sourceErrors).toEqual([])

    // Verify all 7 outcomes are present.
    const outcomes = new Set(page.items.map((i) => i.outcome))
    for (const o of UNIFIED_RUN_OUTCOMES) {
      expect(outcomes.has(o)).toBe(true)
    }

    // Verify all 4 kinds are present and run_pipeline event dispatch was deduplicated.
    expect(new Set(page.items.map((i) => i.kind))).toEqual(
      new Set(['scheduled', 'event', 'workflow', 'delegation'])
    )
    expect(page.items.some((i) => i.id === 'evt:disp-pipe-dup')).toBe(false)
    expect(page.items.some((i) => i.id === 'evt:disp-wake')).toBe(true)

    // Verify descending total order.
    for (let i = 1; i < page.items.length; i += 1) {
      expect(compareUnifiedRunsDesc(page.items[i - 1]!, page.items[i]!)).toBeLessThan(0)
    }

    // Verify unknown cost is NEVER reported as 0.
    const wfItem = page.items.find((i) => i.kind === 'workflow')!
    expect(wfItem.cost.status).toBe('unknown')
    expect(wfItem.deliverables[0]?.name).toBe('release-notes.pdf')

    const delItem = page.items.find((i) => i.kind === 'delegation')!
    expect(delItem.cost.status).toBe('unknown')
    expect(delItem.deliverables[0]?.name).toBe('q4-audit.csv')

    const doneItem = page.items.find((i) => i.id === 'auto:r-done')!
    expect(doneItem.cost).toMatchObject({ status: 'known', usd: 0.14 })
    expect(doneItem.deliverables[0]?.name).toBe('daily-report.md')

    // Verify today summary counts match (skipped runs are excluded from todaySummary.total!).
    const expectedTotal = page.items.filter((i) => i.outcome !== 'skipped').length
    expect(page.todaySummary.total).toBe(expectedTotal)
    expect(page.todaySummary.needsOwner).toBe(1)
    expect(page.todaySummary.failed).toBe(1)
    expect(page.todaySummary.running).toBe(1)
  })

  it('paginates 1,600 mixed items (including same-millisecond ties across all 4 sources) with zero drops and zero duplicates', async () => {
    const baseTs = Date.now() - 3_600_000
    const auto = makeAuto('auto-scale', 'Scale Task', BOT_MEMBER_A.id)
    const autoRuns: AutomationRun[] = []
    pipeStore.upsertDefinition(makePipelineDef('pipe-scale', 'Scale WF', BOT_MEMBER_A.id))
    evtStore.upsertRule({
      id: 'rule-scale',
      name: 'Scale Rule',
      enabled: true,
      eventTypes: ['test.evt'],
      routes: []
    })

    // Create 400 items per source = 1,600 total, with groups of 20 sharing exact timestamps!
    for (let i = 0; i < 400; i += 1) {
      const ts = baseTs + Math.floor(i / 20) * 1_000
      const pad = String(i).padStart(4, '0')
      autoRuns.push(
        makeAutoRun({
          id: `ar-${pad}`,
          automationId: 'auto-scale',
          createdAt: ts,
          scheduledFor: ts,
          outcome: 'achieved'
        })
      )
      pipeStore.createRun(
        makePipelineRun({
          runId: `pr-${pad}`,
          pipelineId: 'pipe-scale',
          pipelineName: 'Scale WF',
          createdAt: ts
        })
      )
      evtStore.appendEvent({
        eventId: `ev-${pad}`,
        type: 'test.evt',
        source: 'test',
        correlationId: `c-${pad}`,
        rootKey: `rk-${pad}`,
        depth: 0,
        payload: {},
        result: {},
        occurredAt: ts
      })
      evtStore.appendDispatch({
        dispatchId: `dp-${pad}`,
        eventId: `ev-${pad}`,
        ruleId: 'rule-scale',
        ruleName: 'Scale Rule',
        routeId: 'rt-1',
        routeName: 'Wake',
        correlationId: `c-${pad}`,
        actionKind: 'wake_bot',
        status: 'ok',
        metadata: { botId: BOT_MEMBER_A.id },
        startedAt: ts,
        finishedAt: ts + 100
      })
      orgStore.createDelegation(
        {
          assigneeBotId: BOT_MEMBER_A.id,
          title: `Del ${pad}`,
          body: 'work'
        },
        ts
      )
    }

    const runtime = makeRuntime({ automations: [auto], runsByAuto: { 'auto-scale': autoRuns } })
    const collected: UnifiedRunItem[] = []
    let cursor: string | undefined
    let pages = 0
    while (true) {
      const page = await queryUnifiedRunHistory(runtime, null, {
        limit: 75,
        cursor,
        now: baseTs + 100_000
      })
      collected.push(...page.items)
      pages += 1
      if (!page.nextCursor) {
        break
      }
      cursor = page.nextCursor
      expect(pages).toBeLessThan(30)
    }

    expect(collected).toHaveLength(1_600)
    const uniqueIds = new Set(collected.map((i) => i.id))
    expect(uniqueIds.size).toBe(1_600)
    for (let i = 1; i < collected.length; i += 1) {
      expect(compareUnifiedRunsDesc(collected[i - 1]!, collected[i]!)).toBeLessThan(0)
    }
  })

  it('isolates partial source read failures: keeps other sources visible and names which sources failed', async () => {
    const now = Date.now()
    const auto = makeAuto('auto-ok', 'Healthy Task', BOT_MEMBER_A.id)
    const runtime = makeRuntime({
      automations: [auto],
      runsByAuto: {
        'auto-ok': [makeAutoRun({ id: 'r-ok', automationId: 'auto-ok', createdAt: now })]
      },
      pipeError: new Error('SQLITE_CORRUPT: pipelines db unreadable'),
      evtError: new Error('EACCES: events db denied')
    })

    const page = await queryUnifiedRunHistory(runtime, null, { limit: 20, now })
    expect(page.items.map((i) => i.id)).toEqual(['auto:r-ok'])
    expect(page.sourceErrors).toHaveLength(2)
    expect(page.sourceErrors.map((e) => e.source).sort()).toEqual(['event', 'workflow'])
    expect(page.sourceErrors.find((e) => e.source === 'workflow')?.message).toContain(
      'SQLITE_CORRUPT'
    )
    expect(page.sourceErrors.find((e) => e.source === 'event')?.message).toContain('EACCES')
  })

  it('enforces role visibility (owner/chief all, manager team subtree, member own only) and scrubs secrets for non-owners', async () => {
    const now = Date.now()
    const fakeSecret = ['sk', 'proj', 'ABCDEF1234567890ABCDEF1234567890'].join('-')
    const autoA = makeAuto('auto-a', 'Alice Task', BOT_MEMBER_A.id)
    const autoB = makeAuto('auto-b', 'Bob Task', BOT_MEMBER_B.id)
    const autoLead = makeAuto('auto-lead', 'Lead Task', BOT_LEAD.id)
    const runtime = makeRuntime({
      automations: [autoA, autoB, autoLead],
      runsByAuto: {
        'auto-a': [
          makeAutoRun({
            id: 'r-a',
            automationId: 'auto-a',
            outcome: 'achieved',
            outcomeSummary: `Used token ${fakeSecret} ok`,
            createdAt: now - 1_000
          })
        ],
        'auto-b': [makeAutoRun({ id: 'r-b', automationId: 'auto-b', createdAt: now - 2_000 })],
        'auto-lead': [
          makeAutoRun({ id: 'r-lead', automationId: 'auto-lead', createdAt: now - 3_000 })
        ]
      }
    })

    // Owner sees all 3.
    const ownerRes = await queryUnifiedRunHistory(runtime, null, { limit: 20, now })
    expect(ownerRes.items.map((i) => i.id)).toEqual(['auto:r-a', 'auto:r-b', 'auto:r-lead'])

    // Chief sees all 3, with secret scrubbed.
    const chiefRes = await queryUnifiedRunHistory(runtime, BOT_CHIEF, { limit: 20, now })
    expect(chiefRes.items.map((i) => i.id)).toEqual(['auto:r-a', 'auto:r-b', 'auto:r-lead'])
    const chiefRowA = chiefRes.items.find((i) => i.id === 'auto:r-a')!
    expect(chiefRowA.summary).not.toContain(fakeSecret)

    // Manager (Lead) sees own + subordinate Alice, NOT Bob (reports to Chief).
    const leadRes = await queryUnifiedRunHistory(runtime, BOT_LEAD, { limit: 20, now })
    expect(leadRes.items.map((i) => i.id).sort()).toEqual(['auto:r-a', 'auto:r-lead'])

    // Member (Alice) sees ONLY own.
    const memberRes = await queryUnifiedRunHistory(runtime, BOT_MEMBER_A, { limit: 20, now })
    expect(memberRes.items.map((i) => i.id)).toEqual(['auto:r-a'])

    // Member requesting Bob's botId gets empty (cannot bypass scope via filter!).
    const bypassRes = await queryUnifiedRunHistory(runtime, BOT_MEMBER_A, {
      botId: BOT_MEMBER_B.id,
      limit: 20,
      now
    })
    expect(bypassRes.items).toEqual([])
  })
})
