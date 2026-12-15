// Dedicated WAL SQLite ledger for Tier 3 handoff checkpoints & persistent FinOps model usage events.
// Stored at `~/.orca/bots/_shared/pelago-model-ledger.sqlite` so upstream journal schemas stay untouched.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type {
  PelagoHandoffCheckpointSummary,
  PelagoModelFinopsSummary,
  PelagoModelUsageEventInput
} from '../../../shared/ztc-bots/pelago-model-finops-types'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import SyncDatabase from '../../sqlite/sync-database'
import {
  aggregateUsageEventRows,
  FRONTIER_REF_CACHE_READ_PER_1M,
  FRONTIER_REF_INPUT_PER_1M,
  FRONTIER_REF_OUTPUT_PER_1M,
  roundQuota,
  roundUsd,
  safeNonNegInt,
  safeNonNegNumber,
  type RawUsageEventRow
} from './pelago-model-finops-aggregation'
import { createSqliteCacheAffinityStore } from './pelago-model-cache-affinity-store'
import {
  buildScopedSpendTotalsSql,
  buildSummarizeUsageSql,
  isValidCheckpointSummary,
  MODEL_LEDGER_SCHEMA_SQL,
  queryChunkedDepartmentSpend
} from './pelago-model-ledger-schema'
import {
  collectSubtreeDepartmentIds,
  readOrgDepartmentsReadOnly
} from './pelago-org-departments-readonly'

const DAY_MS = 24 * 60 * 60 * 1000
const CHECKPOINT_RETENTION_MS = 30 * DAY_MS
const USAGE_RETENTION_MS = 90 * DAY_MS
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000

export type CachedHandoffCheckpoint = {
  sessionId: string
  epoch: string
  throughSequence: number
  summary: PelagoHandoffCheckpointSummary
  modelUsed: string
  createdAt: number
}

export class PelagoModelLedgerStore {
  private closed = false
  private lastPrunedAt = 0

  private constructor(private readonly db: SyncDatabase) {}

  get isClosed(): boolean {
    return this.closed
  }

  static open(path: string): PelagoModelLedgerStore {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true })
    }
    const db = new SyncDatabase(path)
    try {
      db.pragma('busy_timeout = 5000')
      db.pragma('journal_mode = WAL')
      db.exec(MODEL_LEDGER_SCHEMA_SQL)
      try {
        db.exec(
          'ALTER TABLE pelago_model_usage_events ADD COLUMN cache_creation_tokens INTEGER NOT NULL DEFAULT 0'
        )
      } catch {
        // Column already exists on fresh or previously migrated databases.
      }
      if (path !== ':memory:') {
        hardenSqliteDatabaseFiles(path)
      }
      return new PelagoModelLedgerStore(db)
    } catch (err) {
      try {
        db.close()
      } catch {
        // Ignore secondary close error on failed init.
      }
      throw err
    }
  }

  close(): void {
    if (!this.closed) {
      this.closed = true
      this.db.close()
    }
  }

  pruneExpired(now = Date.now(), force = false): void {
    if (this.closed || (!force && now - this.lastPrunedAt < PRUNE_INTERVAL_MS)) {
      return
    }
    this.lastPrunedAt = now
    this.db
      .prepare('DELETE FROM pelago_handoff_checkpoints WHERE created_at < ?')
      .run(now - CHECKPOINT_RETENTION_MS)
    this.db
      .prepare('DELETE FROM pelago_model_usage_events WHERE created_at < ?')
      .run(now - USAGE_RETENTION_MS)
    this.db.prepare('DELETE FROM pelago_cache_affinity WHERE expires_at <= ?').run(now)
  }

  getCacheAffinityStore() {
    return createSqliteCacheAffinityStore(() => (this.closed ? null : this.db))
  }

  getHandoffCheckpoint(
    sessionId: string,
    epoch: string,
    throughSequence: number
  ): CachedHandoffCheckpoint | null {
    if (this.closed) {
      return null
    }
    const row = this.db
      .prepare(
        `SELECT session_id, epoch, through_sequence, summary_json, model_used, created_at
         FROM pelago_handoff_checkpoints
         WHERE session_id = ? AND epoch = ? AND through_sequence = ?`
      )
      .get(sessionId, epoch, throughSequence) as
      | {
          session_id: string
          epoch: string
          through_sequence: number
          summary_json: string
          model_used: string
          created_at: number
        }
      | undefined
    if (!row) {
      return null
    }
    try {
      const parsed: unknown = JSON.parse(row.summary_json)
      if (!isValidCheckpointSummary(parsed)) {
        return null
      }
      return {
        sessionId: row.session_id,
        epoch: row.epoch,
        throughSequence: row.through_sequence,
        summary: parsed,
        modelUsed: row.model_used,
        createdAt: row.created_at
      }
    } catch {
      return null
    }
  }

  saveHandoffCheckpoint(input: {
    sessionId: string
    epoch: string
    throughSequence: number
    summary: PelagoHandoffCheckpointSummary
    modelUsed: string
    createdAt?: number
  }): void {
    if (this.closed) {
      return
    }
    const now = input.createdAt ?? Date.now()
    this.db
      .prepare(
        `INSERT OR REPLACE INTO pelago_handoff_checkpoints
         (session_id, epoch, through_sequence, summary_json, model_used, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.sessionId,
        input.epoch,
        safeNonNegInt(input.throughSequence),
        JSON.stringify(input.summary),
        input.modelUsed.slice(0, 160),
        now
      )
    this.pruneExpired(now)
  }

  hasUsageEvent(id: string): boolean {
    if (this.closed || !id) {
      return false
    }
    return Boolean(
      this.db.prepare('SELECT 1 FROM pelago_model_usage_events WHERE id = ? LIMIT 1').get(id)
    )
  }

  recordUsageEvent(event: PelagoModelUsageEventInput): boolean {
    if (this.closed || !event.id || !event.botId || !event.sessionId) {
      return false
    }
    const now = event.createdAt ?? Date.now()
    const info = this.db
      .prepare(
        `INSERT OR IGNORE INTO pelago_model_usage_events
         (id, bot_id, dept_id, session_id, agent, model, tier, billing_kind, quota_weight,
          input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd, cost_basis, routing_source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        event.id.slice(0, 200),
        event.botId.slice(0, 128),
        event.deptId ? event.deptId.slice(0, 128) : null,
        event.sessionId.slice(0, 160),
        String(event.agent).slice(0, 64),
        event.model ? event.model.slice(0, 256) : null,
        event.tier,
        event.billingKind,
        safeNonNegNumber(event.quotaWeight),
        safeNonNegInt(event.inputTokens),
        safeNonNegInt(event.outputTokens),
        safeNonNegInt(event.cacheReadTokens),
        safeNonNegInt(event.cacheCreationTokens),
        safeNonNegNumber(event.costUsd),
        event.costBasis,
        event.routingSource.slice(0, 48),
        now
      )
    this.pruneExpired(now)
    return info.changes > 0
  }

  private readScopedSpendTotals(
    extraWhere: string,
    extraParams: readonly (string | number)[],
    now = Date.now()
  ): { dailyUsd: number; weeklyUsd: number; dailyQuotaUnits: number } {
    if (this.closed) {
      throw new Error('Model ledger store is closed.')
    }
    const daySince = now - DAY_MS
    const row = this.db
      .prepare(buildScopedSpendTotalsSql(extraWhere))
      .get(daySince, daySince, ...extraParams, now - 7 * DAY_MS) as
      | { daily_usd: number; weekly_usd: number; daily_quota: number }
      | undefined
    return {
      dailyUsd: roundUsd(safeNonNegNumber(row?.daily_usd)),
      weeklyUsd: roundUsd(safeNonNegNumber(row?.weekly_usd)),
      dailyQuotaUnits: roundQuota(safeNonNegNumber(row?.daily_quota))
    }
  }

  readBotSpendTotals = (botId: string, now = Date.now()) =>
    this.readScopedSpendTotals('bot_id = ?', [botId], now)

  readDepartmentSpendTotals = (
    deptIds: string | readonly string[],
    now = Date.now(),
    memberBotIds?: readonly string[]
  ) =>
    queryChunkedDepartmentSpend(
      (where, params) => this.readScopedSpendTotals(where, params, now),
      deptIds,
      memberBotIds
    )

  readCompanySpendTotals = (now = Date.now()) => this.readScopedSpendTotals('', [], now)

  summarizeUsage(
    options: {
      windowDays?: number
      botId?: string
      deptId?: string
      deptIds?: readonly string[]
      memberBotIds?: readonly string[]
      departments?: readonly PelagoDepartmentRecord[]
      now?: number
    } = {}
  ): Omit<PelagoModelFinopsSummary, 'budgetAlerts'> {
    const rawDays = options.windowDays
    const finiteDays = typeof rawDays === 'number' && Number.isFinite(rawDays) ? rawDays : 7
    const windowDays = Math.max(1, Math.min(90, Math.floor(finiteDays)))
    const now =
      typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
    if (this.closed) {
      return aggregateUsageEventRows([], windowDays, now)
    }
    const clauses = ['created_at >= ?']
    const params: (string | number)[] = [now - windowDays * DAY_MS]
    if (options.botId) {
      clauses.push('bot_id = ?')
      params.push(options.botId)
    }
    if (options.deptId || (options.deptIds && options.deptIds.length > 0)) {
      const departments = options.departments ?? readOrgDepartmentsReadOnly()
      const resolvedDeptIds = [
        ...new Set(
          [
            ...(options.deptIds ?? []),
            ...(options.deptId ? collectSubtreeDepartmentIds(departments, options.deptId) : [])
          ].filter(Boolean)
        )
      ]
      const subtreeSet = new Set(resolvedDeptIds)
      const headBotIds = departments
        .filter((d) => subtreeSet.has(d.deptId) && d.headBotId)
        .map((d) => d.headBotId!)
      const resolvedMemberBotIds = [
        ...new Set([...(options.memberBotIds ?? []), ...headBotIds].filter(Boolean))
      ]
      const deptBranches: string[] = []
      if (resolvedDeptIds.length > 0) {
        deptBranches.push(`dept_id IN (${resolvedDeptIds.map(() => '?').join(', ')})`)
        params.push(...resolvedDeptIds)
      }
      if (resolvedMemberBotIds.length > 0) {
        deptBranches.push(
          `(dept_id IS NULL AND bot_id IN (${resolvedMemberBotIds.map(() => '?').join(', ')}))`
        )
        params.push(...resolvedMemberBotIds)
      }
      if (deptBranches.length > 0) {
        clauses.push(`(${deptBranches.join(' OR ')})`)
      }
    }
    const rows = this.db
      .prepare(buildSummarizeUsageSql(clauses.join(' AND ')))
      .all(
        FRONTIER_REF_INPUT_PER_1M,
        FRONTIER_REF_OUTPUT_PER_1M,
        FRONTIER_REF_CACHE_READ_PER_1M,
        ...params
      ) as RawUsageEventRow[]
    return aggregateUsageEventRows(rows, windowDays, now)
  }

  readSessionSpendUsd(sessionId: string, sinceMs = 0): number {
    if (this.closed || !sessionId) {
      return 0
    }
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(cost_usd), 0) AS total_usd
         FROM pelago_model_usage_events
         WHERE session_id = ? AND created_at >= ?`
      )
      .get(sessionId, Math.max(0, Math.floor(sinceMs))) as { total_usd: number } | undefined
    return roundUsd(safeNonNegNumber(row?.total_usd))
  }

  /** Deletes all recorded usage events (e.g. clearing historical test runs). */
  clearUsageEvents(): number {
    if (this.closed) {
      return 0
    }
    const res = this.db.prepare('DELETE FROM pelago_model_usage_events').run()
    return Number(res.changes ?? 0)
  }
}

export { closeHostModelLedgerStore, getHostModelLedgerStore } from './pelago-model-ledger-singleton'
