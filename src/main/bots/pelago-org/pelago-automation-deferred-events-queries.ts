// SQLite schema & queries for deferred automation events (persisted across restart) and
// timezone-aware per-employee daily schedule pauses.
import { automationDayKey } from '../../../shared/automations/automation-limits'
import type SyncDatabase from '../../sqlite/sync-database'

export type PelagoDeferredAutomationEventRecord = {
  id: number
  automationId: string
  eventKey: string
  eventJson: string
  reason: string
  enqueuedAt: number
  replayedAt: number | null
}

export const PELAGO_AUTOMATION_DEFERRED_EVENTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS pelago_bot_daily_schedule_pauses (
  bot_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  source_automation_id TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (bot_id, day_key)
);
CREATE TABLE IF NOT EXISTS pelago_automation_deferred_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  automation_id TEXT NOT NULL,
  event_key TEXT NOT NULL,
  event_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  enqueued_at INTEGER NOT NULL,
  replayed_at INTEGER,
  UNIQUE (automation_id, event_key)
);
CREATE INDEX IF NOT EXISTS idx_pelago_automation_deferred_pending
  ON pelago_automation_deferred_events (automation_id, replayed_at, enqueued_at, id);
`

export function ensureAutomationDeferredEventsMigration(conn: SyncDatabase): void {
  conn.exec(PELAGO_AUTOMATION_DEFERRED_EVENTS_SCHEMA)
}

type RawDeferredRow = {
  id: number
  automation_id: string
  event_key: string
  event_json: string
  reason: string
  enqueued_at: number
  replayed_at: number | null
}

function rowToDeferredRecord(row: RawDeferredRow): PelagoDeferredAutomationEventRecord {
  return {
    id: row.id,
    automationId: row.automation_id,
    eventKey: row.event_key,
    eventJson: row.event_json,
    reason: row.reason,
    enqueuedAt: row.enqueued_at,
    replayedAt: typeof row.replayed_at === 'number' ? row.replayed_at : null
  }
}

export function enqueueDeferredAutomationEventRow(
  db: SyncDatabase,
  input: {
    automationId: string
    eventKey: string
    eventJson: string
    reason: string
  },
  now = Date.now()
): { enqueued: boolean } {
  const info = db
    .prepare(
      `INSERT OR IGNORE INTO pelago_automation_deferred_events
       (automation_id, event_key, event_json, reason, enqueued_at, replayed_at)
       VALUES (?, ?, ?, ?, ?, NULL)`
    )
    .run(input.automationId, input.eventKey, input.eventJson, input.reason, now)
  return { enqueued: Number(info.changes ?? 0) > 0 }
}

export function listPendingDeferredAutomationEventRows(
  db: SyncDatabase,
  automationId?: string
): PelagoDeferredAutomationEventRecord[] {
  const rows = automationId
    ? (db
        .prepare(
          `SELECT * FROM pelago_automation_deferred_events
           WHERE automation_id = ? AND replayed_at IS NULL
           ORDER BY enqueued_at ASC, id ASC`
        )
        .all(automationId) as RawDeferredRow[])
    : (db
        .prepare(
          `SELECT * FROM pelago_automation_deferred_events
           WHERE replayed_at IS NULL
           ORDER BY enqueued_at ASC, id ASC`
        )
        .all() as RawDeferredRow[])
  return rows.map(rowToDeferredRecord)
}

export function markDeferredAutomationEventReplayedRow(
  db: SyncDatabase,
  id: number,
  now = Date.now()
): boolean {
  const info = db
    .prepare(
      `UPDATE pelago_automation_deferred_events
       SET replayed_at = ?
       WHERE id = ? AND replayed_at IS NULL`
    )
    .run(now, id)
  return Number(info.changes ?? 0) > 0
}

export function setBotDailySchedulePauseRow(
  db: SyncDatabase,
  botId: string,
  dayKey: string,
  paused: boolean,
  sourceAutomationId: string | null,
  now = Date.now()
): { botId: string; dayKey: string; paused: boolean } {
  if (paused) {
    db.prepare(
      `INSERT INTO pelago_bot_daily_schedule_pauses (bot_id, day_key, source_automation_id, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(bot_id, day_key) DO UPDATE SET
         source_automation_id = COALESCE(excluded.source_automation_id, source_automation_id),
         created_at = excluded.created_at`
    ).run(botId, dayKey, sourceAutomationId, now)
  } else {
    // Clearing removes all active pause markers for this employee regardless of which timezone set it.
    db.prepare('DELETE FROM pelago_bot_daily_schedule_pauses WHERE bot_id = ?').run(botId)
  }
  return { botId, dayKey, paused }
}

export function isBotSchedulePausedForDayRow(
  db: SyncDatabase,
  botId: string,
  dayKey: string,
  options?: { timezone?: string; now?: number }
): { paused: boolean; sourceAutomationId: string | null; createdAt?: number | null } {
  if (options?.timezone || options?.now !== undefined) {
    const latest = db
      .prepare(
        `SELECT source_automation_id, created_at
         FROM pelago_bot_daily_schedule_pauses
         WHERE bot_id = ?
         ORDER BY created_at DESC
         LIMIT 1`
      )
      .get(botId) as { source_automation_id: string | null; created_at: number } | undefined
    if (!latest) {
      return { paused: false, sourceAutomationId: null, createdAt: null }
    }
    const now = options.now ?? Date.now()
    const pauseDay = automationDayKey(options.timezone, latest.created_at)
    const currentDay = automationDayKey(options.timezone, now)
    const active = pauseDay === currentDay
    return {
      paused: active,
      sourceAutomationId: active ? latest.source_automation_id : null,
      createdAt: active ? latest.created_at : null
    }
  }
  const row = db
    .prepare(
      `SELECT source_automation_id, created_at
       FROM pelago_bot_daily_schedule_pauses
       WHERE bot_id = ? AND day_key = ?`
    )
    .get(botId, dayKey) as { source_automation_id: string | null; created_at: number } | undefined
  return {
    paused: Boolean(row),
    sourceAutomationId: row?.source_automation_id ?? null,
    createdAt: row?.created_at ?? null
  }
}

export function pruneOldDeferredAutomationEventRows(db: SyncDatabase, cutoffMs: number): void {
  db.prepare(
    'DELETE FROM pelago_automation_deferred_events WHERE replayed_at IS NOT NULL AND replayed_at < ?'
  ).run(cutoffMs)
  db.prepare('DELETE FROM pelago_bot_daily_schedule_pauses WHERE created_at < ?').run(cutoffMs)
}
