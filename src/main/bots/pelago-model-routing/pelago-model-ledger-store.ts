// Dedicated WAL SQLite ledger for Tier 3 handoff checkpoints & persistent FinOps model usage events.
// Stored at `~/.orca/bots/_shared/pelago-model-ledger.sqlite` so upstream journal schemas stay untouched.
import { normalizePelagoRoutingReason } from '../../../shared/agent-session/lifecycle/provider-switch/pelago-provider-handle-pool'
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type {
  PelagoHandoffCheckpointSummary,
  PelagoModelFinopsSummary,
  PelagoModelUsageEventInput,
  PelagoOutputCompressionEventInput,
  PelagoOutputCompressionSavingsSummary
} from '../../../shared/ztc-bots/pelago-model-finops-types'
import type { CacheAffinityEntry } from '../../model-fabric/model-fabric-cache-affinity'
import {
  hasTableColumn,
  openWalDatabase,
  shrinkAndReclaimIdleWalDatabase
} from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'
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
  buildUsageSummaryWhereClause,
  mapRecentRouteRows,
  readHandoffCheckpointRow,
  readSessionUsageTotals,
  writeHandoffCheckpointRow,
  type CachedHandoffCheckpoint,
  type RawRecentRouteRow,
  type UsageSummaryQueryOptions
} from './pelago-model-ledger-queries'
import {
  readMultiSessionSpendUsd,
  readMultiSessionUsageTotals
} from './pelago-model-ledger-session-queries'
import {
  insertOutputCompressionEventRow,
  queryOutputCompressionSummary
} from './pelago-model-ledger-rtk'
import {
  ALL_SPEND_TOTALS_SNAPSHOT_SQL,
  buildScopedSpendTotalsSql,
  buildSpendTotalsSnapshot,
  buildSummarizeUsageSql,
  MODEL_LEDGER_INDEX_SQLS,
  MODEL_LEDGER_MIGRATION_SQLS,
  MODEL_LEDGER_SCHEMA_SQL,
  queryChunkedDepartmentSpend,
  type ModelLedgerSpendTotalsSnapshot
} from './pelago-model-ledger-schema'

export type { CachedHandoffCheckpoint, ModelLedgerSpendTotalsSnapshot }

export const PELAGO_MODEL_LEDGER_SCHEMA_VERSION = 3

const DAY_MS = 24 * 60 * 60 * 1000
const CHECKPOINT_RETENTION_MS = 30 * DAY_MS
const USAGE_RETENTION_MS = 90 * DAY_MS
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000

export class PelagoModelLedgerStore {
  private closed = false
  private lastPrunedAt = 0

  private constructor(private readonly db: SyncDatabase) {}

  get isClosed(): boolean {
    return this.closed
  }

  static open(path: string): PelagoModelLedgerStore {
    const db = openWalDatabase({
      path,
      schemaVersion: PELAGO_MODEL_LEDGER_SCHEMA_VERSION,
      migrate: (conn) => {
        conn.exec(MODEL_LEDGER_SCHEMA_SQL)
        for (const migrationSql of MODEL_LEDGER_MIGRATION_SQLS) {
          const colMatch = /\bADD\s+COLUMN\s+([a-z_]+)/i.exec(migrationSql)
          if (colMatch && hasTableColumn(conn, 'pelago_model_usage_events', colMatch[1]!)) {
            continue
          }
          conn.exec(migrationSql)
        }
        for (const indexSql of MODEL_LEDGER_INDEX_SQLS) {
          conn.exec(indexSql)
        }
      }
    })
    return new PelagoModelLedgerStore(db)
  }

  close(): void { if (!this.closed) { this.closed = true; this.db.close() } }
  dispose(): void { this.close() }
  shrinkMemory(): void { if (!this.closed) { shrinkAndReclaimIdleWalDatabase(this.db) } }

  pruneExpired(now = Date.now(), force = false): void {
    if (this.closed || (!force && now - this.lastPrunedAt < PRUNE_INTERVAL_MS)) { return }
    this.lastPrunedAt = now
    this.db.prepare('DELETE FROM pelago_handoff_checkpoints WHERE created_at < ?').run(now - CHECKPOINT_RETENTION_MS)
    this.db.prepare('DELETE FROM pelago_model_usage_events WHERE created_at < ?').run(now - USAGE_RETENTION_MS)
    this.db.prepare('DELETE FROM pelago_output_compression_savings WHERE created_at < ?').run(now - USAGE_RETENTION_MS)
    this.db.prepare('DELETE FROM pelago_cache_affinity WHERE expires_at <= ?').run(now)
  }

  getCacheAffinityStore() { return createSqliteCacheAffinityStore(() => (this.closed ? null : this.db)) }
  loadCacheAffinityActive(now: number, limit: number): CacheAffinityEntry[] { return this.getCacheAffinityStore().loadActive(now, limit) }
  upsertCacheAffinityBatch(entries: readonly CacheAffinityEntry[]): void { this.getCacheAffinityStore().upsertBatch(entries) }
  deleteCacheAffinityScopeKeys(scopeKeys: readonly string[]): void { this.getCacheAffinityStore().deleteScopeKeys(scopeKeys) }
  deleteCacheAffinityByProvider(providerId: string): void { this.getCacheAffinityStore().deleteByProvider(providerId) }
  deleteCacheAffinityByKey(providerId: string, keyId: string): void { this.getCacheAffinityStore().deleteByKey(providerId, keyId) }
  deleteCacheAffinityByScopePrefix(prefix: string): void { this.getCacheAffinityStore().deleteByScopePrefix(prefix) }
  deleteCacheAffinityExpired(now: number): void { this.getCacheAffinityStore().deleteExpired(now) }

  getHandoffCheckpoint(sessionId: string, epoch: string, throughSequence: number): CachedHandoffCheckpoint | null {
    return this.closed ? null : readHandoffCheckpointRow(this.db, sessionId, epoch, throughSequence)
  }

  saveHandoffCheckpoint(input: {
    sessionId: string; epoch: string; throughSequence: number
    summary: PelagoHandoffCheckpointSummary; modelUsed: string; createdAt?: number
  }): void {
    if (this.closed) { return }
    const now = input.createdAt ?? Date.now()
    writeHandoffCheckpointRow(this.db, { ...input, createdAt: now })
    this.pruneExpired(now)
  }

  hasUsageEvent(id: string): boolean {
    if (this.closed || !id) { return false }
    return Boolean(this.db.prepare('SELECT 1 FROM pelago_model_usage_events WHERE id = ? LIMIT 1').get(id))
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
          input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd, cost_basis,
          routing_source, task_kind, routing_reason, escalated_from_tier, usage_scope, token_source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
        event.taskKind ? sliceAtCodeUnitLimit(String(event.taskKind).trim(), 48) : null,
        event.routingReason
          ? sliceAtCodeUnitLimit(
              normalizePelagoRoutingReason(redactSecretLike(String(event.routingReason))) ?? '',
              240
            ) || null
          : null,
        event.escalatedFromTier ?? null,
        event.usageScope ??
          (event.routingSource === 'avatar-generation'
            ? 'system'
            : event.botId === '__direct__' || event.botId === '__engineering__'
              ? 'engineering'
              : 'company'),
        event.tokenSource ?? 'unknown',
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

  readCompanySpendTotals = (now = Date.now()) =>
    this.readScopedSpendTotals(
      "(usage_scope = 'company' OR ((usage_scope IS NULL OR usage_scope = '') AND bot_id NOT IN ('__direct__', '__engineering__') AND routing_source != 'avatar-generation'))",
      [],
      now
    )

  /** Single-pass 7-day/24-hour spend snapshot for company, all departments, and all bots. */
  readAllSpendTotalsSnapshot(now = Date.now()): ModelLedgerSpendTotalsSnapshot {
    if (this.closed) {
      throw new Error('Model ledger store is closed.')
    }
    const daySince = now - DAY_MS
    const rows = this.db
      .prepare(ALL_SPEND_TOTALS_SNAPSHOT_SQL)
      .all(daySince, daySince, now - 7 * DAY_MS) as unknown as Parameters<typeof buildSpendTotalsSnapshot>[0]
    return buildSpendTotalsSnapshot(rows)
  }

  summarizeUsage(
    options: UsageSummaryQueryOptions = {}
  ): Omit<PelagoModelFinopsSummary, 'budgetAlerts'> {
    const rawDays = options.windowDays
    const finiteDays = typeof rawDays === 'number' && Number.isFinite(rawDays) ? rawDays : 7
    const windowDays = Math.max(1, Math.min(90, Math.floor(finiteDays)))
    const now =
      typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
    if (this.closed) {
      return aggregateUsageEventRows([], windowDays, now)
    }
    const { whereClause, params } = buildUsageSummaryWhereClause(options, now - windowDays * DAY_MS)
    const rows = this.db
      .prepare(buildSummarizeUsageSql(whereClause))
      .all(
        FRONTIER_REF_INPUT_PER_1M,
        FRONTIER_REF_OUTPUT_PER_1M,
        FRONTIER_REF_CACHE_READ_PER_1M,
        ...params
      ) as RawUsageEventRow[]
    const summary = aggregateUsageEventRows(rows, windowDays, now)
    const rtkSavings = this.summarizeOutputCompressionSavings(windowDays, now)
    const withRtk = rtkSavings.events > 0 ? { ...summary, outputCompressionSavings: rtkSavings } : summary
    if (!options.includeRecentRoutes) {
      return withRtk
    }
    const recentRaw = this.db
      .prepare(
        `SELECT id, bot_id, agent, model, tier, task_kind, routing_source, routing_reason,
                escalated_from_tier, cost_basis, cost_usd, usage_scope, token_source, created_at
         FROM pelago_model_usage_events
         WHERE ${whereClause}
         ORDER BY created_at DESC
         LIMIT 40`
      )
      .all(...params) as RawRecentRouteRow[]
    return { ...withRtk, recentRoutes: mapRecentRouteRows(recentRaw) }
  }

  readSessionSpendUsd(sessionId: string, sinceMs = 0): number {
    return this.closed || !sessionId ? 0 : readMultiSessionSpendUsd(this.db, [sessionId], sinceMs)
  }

  readSessionsSpendUsd(sessionIds: readonly string[], sinceMs = 0, untilMs?: number): number {
    return this.closed ? 0 : readMultiSessionSpendUsd(this.db, sessionIds, sinceMs, untilMs)
  }

  readSessionUsage(sessionId: string, sinceMs: number, untilMs: number, turnId?: string) { return this.closed || !sessionId ? null : readSessionUsageTotals(this.db, sessionId, sinceMs, untilMs, turnId) }

  readSessionsUsage(sessionIds: readonly string[], sinceMs: number, untilMs: number) {
    return this.closed ? null : readMultiSessionUsageTotals(this.db, sessionIds, sinceMs, untilMs)
  }

  recordOutputCompressionEvent(event: PelagoOutputCompressionEventInput): boolean {
    if (this.closed) { return false }
    const now = event.createdAt ?? Date.now()
    const inserted = insertOutputCompressionEventRow(this.db, event, now)
    if (inserted) { this.pruneExpired(now) }
    return inserted
  }

  summarizeOutputCompressionSavings(windowDays = 7, now = Date.now()): PelagoOutputCompressionSavingsSummary {
    return this.closed
      ? { events: 0, rawTokens: 0, compressedTokens: 0, savedTokens: 0, savingsPercent: 0, byFamily: [] }
      : queryOutputCompressionSummary(this.db, windowDays, now)
  }

  /** Deletes all recorded usage events (e.g. clearing historical test runs). */
  clearUsageEvents(): number {
    if (this.closed) { return 0 }
    const res = this.db.prepare('DELETE FROM pelago_model_usage_events').run()
    return Number(res.changes ?? 0)
  }
}

export {
  bindHostModelLedgerWorker,
  closeHostModelLedgerStore,
  getHostModelLedgerRemote,
  getHostModelLedgerStore,
  hasBoundHostModelLedgerWorker,
  resolveModelLedgerRemote
} from './pelago-model-ledger-singleton'
