// SQLite store for ZTC event rules, event log, and dispatch causal traces (runs in bots DB worker).
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  ZTC_EVENT_CIRCUIT_BREAKER_THRESHOLD,
  ZTC_EVENT_DEFAULT_COOLDOWN_MS,
  ZTC_EVENT_DEFAULT_MAX_DEPTH,
  ZTC_EVENT_HARD_MAX_DEPTH,
  type ZtcEventDispatchRecord,
  type ZtcEventEnvelope,
  type ZtcEventRoute,
  type ZtcEventRule,
  type ZtcEventRuleLastRuns,
  type ZtcEventTrace
} from '../../../shared/ztc-events/ztc-event-types'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import SyncDatabase from '../../sqlite/sync-database'
import { eventRowToEnvelope, eventRuleRowToRecord } from './ztc-events-rows'
import {
  deleteEventGuardRowsForRule,
  getEventTraceRows,
  latestRuleRunRows,
  initializeZtcEventsSchema,
  listActiveEventGuardRows,
  listEventPageRows,
  pruneOldEventRows,
  updateEventDispatchAsyncOutcomeRow,
  upsertEventGuardRow
} from './ztc-events-store-ops'
import {
  insertEventDispatchRow,
  listEventDispatchesKeysetRows,
  listWakeBotNewChatDispatchesRows,
  type ZtcEventDispatchesKeysetFilter,
  type ZtcEventDispatchWithContext,
  type ZtcWakeBotSessionDispatch
} from './ztc-events-dispatch-keyset'
import {
  listFinishedEventDispatchesRows,
  type ZtcFinishedEventDispatchesFilter
} from './ztc-events-finished-queries'

export type ZtcEventRuleUpsertInput = {
  id?: string
  name: string
  description?: string
  enabled?: boolean
  eventTypes: string[]
  matchMode?: 'all' | 'first'
  maxDepth?: number
  cooldownMs?: number
  routes: ZtcEventRoute[]
  createdByBotId?: string | null
}

export class ZtcEventsStore {
  private closed = false

  private constructor(private readonly db: SyncDatabase) {}

  static open(path: string): ZtcEventsStore {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true })
    }
    const db = new SyncDatabase(path)
    try {
      initializeZtcEventsSchema(db)
      hardenSqliteDatabaseFiles(path)
      return new ZtcEventsStore(db)
    } catch (err) {
      try {
        db.close()
      } catch {
        // Ignore close error during failed init.
      }
      throw err
    }
  }

  dispose(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.db.close()
  }

  shrinkMemory(): void {
    if (!this.db.isTransaction) {
      try {
        this.db.pragma('shrink_memory')
      } catch {
        // Best-effort release.
      }
    }
  }

  listRules(): ZtcEventRule[] {
    return this.db
      .prepare('SELECT * FROM event_rules ORDER BY updated_at DESC, name ASC')
      .all()
      .map(eventRuleRowToRecord)
  }

  getRule(id: string): ZtcEventRule | null {
    const row = this.db.prepare('SELECT * FROM event_rules WHERE id = ?').get(id)
    return row ? eventRuleRowToRecord(row) : null
  }

  upsertRule(input: ZtcEventRuleUpsertInput, now = Date.now()): ZtcEventRule {
    const id = input.id?.trim() || `rule-${randomUUID().slice(0, 8)}`
    const existing = this.getRule(id)
    const maxDepth = Math.min(
      ZTC_EVENT_HARD_MAX_DEPTH,
      Math.max(1, input.maxDepth ?? existing?.maxDepth ?? ZTC_EVENT_DEFAULT_MAX_DEPTH)
    )
    this.db
      .prepare(
        `INSERT INTO event_rules (
           id, name, description, enabled, event_types_json, match_mode, max_depth, cooldown_ms,
           routes_json, failure_count, circuit_broken, tripped_at, created_by_bot_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           enabled = excluded.enabled,
           event_types_json = excluded.event_types_json,
           match_mode = excluded.match_mode,
           max_depth = excluded.max_depth,
           cooldown_ms = excluded.cooldown_ms,
           routes_json = excluded.routes_json,
           failure_count = 0,
           circuit_broken = 0,
           tripped_at = NULL,
           updated_at = excluded.updated_at`
      )
      .run(
        id,
        input.name,
        input.description ?? null,
        (input.enabled ?? existing?.enabled ?? true) ? 1 : 0,
        JSON.stringify(input.eventTypes),
        input.matchMode ?? existing?.matchMode ?? 'all',
        maxDepth,
        input.cooldownMs ?? existing?.cooldownMs ?? ZTC_EVENT_DEFAULT_COOLDOWN_MS,
        JSON.stringify(input.routes),
        existing ? (existing.createdByBotId ?? null) : (input.createdByBotId ?? null),
        existing?.createdAt ?? now,
        now
      )
    return this.getRule(id)!
  }

  toggleRule(
    id: string,
    enabled: boolean,
    resetCircuitBreaker = true,
    now = Date.now()
  ): ZtcEventRule | null {
    const existing = this.getRule(id)
    if (!existing) {
      return null
    }
    this.db
      .prepare(
        `UPDATE event_rules
            SET enabled = ?,
                failure_count = CASE WHEN ? = 1 THEN 0 ELSE failure_count END,
                circuit_broken = CASE WHEN ? = 1 THEN 0 ELSE circuit_broken END,
                tripped_at = CASE WHEN ? = 1 THEN NULL ELSE tripped_at END,
                updated_at = ?
          WHERE id = ?`
      )
      .run(
        enabled ? 1 : 0,
        resetCircuitBreaker ? 1 : 0,
        resetCircuitBreaker ? 1 : 0,
        resetCircuitBreaker ? 1 : 0,
        now,
        id
      )
    return this.getRule(id)
  }

  recordRuleOutcome(
    id: string,
    ok: boolean,
    now = Date.now(),
    options?: { fromAsync?: boolean; minStartedAt?: number }
  ): ZtcEventRule | null {
    const existing = this.getRule(id)
    if (!existing) {
      return null
    }
    // Never allow a late async completion to silently un-trip a circuit-broken rule (only explicit owner reset resets it).
    if (options?.fromAsync && existing.circuitBroken && ok) {
      return existing
    }
    // Ignore stale async failures from runs launched before the owner edited or reset this rule.
    if (
      options?.fromAsync &&
      !ok &&
      typeof options.minStartedAt === 'number' &&
      options.minStartedAt < existing.updatedAt &&
      existing.failureCount === 0 &&
      !existing.circuitBroken
    ) {
      return existing
    }
    const nextFailures = ok ? 0 : existing.failureCount + 1
    const broken = ok ? 0 : nextFailures >= ZTC_EVENT_CIRCUIT_BREAKER_THRESHOLD ? 1 : 0
    const nextTrippedAt = ok ? null : broken === 1 ? (existing.trippedAt ?? now) : null
    this.db
      .prepare(
        'UPDATE event_rules SET failure_count = ?, circuit_broken = ?, tripped_at = ?, updated_at = ? WHERE id = ?'
      )
      .run(nextFailures, broken, nextTrippedAt, now, id)
    return this.getRule(id)
  }

  deleteRule(id: string): boolean {
    this.deleteGuardsForRule(id)
    return this.db.prepare('DELETE FROM event_rules WHERE id = ?').run(id).changes > 0
  }

  listActiveGuards(now = Date.now()) {
    return listActiveEventGuardRows(this.db, now)
  }

  upsertGuard(
    guardKind: 'cooldown' | 'correlation',
    guardKey: string,
    ruleId: string,
    expiresAt: number,
    now = Date.now()
  ): void {
    upsertEventGuardRow(this.db, guardKind, guardKey, ruleId, expiresAt, now)
  }

  deleteGuardsForRule(ruleId: string): void {
    deleteEventGuardRowsForRule(this.db, ruleId)
  }

  updateDispatchAsyncOutcome(
    dispatchId: string,
    status: 'ok' | 'failed' | 'canceled',
    error: string | null,
    finishedAt = Date.now()
  ) {
    return updateEventDispatchAsyncOutcomeRow(this.db, dispatchId, status, error, finishedAt)
  }

  appendEvent(event: ZtcEventEnvelope): void {
    this.db
      .prepare(
        `INSERT INTO event_log (
           event_id, type, source, occurred_at, correlation_id, parent_event_id,
           root_key, depth, actor_bot_id, subject, payload_json, result_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        event.eventId,
        event.type,
        event.source,
        event.occurredAt,
        event.correlationId,
        event.parentEventId ?? null,
        event.rootKey,
        event.depth,
        event.actorBotId ?? null,
        event.subject ?? null,
        JSON.stringify(event.payload),
        JSON.stringify(event.result)
      )
  }

  getEvent(eventId: string): ZtcEventEnvelope | null {
    const row = this.db.prepare('SELECT * FROM event_log WHERE event_id = ?').get(eventId)
    return row ? eventRowToEnvelope(row) : null
  }

  listEvents(
    filter: { type?: string; correlationId?: string; limit?: number } = {}
  ): ZtcEventEnvelope[] {
    return this.listEventPage(filter).events
  }

  listEventPage(
    filter: { type?: string; correlationId?: string; limit?: number } = {}
  ): { events: ZtcEventEnvelope[]; total: number } {
    return listEventPageRows(this.db, filter)
  }

  appendDispatch(record: ZtcEventDispatchRecord): void {
    insertEventDispatchRow(this.db, record)
  }

  latestRuleRuns(): ZtcEventRuleLastRuns {
    return latestRuleRunRows(this.db)
  }

  getTrace(correlationId: string): ZtcEventTrace {
    return getEventTraceRows(this.db, correlationId)
  }

  listDispatchesKeyset(filter?: ZtcEventDispatchesKeysetFilter): ZtcEventDispatchWithContext[] {
    return listEventDispatchesKeysetRows(this.db, filter)
  }

  listFinishedDispatches(filter: ZtcFinishedEventDispatchesFilter): ZtcEventDispatchWithContext[] {
    return listFinishedEventDispatchesRows(this.db, filter)
  }

  listWakeBotNewChatDispatches(botId: string, limit?: number): ZtcWakeBotSessionDispatch[] {
    return listWakeBotNewChatDispatchesRows(this.db, botId, limit)
  }

  pruneOld(now = Date.now(), maxAgeMs = 30 * 24 * 60 * 60_000, maxRows = 10_000): number {
    return pruneOldEventRows(this.db, now, maxAgeMs, maxRows)
  }
}
