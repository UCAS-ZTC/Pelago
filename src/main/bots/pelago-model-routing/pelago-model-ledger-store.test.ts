// R1-04 tests: 50k-row composite index query plans, off-main-thread bots-db-worker boundary,
// single-pass readAllSpendTotalsSnapshot, and registered departments reader in pelago.models.finopsSummary.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoModelUsageEventInput } from '../../../shared/ztc-bots/pelago-model-finops-types'
import SyncDatabase from '../../sqlite/sync-database'
import { closeBotsDbStores, handleBotsDbRequest } from '../db-worker/bots-db-worker-entry'
import { createModelLedgerRemote } from '../db-worker/pelago-model-ledger-ops'
import { PELAGO_MODEL_FINOPS_METHOD } from '../../runtime/rpc/methods/pelago-model-finops-method'
import { computeDepartmentTotalsFromSnapshot } from './pelago-model-ledger-schema'
import { PelagoModelLedgerStore } from './pelago-model-ledger-store'
import {
  readOrgDepartmentsReadOnly,
  registerModelRoutingDepartmentsReader
} from './pelago-org-departments-readonly'

const tempDirs: string[] = []
const openStores: PelagoModelLedgerStore[] = []

function makeTempDbPath(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return join(dir, 'pelago-model-ledger.sqlite')
}

function makeUsageInput(
  overrides: Partial<PelagoModelUsageEventInput> = {}
): PelagoModelUsageEventInput {
  return {
    id: `ev-${Math.random().toString(36).slice(2)}`,
    botId: 'bot-1',
    deptId: 'dept-1',
    sessionId: 'sess-1',
    agent: 'pelago-direct',
    model: 'gpt-5-mini',
    tier: 'economy',
    billingKind: 'api',
    routingSource: 'auto-tier',
    taskKind: 'report_upward',
    costBasis: 'measured',
    inputTokens: 1_000,
    outputTokens: 500,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    costUsd: 0.01,
    quotaWeight: 0.3,
    usageScope: 'company',
    createdAt: Date.now(),
    ...overrides
  }
}

afterEach(() => {
  registerModelRoutingDepartmentsReader(null)
  closeBotsDbStores()
  while (openStores.length > 0) {
    openStores.pop()?.close()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('PelagoModelLedgerStore R1-04 indexes, worker boundary & single-pass FinOps snapshot', () => {
  it('uses composite indexes (zero full table SCAN) on 50,000 rows for session_id, dept_id, and usage_scope queries', () => {
    const dbPath = makeTempDbPath('pelago-ledger-50k-')
    const store = PelagoModelLedgerStore.open(dbPath)
    store.close()

    const rawDb = new SyncDatabase(dbPath)
    try {
      const now = 1_750_000_000_000
      const insert = rawDb.prepare(
        `INSERT INTO pelago_model_usage_events (
          id, bot_id, dept_id, session_id, agent, model, tier, billing_kind,
          quota_weight, input_tokens, output_tokens, cache_read_tokens,
          cache_creation_tokens, cost_usd, cost_basis, routing_source,
          task_kind, routing_reason, escalated_from_tier, usage_scope,
          token_source, created_at
        ) VALUES (?, ?, ?, ?, 'pelago-direct', 'gpt-5-mini', 'economy', 'api',
          0.3, 100, 50, 0, 0, 0.001, 'measured', 'auto-tier',
          'report_upward', NULL, NULL, ?, 'measured_api', ?)`
      )
      rawDb.exec('BEGIN IMMEDIATE')
      try {
        for (let i = 0; i < 50_000; i += 1) {
          insert.run(
            `ev-${i}`,
            `bot-${i % 30}`,
            `dept-${i % 10}`,
            `sess-${i % 200}`,
            i % 4 === 0 ? 'engineering' : 'company',
            now - (i % 10_000) * 1_000
          )
        }
        rawDb.exec('COMMIT')
      } catch (err) {
        rawDb.exec('ROLLBACK')
        throw err
      }
      rawDb.exec('ANALYZE')

      const explain = (sql: string, ...params: (string | number)[]): string => {
        const rows = rawDb.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as {
          detail: string
        }[]
        return rows.map((r) => r.detail).join(' | ')
      }

      const sessionPlan = explain(
        'SELECT COALESCE(SUM(cost_usd), 0) FROM pelago_model_usage_events WHERE session_id = ? AND created_at >= ?',
        'sess-42',
        now - 3_600_000
      )
      expect(sessionPlan).toContain('idx_pelago_usage_session_time')
      expect(sessionPlan).not.toMatch(/\bSCAN pelago_model_usage_events\b/)

      const deptPlan = explain(
        'SELECT COALESCE(SUM(cost_usd), 0) FROM pelago_model_usage_events WHERE dept_id = ? AND created_at >= ?',
        'dept-3',
        now - 3_600_000
      )
      expect(deptPlan).toContain('idx_pelago_usage_dept_time')
      expect(deptPlan).not.toMatch(/\bSCAN pelago_model_usage_events\b/)

      const scopePlan = explain(
        'SELECT COALESCE(SUM(cost_usd), 0) FROM pelago_model_usage_events WHERE usage_scope = ? AND created_at >= ?',
        'company',
        now - 3_600_000
      )
      expect(scopePlan).toContain('idx_pelago_usage_scope_time')
      expect(scopePlan).not.toMatch(/\bSCAN pelago_model_usage_events\b/)
    } finally {
      rawDb.close()
    }
  })

  it('routes all PelagoModelLedgerRemote operations cleanly across the bots-db-worker boundary', async () => {
    const dbPath = makeTempDbPath('pelago-ledger-worker-')
    let nextReqId = 1
    const remote = createModelLedgerRemote(
      {
        call: async (storeName, path, op, args) => {
          const res = handleBotsDbRequest({ id: nextReqId++, store: storeName, path, op, args })
          if (!res.ok) {
            throw new Error(res.error)
          }
          return res.value
        }
      },
      dbPath
    )

    const now = 1_750_000_000_000
    await remote.recordUsageEvent(
      makeUsageInput({
        id: 'w-1',
        botId: 'bot-alpha',
        deptId: 'dept-eng',
        costUsd: 0.25,
        createdAt: now - 1_000
      })
    )
    await remote.recordUsageEvent(
      makeUsageInput({
        id: 'w-2',
        botId: 'bot-beta',
        deptId: 'dept-eng',
        costUsd: 0.75,
        createdAt: now - 2 * 24 * 60 * 60 * 1_000
      })
    )

    expect(await remote.hasUsageEvent('w-1')).toBe(true)
    const snap = await remote.readAllSpendTotalsSnapshot(now)
    expect(snap.company.dailyUsd).toBeCloseTo(0.25, 6)
    expect(snap.company.weeklyUsd).toBeCloseTo(1, 6)
    expect(snap.byBot['bot-alpha']?.dailyUsd).toBeCloseTo(0.25, 6)
    expect(
      computeDepartmentTotalsFromSnapshot(snap, ['dept-eng'], ['bot-alpha', 'bot-beta']).weeklyUsd
    ).toBeCloseTo(1, 6)

    // Verify cache affinity worker ops round-trip as well.
    await remote.upsertCacheAffinityBatch([
      {
        scopeKey: 's:1',
        providerId: 'prov-1',
        modelId: 'gpt-5-mini',
        keyId: 'k-1',
        ttlMs: 60_000,
        expiresAt: now + 60_000,
        lastHitAt: now
      }
    ])
    const loaded = await remote.loadCacheAffinityActive(now, 10)
    expect(loaded).toHaveLength(1)
    expect(loaded[0]?.keyId).toBe('k-1')

    expect(await remote.clearUsageEvents()).toBe(2)
    expect(await remote.hasUsageEvent('w-1')).toBe(false)
  })

  it('computes 10 departments + 30 bots accurately in single-pass readAllSpendTotalsSnapshot and uses registered departments reader in finopsSummary', async () => {
    const dbPath = makeTempDbPath('pelago-ledger-snap-')
    const store = PelagoModelLedgerStore.open(dbPath)
    openStores.push(store)

    const now = 1_750_000_000_000
    const departments: PelagoDepartmentRecord[] = Array.from({ length: 10 }, (_, d) => ({
      deptId: `dept-${d}`,
      name: `Dept ${d}`,
      kind: 'department',
      kindLabel: null,
      parentDeptId: null,
      headBotId: null,
      linkedGroupId: null,
      autoSyncChannel: false,
      charter: null,
      accentToken: 'primary',
      sortOrder: d,
      modelPolicy: { budget: { dailyHardUsd: 0.1 } },
      createdAt: now,
      updatedAt: now
    }))
    const bots = Array.from({ length: 30 }, (_, b) => ({
      id: `bot-${b}`,
      name: `Bot ${b}`,
      org: { role: 'member', departmentId: `dept-${b % 10}` },
      modelPolicy: { budget: { dailyHardUsd: 0.05 } }
    }))

    for (let b = 0; b < bots.length; b += 1) {
      const bot = bots[b]!
      store.recordUsageEvent(
        makeUsageInput({
          id: `d-${b}`,
          botId: bot.id,
          deptId: bot.org.departmentId,
          costUsd: 0.06,
          quotaWeight: 1,
          createdAt: now - 30_000
        })
      )
      store.recordUsageEvent(
        makeUsageInput({
          id: `w-${b}`,
          botId: bot.id,
          deptId: bot.org.departmentId,
          costUsd: 0.04,
          quotaWeight: 1,
          createdAt: now - 3 * 24 * 60 * 60 * 1_000
        })
      )
    }

    // Verify single-pass snapshot matches per-bot and per-dept SQL queries exactly.
    const snapshot = store.readAllSpendTotalsSnapshot(now)
    expect(snapshot.company).toEqual(store.readCompanySpendTotals(now))
    for (const bot of bots) {
      expect(snapshot.byBot[bot.id]).toEqual(store.readBotSpendTotals(bot.id, now))
    }
    for (const dept of departments) {
      const memberIds = bots.filter((b) => b.org.departmentId === dept.deptId).map((b) => b.id)
      const fromSnap = computeDepartmentTotalsFromSnapshot(snapshot, [dept.deptId], memberIds)
      const fromSql = store.readDepartmentSpendTotals([dept.deptId], now, memberIds)
      expect(fromSnap.dailyUsd).toBeCloseTo(fromSql.dailyUsd, 6)
      expect(fromSnap.weeklyUsd).toBeCloseTo(fromSql.weeklyUsd, 6)
    }

    // Verify registered departments reader serves departments in-memory without opening SyncDatabase,
    // and pelago.models.finopsSummary consumes context.runtime.pelagoModelLedger without N+1 queries.
    const deptReader = vi.fn(() => departments)
    registerModelRoutingDepartmentsReader(deptReader)
    expect(readOrgDepartmentsReadOnly()).toHaveLength(10)
    expect(deptReader).toHaveBeenCalledTimes(1)

    const readBotSpy = vi.fn(() => {
      throw new Error('Should not run N+1 readBotSpendTotals')
    })
    const readDeptSpy = vi.fn(() => {
      throw new Error('Should not run N+1 readDepartmentSpendTotals')
    })
    const ledgerRemote = {
      summarizeUsage: async (opts: Parameters<PelagoModelLedgerStore['summarizeUsage']>[0]) =>
        store.summarizeUsage({ ...opts, now }),
      readAllSpendTotalsSnapshot: async () => store.readAllSpendTotalsSnapshot(now),
      readBotSpendTotals: readBotSpy,
      readDepartmentSpendTotals: readDeptSpy
    }

    const started = performance.now()
    const summary = await PELAGO_MODEL_FINOPS_METHOD.handler(
      { windowDays: 7, scope: 'company' },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal RPC context stub for finopsSummary handler test.
      {
        caller: { kind: 'desktop' },
        plugin: null,
        runtime: {
          bots: { enabled: () => true, list: () => bots },
          pelagoOrg: { listDepartments: async () => departments },
          pelagoModelLedger: ledgerRemote
        }
      } as never
    )
    const elapsedMs = performance.now() - started

    expect(readBotSpy).not.toHaveBeenCalled()
    expect(readDeptSpy).not.toHaveBeenCalled()
    expect(summary.budgetAlerts.filter((a) => a.botId.startsWith('dept:'))).toHaveLength(10)
    expect(summary.budgetAlerts.filter((a) => a.botId.startsWith('bot-'))).toHaveLength(30)
    expect(elapsedMs).toBeLessThan(1_000)
  })
})
