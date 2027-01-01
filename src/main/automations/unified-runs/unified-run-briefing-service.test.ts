// Authentic SQLite tests for Briefing Home completion-time queries, partial expression indexes, schema upgrades,
// >25-run artifact deduplication, same-turn multi-file grouping, and partial-failure isolation.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoArtifactsStore } from '../../bots/pelago-artifacts/pelago-artifacts-store'
import { PelagoOrgStore, PELAGO_ORG_SCHEMA_VERSION } from '../../bots/pelago-org/pelago-org-store'
import { PELAGO_ORG_SCHEMA } from '../../bots/pelago-org/pelago-org-rows'
import { PELAGO_DEPARTMENTS_SCHEMA } from '../../bots/pelago-org/pelago-department-queries'
import { ensurePelagoDelegationColumnMigrations } from '../../bots/pelago-org/pelago-delegation-shared-files-queries'
import { ensureDelegationQuestionMigrations } from '../../bots/pelago-org/pelago-delegation-question-queries'
import { ensureProposalMigrations } from '../../bots/pelago-org/pelago-proposal-queries'
import { ensureDepartmentAndGroupMetaMigrations } from '../../bots/pelago-org/pelago-group-meta-queries'
import { ensureStandingPermissionMigrations } from '../../bots/pelago-org/pelago-standing-permission-queries'
import { ensureAutomationGuardMigrations } from '../../bots/pelago-org/pelago-automation-guard-queries'
import { ensureAutomationEmergencyStopMigration } from '../../bots/pelago-org/pelago-automation-emergency-stop-queries'
import { ensureToolTicketMigrations } from '../../bots/pelago-org/pelago-tool-ticket-queries'
import { PIPELINES_SCHEMA_VERSION } from '../../bots/pelago-pipelines/pelago-pipelines-database'
import { PELAGO_PIPELINES_SCHEMA } from '../../bots/pelago-pipelines/pelago-pipelines-ddl'
import { PelagoPipelinesStore } from '../../bots/pelago-pipelines/pelago-pipelines-store'
import { ZTC_EVENTS_SCHEMA } from '../../bots/ztc-events/ztc-events-rows'
import { ZtcEventsStore } from '../../bots/ztc-events/ztc-events-store'
import { ZTC_EVENTS_SCHEMA_VERSION } from '../../bots/ztc-events/ztc-events-store-ops'
import { verifyClaimsDeterministically } from '../../pelago-grounding/pelago-grounded-artifact-builder'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { openWalDatabase } from '../../sqlite/open-wal-database'
import SyncDatabase from '../../sqlite/sync-database'
import { queryBriefingRecentRuns } from './unified-run-briefing-service'
import { queryUnifiedRunHistory } from './unified-run-history-service'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR

function makePipelineRun(
  runId: string,
  overrides: Partial<PelagoPipelineRun> = {}
): PelagoPipelineRun {
  return {
    runId,
    pipelineId: 'pipe-1',
    pipelineVersion: 1,
    pipelineName: 'Order Sync Workflow',
    status: 'completed',
    pausedReason: null,
    pauseRequested: false,
    triggerKind: 'owner',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: 'bot-ops',
    correlationId: `corr-${runId}`,
    parentRunId: null,
    pipelineDepth: 0,
    dryRunSinks: false,
    modelOverrides: [],
    worktreeId: null,
    input: {},
    state: {},
    cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 },
    artifactIds: [],
    output: null,
    errorMessage: null,
    totalCostUsd: 0,
    startedAt: 1_000,
    updatedAt: 2_000,
    settledAt: 2_000,
    createdAt: 1_000,
    ...overrides
  }
}

function makeRuntimeStub(stores: {
  org: PelagoOrgStore
  pipelines: PelagoPipelinesStore
  events: ZtcEventsStore
  artifacts: PelagoArtifactsStore
  failArtifacts?: boolean
}): OrcaRuntimeService {
  const bots = [
    { id: 'bot-ops', name: 'Zhou Ning', paused: false },
    { id: 'bot-fin', name: 'Tang Li', paused: false }
  ]
  return {
    bots: { enabled: () => true, list: () => bots },
    listAutomations: () => [],
    listAutomationRuns: () => [],
    pelagoOrg: {
      listDepartments: async () => [],
      listDelegationsKeyset: async (f: Parameters<PelagoOrgStore['listDelegationsKeyset']>[0]) =>
        stores.org.listDelegationsKeyset(f),
      automationGuards: {
        queryBriefingDelegations: async (
          f: Parameters<PelagoOrgStore['queryBriefingDelegations']>[0]
        ) => stores.org.queryBriefingDelegations(f)
      }
    },
    pelagoPipelines: {
      listDefinitions: async () => [],
      listRunsKeyset: async (f: Parameters<PelagoPipelinesStore['listRunsKeyset']>[0]) =>
        stores.pipelines.listRunsKeyset(f),
      queryBriefingRuns: async (f: Parameters<PelagoPipelinesStore['queryBriefingRuns']>[0]) =>
        stores.pipelines.queryBriefingRuns(f)
    },
    ztcEvents: {
      engine: { listRules: async () => [] },
      listDispatchesKeyset: async (f: Parameters<ZtcEventsStore['listDispatchesKeyset']>[0]) =>
        stores.events.listDispatchesKeyset(f),
      listFinishedDispatches: async (f: Parameters<ZtcEventsStore['listFinishedDispatches']>[0]) =>
        stores.events.listFinishedDispatches(f)
    },
    pelagoArtifacts: {
      getManySummaries: async (ids: readonly string[]) => stores.artifacts.getManySummaries(ids),
      listInWindow: async (f: Parameters<PelagoArtifactsStore['listInWindow']>[0]) => {
        if (stores.failArtifacts) {
          throw new Error('SQLITE_IOERR: artifacts disk unreadable')
        }
        return stores.artifacts.listInWindow(f)
      }
    }
  } as unknown as OrcaRuntimeService
}

describe('Briefing Home completion-time SQLite service, index migrations, and artifact dedup', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pelago-briefing-sqlite-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('includes delegations & workflows created days earlier that finished/failed today, excludes unfinished rows, and leaves Runs page createdAt order untouched', async () => {
    const todayStart = Date.UTC(2026, 11, 31, 0, 0, 0)
    const yesterdayStart = todayStart - DAY
    const twoDaysAgo = todayStart - 2 * DAY
    const now = todayStart + 10 * HOUR

    const org = PelagoOrgStore.open(join(dir, 'pelago-org.sqlite'))
    const pipelines = PelagoPipelinesStore.open(join(dir, 'bot-pipelines.sqlite'))
    const events = ZtcEventsStore.open(join(dir, 'ztc-events.sqlite'))
    const artifacts = PelagoArtifactsStore.open(join(dir, 'bot-artifacts.sqlite'))

    try {
      // 1. Delegation created 2 days ago, finished today at 09:00 -> MUST appear with today 09:00.
      const delFinishedToday = org.createDelegation(
        { assigneeBotId: 'bot-fin', title: 'Reconcile Q4 ledger', body: 'Check all entries' },
        twoDaysAgo + 3 * HOUR
      )
      org.updateDelegation(
        delFinishedToday.delegationId,
        { status: 'accepted', settledAt: todayStart + 9 * HOUR },
        todayStart + 9 * HOUR
      )

      // 2. Delegation created yesterday, failed today at 08:30 -> MUST appear with today 08:30.
      const delFailedToday = org.createDelegation(
        { assigneeBotId: 'bot-ops', title: 'Sync warehouse CSV', body: 'Import CSV' },
        yesterdayStart + 14 * HOUR
      )
      org.updateDelegation(
        delFailedToday.delegationId,
        { status: 'failed', lastError: 'Timeout', settledAt: todayStart + 8.5 * HOUR },
        todayStart + 8.5 * HOUR
      )

      // 3. Delegation created yesterday, failed today with null settledAt (falls back to updatedAt) -> MUST appear.
      const delFailedFallbackUpdated = org.createDelegation(
        { assigneeBotId: 'bot-ops', title: 'Upload catalog', body: 'Upload' },
        yesterdayStart + 12 * HOUR
      )
      org.updateDelegation(
        delFailedFallbackUpdated.delegationId,
        { status: 'failed', settledAt: null },
        todayStart + 7 * HOUR
      )

      // 4. Delegation still in progress -> MUST be excluded.
      const delRunning = org.createDelegation(
        { assigneeBotId: 'bot-fin', title: 'Still running audit', body: 'Working' },
        yesterdayStart + 15 * HOUR
      )
      org.updateDelegation(delRunning.delegationId, { status: 'in_progress' }, todayStart + 9.5 * HOUR)

      // 5. Delegation finished 2 days ago -> MUST be excluded from yesterday..now.
      const delOld = org.createDelegation(
        { assigneeBotId: 'bot-fin', title: 'Old finished task', body: 'Old' },
        twoDaysAgo + HOUR
      )
      org.updateDelegation(
        delOld.delegationId,
        { status: 'accepted', settledAt: twoDaysAgo + 2 * HOUR },
        twoDaysAgo + 2 * HOUR
      )

      // 6. Workflow created 2 days ago, completed today at 09:20 -> MUST appear with 09:20.
      pipelines.createRun(
        makePipelineRun('run-pipe-done-today', {
          pipelineName: 'Two-day workflow completed today',
          status: 'completed',
          createdAt: twoDaysAgo + 2 * HOUR,
          startedAt: twoDaysAgo + 2 * HOUR,
          settledAt: todayStart + 9 * HOUR + 20 * 60_000,
          updatedAt: todayStart + 9 * HOUR + 20 * 60_000
        })
      )

      // 7. Workflow created yesterday, failed today at 08:10 -> MUST appear with 08:10.
      pipelines.createRun(
        makePipelineRun('run-pipe-failed-today', {
          pipelineName: 'Yesterday workflow failed today',
          status: 'failed',
          createdAt: yesterdayStart + 10 * HOUR,
          startedAt: yesterdayStart + 10 * HOUR,
          settledAt: todayStart + 8 * HOUR + 10 * 60_000,
          updatedAt: todayStart + 8 * HOUR + 10 * 60_000
        })
      )

      // 8. Unfinished workflow & trial workflow -> MUST be excluded.
      pipelines.createRun(
        makePipelineRun('run-pipe-still-working', {
          pipelineName: 'Still working workflow',
          status: 'working',
          createdAt: yesterdayStart + 16 * HOUR,
          settledAt: null,
          updatedAt: todayStart + 9.5 * HOUR
        })
      )
      pipelines.createRun(
        makePipelineRun('run-pipe-trial', {
          pipelineName: 'Trial workflow',
          status: 'completed',
          dryRunSinks: true,
          createdAt: todayStart + 5 * HOUR,
          settledAt: todayStart + 6 * HOUR,
          updatedAt: todayStart + 6 * HOUR
        })
      )

      const runtime = makeRuntimeStub({ org, pipelines, events, artifacts })
      const briefing = await queryBriefingRecentRuns(runtime, null, {
        sinceMs: yesterdayStart,
        untilMs: now,
        limit: 25,
        now
      })

      expect(briefing.countsExact).toBe(true)
      expect(briefing.doneCount).toBe(2)
      expect(briefing.failedCount).toBe(3)
      expect(briefing.items.map((i) => i.title)).toEqual([
        'Two-day workflow completed today',
        'Reconcile Q4 ledger',
        'Sync warehouse CSV',
        'Yesterday workflow failed today',
        'Upload catalog'
      ])
      expect(briefing.items[0]!.occurredAt).toBe(todayStart + 9 * HOUR + 20 * 60_000)
      expect(briefing.items[1]!.occurredAt).toBe(todayStart + 9 * HOUR)
      expect(briefing.items[4]!.occurredAt).toBe(todayStart + 7 * HOUR)

      // Runs page (`queryUnifiedRunHistory`) keeps original createdAt ordering & filtering unchanged!
      const runsPage = await queryUnifiedRunHistory(runtime, null, {
        sinceMs: yesterdayStart,
        untilMs: now,
        limit: 25,
        now
      })
      const createdAtRunTitles = runsPage.items.map((i) => i.title)
      expect(createdAtRunTitles).not.toContain('Reconcile Q4 ledger')
      expect(createdAtRunTitles).not.toContain('Two-day workflow completed today')
      expect(createdAtRunTitles).toContain('Still running audit')
    } finally {
      org.dispose()
      pipelines.dispose()
      events.dispose()
      artifacts.dispose()
    }
  })

  it('hands over what waits to be accepted before what is finished, however much was finished since', async () => {
    const now = Date.UTC(2026, 11, 31, 10)
    const org = PelagoOrgStore.open(join(dir, 'pelago-org.sqlite'))
    const pipelines = PelagoPipelinesStore.open(join(dir, 'bot-pipelines.sqlite'))
    const events = ZtcEventsStore.open(join(dir, 'ztc-events.sqlite'))
    const artifacts = PelagoArtifactsStore.open(join(dir, 'bot-artifacts.sqlite'))
    const task = (title: string, at: number, status: 'submitted' | 'accepted', summary = 'Done.') => {
      const { delegationId } = org.createDelegation(
        { assigneeBotId: 'bot-fin', title, body: 'x' },
        at
      )
      const settledAt = status === 'accepted' ? { settledAt: at } : {}
      org.updateDelegation(delegationId, { status, summary, ...settledAt }, at)
    }
    try {
      task('Waits', now - 5 * HOUR, 'submitted')
      for (let index = 0; index < 30; index += 1) {
        task(`Finished ${index}`, now - HOUR + index, 'accepted')
        task(`Patrol ${index}`, now - HOUR + index, 'submitted', 'HEARTBEAT_OK')
      }
      const briefing = await queryBriefingRecentRuns(
        makeRuntimeStub({ org, pipelines, events, artifacts }),
        null,
        { sinceMs: now - DAY, untilMs: now, limit: 25, now }
      )
      expect(briefing.items).toHaveLength(25)
      expect(briefing.items.slice(0, 2).map((item) => item.title)).toEqual(['Waits', 'Finished 29'])
      expect(briefing.doneCount).toBe(30)
      expect(briefing.countsExact).toBe(true)
    } finally {
      org.dispose()
      pipelines.dispose()
      events.dispose()
      artifacts.dispose()
    }
  })

  it('upgrades v12 org, v1 pipelines, and v1 events databases transactionally and uses completion-time indexes in EXPLAIN QUERY PLAN', () => {
    const orgPath = join(dir, 'upgrade-org.sqlite')
    const pipePath = join(dir, 'upgrade-pipe.sqlite')
    const evtPath = join(dir, 'upgrade-evt.sqlite')

    // Build authentic pre-upgrade v12 org DB without idx_pelago_del_finished_at.
    const v12Org = openWalDatabase({
      path: orgPath,
      schemaVersion: 12,
      migrate: (conn) => {
        conn.exec(PELAGO_ORG_SCHEMA)
        conn.exec(PELAGO_DEPARTMENTS_SCHEMA)
        ensurePelagoDelegationColumnMigrations(conn, 5)
        ensureDelegationQuestionMigrations(conn)
        ensureProposalMigrations(conn)
        ensureDepartmentAndGroupMetaMigrations(conn)
        ensureStandingPermissionMigrations(conn)
        ensureAutomationGuardMigrations(conn)
        ensureAutomationEmergencyStopMigration(conn)
        ensureToolTicketMigrations(conn)
      }
    })
    v12Org.close()

    // Build authentic pre-upgrade v1 pipelines DB without idx_pipeline_runs_finished_at.
    const v1PipeSchema = PELAGO_PIPELINES_SCHEMA.replace(
      /CREATE INDEX IF NOT EXISTS idx_pipeline_runs_finished_at[\s\S]*?;/,
      ''
    )
    const v1Pipe = openWalDatabase({
      path: pipePath,
      schemaVersion: 1,
      migrate: (conn) => {
        conn.exec(v1PipeSchema)
      }
    })
    v1Pipe.close()

    // Build authentic pre-upgrade v1 events DB without idx_event_dispatches_finished_at.
    const v1EvtSchema = ZTC_EVENTS_SCHEMA.replace(
      /CREATE INDEX IF NOT EXISTS idx_event_dispatches_finished_at[\s\S]*?;/,
      ''
    )
    const v1Evt = new SyncDatabase(evtPath)
    v1Evt.exec(v1EvtSchema)
    v1Evt.pragma('user_version = 1')
    v1Evt.close()

    // Open with current stores -> transactional upgrade!
    const org = PelagoOrgStore.open(orgPath)
    const pipelines = PelagoPipelinesStore.open(pipePath)
    const events = ZtcEventsStore.open(evtPath)
    org.dispose()
    pipelines.dispose()
    events.dispose()

    const checkOrg = new SyncDatabase(orgPath)
    const checkPipe = new SyncDatabase(pipePath)
    const checkEvt = new SyncDatabase(evtPath)
    try {
      expect(checkOrg.pragma('user_version', { simple: true })).toBe(PELAGO_ORG_SCHEMA_VERSION)
      expect(checkOrg.pragma('foreign_key_check')).toEqual([])
      const orgPlan = checkOrg
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT * FROM pelago_delegations
           WHERE COALESCE(settled_at, updated_at) >= 100
             AND COALESCE(settled_at, updated_at) <= 200
             AND +status IN ('accepted', 'failed', 'rejected')
             AND (status != 'rejected' OR settled_at IS NOT NULL)
           ORDER BY COALESCE(settled_at, updated_at) DESC, delegation_id DESC
           LIMIT 25`
        )
        .all()
        .map((r) => String(r.detail))
        .join(' | ')
      expect(orgPlan).toContain('idx_pelago_del_finished_at')
      expect(orgPlan).not.toContain('TEMP B-TREE')

      expect(checkPipe.pragma('user_version', { simple: true })).toBe(PIPELINES_SCHEMA_VERSION)
      expect(checkPipe.pragma('foreign_key_check')).toEqual([])
      const pipePlan = checkPipe
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT * FROM pipeline_runs
           WHERE COALESCE(settled_at, updated_at) >= 100
             AND COALESCE(settled_at, updated_at) <= 200
             AND +status IN ('completed', 'failed')
             AND dry_run_sinks = 0
           ORDER BY COALESCE(settled_at, updated_at) DESC, run_id DESC
           LIMIT 25`
        )
        .all()
        .map((r) => String(r.detail))
        .join(' | ')
      expect(pipePlan).toContain('idx_pipeline_runs_finished_at')
      expect(pipePlan).not.toContain('TEMP B-TREE')

      expect(checkEvt.pragma('user_version', { simple: true })).toBe(ZTC_EVENTS_SCHEMA_VERSION)
      const evtPlan = checkEvt
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT d.* FROM event_dispatches d
           WHERE d.action_kind != 'guard'
             AND d.status IN ('ok', 'failed')
             AND d.finished_at >= 100
             AND d.finished_at <= 200
           ORDER BY d.finished_at DESC, d.dispatch_id DESC
           LIMIT 25`
        )
        .all()
        .map((r) => String(r.detail))
        .join(' | ')
      expect(evtPlan).toContain('idx_event_dispatches_finished_at')
      expect(evtPlan).not.toContain('TEMP B-TREE')
    } finally {
      checkOrg.close()
      checkPipe.close()
      checkEvt.close()
    }
  })

  it('prevents double-counting artifacts from runs beyond the top 25, collapses same-turn multi-file outputs into 1 item, and reports artifact read failures honestly', async () => {
    const todayStart = Date.UTC(2026, 11, 31, 0, 0, 0)
    const yesterdayStart = todayStart - DAY
    const now = todayStart + 10 * HOUR

    const org = PelagoOrgStore.open(join(dir, 'dedup-org.sqlite'))
    const pipelines = PelagoPipelinesStore.open(join(dir, 'dedup-pipe.sqlite'))
    const events = ZtcEventsStore.open(join(dir, 'dedup-evt.sqlite'))
    const artifacts = PelagoArtifactsStore.open(join(dir, 'dedup-art.sqlite'))

    try {
      // Insert 32 completed delegations (> 25 limit).
      const delegationIds: string[] = []
      for (let i = 0; i < 32; i += 1) {
        const created = org.createDelegation(
          {
            assigneeBotId: 'bot-fin',
            assigneeSessionId: `sess-del-${i}`,
            title: `Delegation #${i}`,
            body: 'Do work'
          },
          yesterdayStart + (i + 1) * 60_000
        )
        const settledAt = todayStart + (i + 1) * 60_000
        org.updateDelegation(
          created.delegationId,
          {
            status: 'accepted',
            settledAt,
            resultJson: i === 2 ? JSON.stringify({ artifactIds: ['art-linked-by-result'] }) : null
          },
          settledAt
        )
        delegationIds.push(created.delegationId)
      }

      const saveArt = (opts: {
        artifactId: string
        title: string
        label: string
        sessionId?: string | null
        taskId?: string | null
        updatedAt: number
      }) => {
        const built = verifyClaimsDeterministically({
          title: opts.title,
          producerKind: 'bot_cli',
          producerBotId: 'bot-fin',
          sessionId: opts.sessionId ?? null,
          taskId: opts.taskId ?? null,
          source: { kind: 'inline_text', label: opts.label, text: 'Sales totaled 100.' },
          claims: [{ extractionClass: 'fact', extractionText: 'Sales totaled 100.' }]
        })
        artifacts.save({
          ...built,
          artifactId: opts.artifactId,
          createdAt: opts.updatedAt,
          updatedAt: opts.updatedAt
        })
      }

      // 3 artifacts belonging to delegations outside the top 25 (indices 0, 1, 2) -> MUST NOT add to doneCount!
      saveArt({
        artifactId: 'art-linked-by-task',
        title: 'Task 0 doc',
        label: '/reports/task0.xlsx',
        taskId: delegationIds[0],
        updatedAt: todayStart + 60_000
      })
      saveArt({
        artifactId: 'art-linked-by-session',
        title: 'Task 1 doc',
        label: '/reports/task1.pdf',
        sessionId: 'sess-del-1',
        updatedAt: todayStart + 120_000
      })
      saveArt({
        artifactId: 'art-linked-by-result',
        title: 'Task 2 doc',
        label: '/reports/task2.docx',
        updatedAt: todayStart + 180_000
      })

      // 3 standalone artifacts produced in the SAME chat session & SAME turn (within 15s) -> MUST count as ONE item with fileCount = 3!
      saveArt({
        artifactId: 'art-turn-1',
        title: 'Monthly sales package',
        label: '/reports/sales-summary.xlsx',
        sessionId: 'sess-standalone-chat',
        updatedAt: todayStart + 9 * HOUR + 15_000
      })
      saveArt({
        artifactId: 'art-turn-2',
        title: 'Monthly sales charts',
        label: '/reports/sales-charts.pdf',
        sessionId: 'sess-standalone-chat',
        updatedAt: todayStart + 9 * HOUR + 10_000
      })
      saveArt({
        artifactId: 'art-turn-3',
        title: 'Monthly sales notes',
        label: '/reports/sales-notes.md',
        sessionId: 'sess-standalone-chat',
        updatedAt: todayStart + 9 * HOUR
      })

      // 1 standalone artifact in a DIFFERENT turn (2 hours earlier) -> counts as its own item (+1).
      saveArt({
        artifactId: 'art-turn-earlier',
        title: 'Earlier memo',
        label: '/reports/earlier-memo.md',
        sessionId: 'sess-standalone-chat',
        updatedAt: todayStart + 7 * HOUR
      })

      const runtime = makeRuntimeStub({ org, pipelines, events, artifacts })
      const res = await queryBriefingRecentRuns(runtime, null, {
        sinceMs: yesterdayStart,
        untilMs: now,
        limit: 25,
        now
      })

      expect(res.items).toHaveLength(25)
      expect(res.standaloneArtifacts).toHaveLength(2)
      expect(res.standaloneArtifacts[0]).toMatchObject({
        artifactId: 'art-turn-1',
        primaryFileName: 'sales-summary.xlsx',
        fileCount: 3
      })
      expect(res.standaloneArtifacts[1]).toMatchObject({
        artifactId: 'art-turn-earlier',
        primaryFileName: 'earlier-memo.md',
        fileCount: 1
      })
      // Exact total: 32 delegations + 2 standalone turns = 34 (ZERO double-counting of the 3 linked artifacts!).
      expect(res.doneCount).toBe(34)
      expect(res.failedCount).toBe(0)
      expect(res.countsExact).toBe(true)

      // When artifacts read fails, surface sourceError 'artifact' and mark countsExact=false while still returning runs.
      const failingRuntime = makeRuntimeStub({ org, pipelines, events, artifacts, failArtifacts: true })
      const partial = await queryBriefingRecentRuns(failingRuntime, null, {
        sinceMs: yesterdayStart,
        untilMs: now,
        limit: 25,
        now
      })
      expect(partial.items).toHaveLength(25)
      expect(partial.sourceErrors).toEqual(
        expect.arrayContaining([expect.objectContaining({ source: 'artifact' })])
      )
      expect(partial.countsExact).toBe(false)
    } finally {
      org.dispose()
      pipelines.dispose()
      events.dispose()
      artifacts.dispose()
    }
  })
})
