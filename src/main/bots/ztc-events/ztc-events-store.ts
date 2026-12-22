// SQLite store for ZTC event rules, event log, and dispatch causal traces (runs in bots DB worker).
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  ZTC_EVENT_CIRCUIT_BREAKER_THRESHOLD,
  ZTC_EVENT_DEFAULT_MAX_DEPTH,
  ZTC_EVENT_HARD_MAX_DEPTH,
  type ZtcEventDispatchRecord,
  type ZtcEventEnvelope,
  type ZtcEventRoute,
  type ZtcEventRule,
  type ZtcEventTrace
} from '../../../shared/ztc-events/ztc-event-types'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import SyncDatabase from '../../sqlite/sync-database'
import {
  ZTC_EVENTS_SCHEMA,
  dispatchRowToRecord,
  eventRowToEnvelope,
  eventRuleRowToRecord
} from './ztc-events-rows'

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
      db.pragma('journal_mode = WAL')
      db.pragma('busy_timeout = 5000')
      db.exec(ZTC_EVENTS_SCHEMA)
      try {
        db.exec('ALTER TABLE event_dispatches ADD COLUMN metadata_json TEXT')
      } catch {
        // Column already exists on fresh or already-migrated databases.
      }
      try {
        db.exec('ALTER TABLE event_rules ADD COLUMN tripped_at INTEGER')
      } catch {
        // Column already exists on fresh or already-migrated databases.
      }
      try {
        db.exec("ALTER TABLE event_guard_state ADD COLUMN rule_id TEXT NOT NULL DEFAULT ''")
      } catch {
        // Column already exists on fresh or already-migrated databases.
      }
      try {
        db.exec(
          "UPDATE event_guard_state SET rule_id = substr(guard_key, 1, instr(guard_key, char(31)) - 1) WHERE rule_id = '' AND instr(guard_key, char(31)) > 1"
        )
        db.exec('CREATE INDEX IF NOT EXISTS idx_event_guard_rule ON event_guard_state (rule_id)')
      } catch {
        // Best-effort backfill/index creation.
      }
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
           routes_json, failure_count, circuit_broken, tripped_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, ?, ?)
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
        input.cooldownMs ?? existing?.cooldownMs ?? 0,
        JSON.stringify(input.routes),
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

  listActiveGuards(
    now = Date.now()
  ): { guardKind: 'cooldown' | 'correlation'; guardKey: string; expiresAt: number; updatedAt: number }[] {
    const rows = this.db
      .prepare(
        'SELECT guard_kind, guard_key, expires_at, updated_at FROM event_guard_state WHERE expires_at > ? ORDER BY updated_at DESC LIMIT 4000'
      )
      .all(now)
    return rows.map((row) => ({
      guardKind: row.guard_kind === 'cooldown' ? 'cooldown' : 'correlation',
      guardKey: String(row.guard_key),
      expiresAt: Number(row.expires_at),
      updatedAt: Number(row.updated_at)
    }))
  }

  upsertGuard(
    guardKind: 'cooldown' | 'correlation',
    guardKey: string,
    ruleId: string,
    expiresAt: number,
    now = Date.now()
  ): void {
    this.db
      .prepare(
        `INSERT INTO event_guard_state (guard_kind, guard_key, rule_id, expires_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(guard_kind, guard_key) DO UPDATE SET
           rule_id = excluded.rule_id,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`
      )
      .run(guardKind, guardKey, ruleId, expiresAt, now)
  }

  deleteGuardsForRule(ruleId: string): void {
    this.db
      .prepare('DELETE FROM event_guard_state WHERE rule_id = ?')
      .run(ruleId)
  }

  updateDispatchAsyncOutcome(
    dispatchId: string,
    status: 'ok' | 'failed' | 'canceled',
    error: string | null,
    finishedAt = Date.now()
  ): {
    found: boolean
    updated: boolean
    alreadySettled: boolean
    startedAt?: number
    allDispatchesSettled?: boolean
    anyFailed?: boolean
  } {
    const row = this.db
      .prepare(
        'SELECT event_id, rule_id, started_at, metadata_json, summary FROM event_dispatches WHERE dispatch_id = ?'
      )
      .get(dispatchId)
    if (!row) {
      return { found: false, updated: false, alreadySettled: false }
    }
    let nextMeta: Record<string, unknown> = {}
    if (typeof row.metadata_json === 'string') {
      try {
        const parsed = JSON.parse(row.metadata_json)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          nextMeta = { ...(parsed as Record<string, unknown>) }
        }
      } catch {
        nextMeta = {}
      }
    }
    if (typeof nextMeta.asyncSettledStatus === 'string') {
      return { found: true, updated: false, alreadySettled: true }
    }
    nextMeta.asyncPending = false
    nextMeta.asyncSettledStatus = status
    const prevSummary = typeof row.summary === 'string' ? row.summary : ''
    const nextSummary =
      status === 'failed' && error
        ? `${prevSummary ? `${prevSummary} · ` : ''}Async pipeline failed: ${error.slice(0, 220)}`
        : status === 'ok'
          ? `${prevSummary ? `${prevSummary} · ` : ''}Async pipeline completed`
          : status === 'canceled'
            ? `${prevSummary ? `${prevSummary} · ` : ''}Async pipeline canceled`
            : prevSummary
    const storedStatus = status === 'canceled' ? 'skipped' : status
    const changed =
      this.db
        .prepare(
          `UPDATE event_dispatches
              SET status = ?,
                  summary = ?,
                  error = ?,
                  metadata_json = ?,
                  finished_at = ?
            WHERE dispatch_id = ?`
        )
        .run(
          storedStatus,
          nextSummary || null,
          status === 'failed' && error ? error.slice(0, 1_000) : null,
          JSON.stringify(nextMeta),
          finishedAt,
          dispatchId
        ).changes > 0

    const siblings = this.db
      .prepare(
        "SELECT status, metadata_json FROM event_dispatches WHERE event_id = ? AND rule_id = ? AND action_kind != 'guard'"
      )
      .all(String(row.event_id), String(row.rule_id))
    let allDispatchesSettled = true
    let anyFailed = false
    for (const sib of siblings) {
      if (String(sib.status) === 'failed') {
        anyFailed = true
      }
      if (typeof sib.metadata_json === 'string') {
        try {
          const meta = JSON.parse(sib.metadata_json) as Record<string, unknown>
          if (meta?.asyncPending === true) {
            allDispatchesSettled = false
          }
        } catch {
          // Ignore malformed sibling metadata.
        }
      }
    }
    return {
      found: true,
      updated: changed,
      alreadySettled: false,
      startedAt: Number(row.started_at),
      allDispatchesSettled,
      anyFailed
    }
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
    const clauses: string[] = []
    const params: (string | number)[] = []
    if (filter.type) {
      clauses.push('type = ?')
      params.push(filter.type)
    }
    if (filter.correlationId) {
      clauses.push('correlation_id = ?')
      params.push(filter.correlationId)
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const limit = Math.min(200, Math.max(1, filter.limit ?? 50))
    const rows = this.db
      .prepare(
        `SELECT *, (SELECT COUNT(*) FROM event_log ${where}) AS matching_total
         FROM event_log ${where} ORDER BY occurred_at DESC LIMIT ?`
      )
      .all(...params, ...params, limit)
    return { events: rows.map(eventRowToEnvelope), total: Number(rows[0]?.matching_total ?? 0) }
  }

  appendDispatch(record: ZtcEventDispatchRecord): void {
    this.db
      .prepare(
        `INSERT INTO event_dispatches (
           dispatch_id, event_id, correlation_id, rule_id, rule_name, route_id, route_name,
           action_kind, status, summary, error, metadata_json, started_at, finished_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.dispatchId,
        record.eventId,
        record.correlationId,
        record.ruleId,
        record.ruleName,
        record.routeId,
        record.routeName,
        record.actionKind,
        record.status,
        record.summary ?? null,
        record.error ?? null,
        record.metadata ? JSON.stringify(record.metadata) : null,
        record.startedAt,
        record.finishedAt
      )
  }

  getTrace(correlationId: string): ZtcEventTrace {
    const events = this.db
      .prepare('SELECT * FROM event_log WHERE correlation_id = ? ORDER BY occurred_at ASC')
      .all(correlationId)
      .map(eventRowToEnvelope)
    const dispatches = this.db
      .prepare('SELECT * FROM event_dispatches WHERE correlation_id = ? ORDER BY started_at ASC')
      .all(correlationId)
      .map(dispatchRowToRecord)
    return { correlationId, events, dispatches }
  }

  pruneOld(now = Date.now(), maxAgeMs = 30 * 24 * 60 * 60_000, maxRows = 10_000): number {
    const cutoff = now - maxAgeMs
    const oldEvents = Number(
      this.db.prepare('DELETE FROM event_log WHERE occurred_at < ?').run(cutoff).changes
    )
    this.db.prepare('DELETE FROM event_dispatches WHERE started_at < ?').run(cutoff)
    const excess = Number(
      this.db
        .prepare(
          `DELETE FROM event_log
            WHERE event_id NOT IN (
              SELECT event_id FROM event_log ORDER BY occurred_at DESC LIMIT ?
            )`
        )
        .run(maxRows).changes
    )
    this.db
      .prepare(
        'DELETE FROM event_dispatches WHERE event_id NOT IN (SELECT event_id FROM event_log)'
      )
      .run()
    this.db.prepare('DELETE FROM event_guard_state WHERE expires_at <= ?').run(now)
    return oldEvents + excess
  }
}
