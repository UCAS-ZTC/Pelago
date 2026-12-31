// SQLite migration, async dispatch outcome settlement, and pruning helpers for ZtcEventsStore.
import type {
  ZtcEventEnvelope,
  ZtcEventRuleLastRuns,
  ZtcEventTrace
} from '../../../shared/ztc-events/ztc-event-types'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  ZTC_EVENTS_SCHEMA,
  dispatchRowToRecord,
  eventRowToEnvelope
} from './ztc-events-rows'

export const ZTC_EVENTS_SCHEMA_VERSION = 2

export function initializeZtcEventsSchema(db: SyncDatabase): void {
  db.pragma('journal_mode = WAL')
  db.pragma('busy_timeout = 5000')
  db.exec(ZTC_EVENTS_SCHEMA)
  const migrations = [
    'ALTER TABLE event_dispatches ADD COLUMN metadata_json TEXT',
    'ALTER TABLE event_rules ADD COLUMN tripped_at INTEGER',
    "ALTER TABLE event_guard_state ADD COLUMN rule_id TEXT NOT NULL DEFAULT ''"
  ]
  for (const sql of migrations) {
    try {
      db.exec(sql)
    } catch {
      // Column already exists on fresh or already-migrated databases.
    }
  }
  const storedVersion = Number(db.pragma('user_version', { simple: true }) ?? 0)
  if (storedVersion < ZTC_EVENTS_SCHEMA_VERSION) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const cols = db.prepare('PRAGMA table_info(event_rules)').all() as Record<string, unknown>[]
      if (!cols.some((col) => col.name === 'created_by_bot_id')) {
        db.exec('ALTER TABLE event_rules ADD COLUMN created_by_bot_id TEXT')
      }
      db.exec(
        'CREATE INDEX IF NOT EXISTS idx_event_dispatches_finished_at ON event_dispatches (finished_at DESC, dispatch_id DESC)'
      )
      db.pragma(`user_version = ${ZTC_EVENTS_SCHEMA_VERSION}`)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
  try {
    db.exec(
      "UPDATE event_guard_state SET rule_id = substr(guard_key, 1, instr(guard_key, char(31)) - 1) WHERE rule_id = '' AND instr(guard_key, char(31)) > 1"
    )
    db.exec('CREATE INDEX IF NOT EXISTS idx_event_guard_rule ON event_guard_state (rule_id)')
  } catch {
    // Best-effort backfill/index creation.
  }
}

export function updateEventDispatchAsyncOutcomeRow(
  db: SyncDatabase,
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
  const row = db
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
    db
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

  const siblings = db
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

export function pruneOldEventRows(
  db: SyncDatabase,
  now = Date.now(),
  maxAgeMs = 30 * 24 * 60 * 60_000,
  maxRows = 10_000
): number {
  const cutoff = now - maxAgeMs
  const oldEvents = Number(
    db.prepare('DELETE FROM event_log WHERE occurred_at < ?').run(cutoff).changes
  )
  db.prepare('DELETE FROM event_dispatches WHERE started_at < ?').run(cutoff)
  const excess = Number(
    db
      .prepare(
        `DELETE FROM event_log
          WHERE event_id NOT IN (
            SELECT event_id FROM event_log ORDER BY occurred_at DESC LIMIT ?
          )`
      )
      .run(maxRows).changes
  )
  db.prepare(
    'DELETE FROM event_dispatches WHERE event_id NOT IN (SELECT event_id FROM event_log)'
  ).run()
  db.prepare('DELETE FROM event_guard_state WHERE expires_at <= ?').run(now)
  return oldEvents + excess
}

export function listActiveEventGuardRows(
  db: SyncDatabase,
  now = Date.now()
): { guardKind: 'cooldown' | 'correlation'; guardKey: string; expiresAt: number; updatedAt: number }[] {
  const rows = db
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

export function upsertEventGuardRow(
  db: SyncDatabase,
  guardKind: 'cooldown' | 'correlation',
  guardKey: string,
  ruleId: string,
  expiresAt: number,
  now = Date.now()
): void {
  db.prepare(
    `INSERT INTO event_guard_state (guard_kind, guard_key, rule_id, expires_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(guard_kind, guard_key) DO UPDATE SET
       rule_id = excluded.rule_id,
       expires_at = excluded.expires_at,
       updated_at = excluded.updated_at`
  ).run(guardKind, guardKey, ruleId, expiresAt, now)
}

export function deleteEventGuardRowsForRule(db: SyncDatabase, ruleId: string): void {
  db.prepare('DELETE FROM event_guard_state WHERE rule_id = ?').run(ruleId)
}

export function listEventPageRows(
  db: SyncDatabase,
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
  const rows = db
    .prepare(
      `SELECT *, (SELECT COUNT(*) FROM event_log ${where}) AS matching_total
       FROM event_log ${where} ORDER BY occurred_at DESC LIMIT ?`
    )
    .all(...params, ...params, limit)
  return { events: rows.map(eventRowToEnvelope), total: Number(rows[0]?.matching_total ?? 0) }
}

/** Each rule's newest action that ran; an event it skipped is no run. */
export function latestRuleRunRows(db: SyncDatabase): ZtcEventRuleLastRuns {
  const rows = db
    .prepare(
      `SELECT rule_id, status, error, MAX(started_at) AS at FROM event_dispatches
       WHERE action_kind != 'guard' AND status != 'skipped' GROUP BY rule_id`
    )
    .all()
  return Object.fromEntries(
    rows.map((row) => [
      String(row.rule_id),
      {
        at: Number(row.at),
        ok: row.status === 'ok',
        ...(typeof row.error === 'string' && row.error ? { error: row.error } : {})
      }
    ])
  )
}

export function getEventTraceRows(db: SyncDatabase, correlationId: string): ZtcEventTrace {
  const events = db
    .prepare('SELECT * FROM event_log WHERE correlation_id = ? ORDER BY occurred_at ASC')
    .all(correlationId)
    .map(eventRowToEnvelope)
  const dispatches = db
    .prepare('SELECT * FROM event_dispatches WHERE correlation_id = ? ORDER BY started_at ASC')
    .all(correlationId)
    .map(dispatchRowToRecord)
  return { correlationId, events, dispatches }
}
