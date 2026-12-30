// SQLite schema & queries for per-day automation guards (needs_owner pauses, daily cost cap notices,
// and owner-requested per-employee daily schedule pauses).
import type SyncDatabase from '../../sqlite/sync-database'

export type AutomationGuardKind = 'needs_owner' | 'daily_cost_cap'

export type PelagoAutomationGuardRecord = {
  automationId: string
  dayKey: string
  kind: AutomationGuardKind
  botId: string | null
  runId: string | null
  sessionId: string | null
  summary: string | null
  needs: string | null
  notifiedAt: number | null
  resolvedAt: number | null
  resolvedBy: string | null
  createdAt: number
  updatedAt: number
  otherTasksPausedToday?: boolean
}

export type AutomationGuardUpsertInput = {
  automationId: string
  dayKey: string
  kind: AutomationGuardKind
  botId?: string | null
  runId?: string | null
  sessionId?: string | null
  summary?: string | null
  needs?: string | null
  /** Atomically claims the once-per-day notification slot when true. */
  claimNotification?: boolean
}

export type AutomationGuardResolveInput = {
  automationId?: string
  sessionId?: string
  botId?: string
  dayKey?: string
  resolvedBy: 'owner_button' | 'owner_reply'
}

export const PELAGO_AUTOMATION_GUARDS_SCHEMA = `
CREATE TABLE IF NOT EXISTS pelago_automation_guards (
  automation_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  bot_id TEXT,
  run_id TEXT,
  session_id TEXT,
  summary TEXT,
  needs TEXT,
  notified_at INTEGER,
  resolved_at INTEGER,
  resolved_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (automation_id, day_key, kind)
);
CREATE INDEX IF NOT EXISTS idx_pelago_automation_guards_active
  ON pelago_automation_guards (kind, day_key, resolved_at);
CREATE INDEX IF NOT EXISTS idx_pelago_automation_guards_session
  ON pelago_automation_guards (session_id, resolved_at);
CREATE TABLE IF NOT EXISTS pelago_bot_daily_schedule_pauses (
  bot_id TEXT NOT NULL,
  day_key TEXT NOT NULL,
  source_automation_id TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (bot_id, day_key)
);
`

export function ensureAutomationGuardMigrations(conn: SyncDatabase): void {
  conn.exec(PELAGO_AUTOMATION_GUARDS_SCHEMA)
}

type RawGuardRow = {
  automation_id: string
  day_key: string
  kind: string
  bot_id: string | null
  run_id: string | null
  session_id: string | null
  summary: string | null
  needs: string | null
  notified_at: number | null
  resolved_at: number | null
  resolved_by: string | null
  created_at: number
  updated_at: number
  bot_paused_today?: number | null
}

function rowToRecord(row: RawGuardRow): PelagoAutomationGuardRecord {
  return {
    automationId: row.automation_id,
    dayKey: row.day_key,
    kind: row.kind === 'daily_cost_cap' ? 'daily_cost_cap' : 'needs_owner',
    botId: row.bot_id ?? null,
    runId: row.run_id ?? null,
    sessionId: row.session_id ?? null,
    summary: row.summary ?? null,
    needs: row.needs ?? null,
    notifiedAt: typeof row.notified_at === 'number' ? row.notified_at : null,
    resolvedAt: typeof row.resolved_at === 'number' ? row.resolved_at : null,
    resolvedBy: row.resolved_by ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.bot_paused_today !== undefined
      ? { otherTasksPausedToday: Boolean(row.bot_paused_today) }
      : {})
  }
}

export function getAutomationGuardRow(
  db: SyncDatabase,
  automationId: string,
  dayKey: string,
  kind: AutomationGuardKind
): PelagoAutomationGuardRecord | null {
  const row = db
    .prepare(
      `SELECT g.*, (p.bot_id IS NOT NULL) AS bot_paused_today
       FROM pelago_automation_guards g
       LEFT JOIN pelago_bot_daily_schedule_pauses p
         ON p.bot_id = g.bot_id AND p.day_key = g.day_key
       WHERE g.automation_id = ? AND g.day_key = ? AND g.kind = ?`
    )
    .get(automationId, dayKey, kind) as RawGuardRow | undefined
  return row ? rowToRecord(row) : null
}

/**
 * Inserts or updates a per-day guard and atomically reports whether this call claimed the
 * once-per-day notification slot (`notifiedAt` transitioned from NULL to `now`).
 */
export function upsertAutomationGuardRow(
  db: SyncDatabase,
  input: AutomationGuardUpsertInput,
  now = Date.now()
): { record: PelagoAutomationGuardRecord; shouldNotify: boolean } {
  const existing = getAutomationGuardRow(db, input.automationId, input.dayKey, input.kind)
  const shouldNotify = Boolean(input.claimNotification && existing?.notifiedAt == null)
  const notifiedAt = existing?.notifiedAt ?? (shouldNotify ? now : null)
  if (!existing) {
    db.prepare(
      `INSERT INTO pelago_automation_guards
       (automation_id, day_key, kind, bot_id, run_id, session_id, summary, needs,
        notified_at, resolved_at, resolved_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`
    ).run(
      input.automationId,
      input.dayKey,
      input.kind,
      input.botId ?? null,
      input.runId ?? null,
      input.sessionId ?? null,
      input.summary ?? null,
      input.needs ?? null,
      notifiedAt,
      now,
      now
    )
  } else {
    db.prepare(
      `UPDATE pelago_automation_guards
       SET bot_id = COALESCE(?, bot_id),
           run_id = COALESCE(?, run_id),
           session_id = COALESCE(?, session_id),
           summary = COALESCE(?, summary),
           needs = COALESCE(?, needs),
           notified_at = COALESCE(notified_at, ?),
           resolved_at = NULL,
           resolved_by = NULL,
           updated_at = ?
       WHERE automation_id = ? AND day_key = ? AND kind = ?`
    ).run(
      input.botId ?? null,
      input.runId ?? null,
      input.sessionId ?? null,
      input.summary ?? null,
      input.needs ?? null,
      notifiedAt,
      now,
      input.automationId,
      input.dayKey,
      input.kind
    )
  }
  const record = getAutomationGuardRow(db, input.automationId, input.dayKey, input.kind)!
  return { record, shouldNotify }
}

export function resolveAutomationGuardRows(
  db: SyncDatabase,
  input: AutomationGuardResolveInput,
  now = Date.now()
): number {
  const clauses: string[] = ["kind = 'needs_owner'", 'resolved_at IS NULL']
  const params: (string | number)[] = [now, input.resolvedBy, now]
  if (input.automationId) {
    clauses.push('automation_id = ?')
    params.push(input.automationId)
  }
  if (input.sessionId) {
    clauses.push('session_id = ?')
    params.push(input.sessionId)
  }
  if (input.botId) {
    clauses.push('bot_id = ?')
    params.push(input.botId)
  }
  if (input.dayKey) {
    clauses.push('day_key = ?')
    params.push(input.dayKey)
  }
  if (clauses.length === 2) {
    return 0
  }
  const info = db
    .prepare(
      `UPDATE pelago_automation_guards
       SET resolved_at = ?, resolved_by = ?, updated_at = ?
       WHERE ${clauses.join(' AND ')}`
    )
    .run(...params)
  return Number(info.changes ?? 0)
}

export function listActiveAutomationGuardRows(
  db: SyncDatabase,
  kind?: AutomationGuardKind,
  dayKey?: string
): PelagoAutomationGuardRecord[] {
  const clauses = ['g.resolved_at IS NULL']
  const params: string[] = []
  if (kind) {
    clauses.push('g.kind = ?')
    params.push(kind)
  }
  if (dayKey) {
    clauses.push('g.day_key = ?')
    params.push(dayKey)
  }
  const rows = db
    .prepare(
      `SELECT g.*, (p.bot_id IS NOT NULL) AS bot_paused_today
       FROM pelago_automation_guards g
       LEFT JOIN pelago_bot_daily_schedule_pauses p
         ON p.bot_id = g.bot_id AND p.day_key = g.day_key
       WHERE ${clauses.join(' AND ')}
       ORDER BY g.updated_at DESC`
    )
    .all(...params) as RawGuardRow[]
  return rows.map(rowToRecord)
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
         source_automation_id = COALESCE(excluded.source_automation_id, source_automation_id)`
    ).run(botId, dayKey, sourceAutomationId, now)
  } else {
    db.prepare('DELETE FROM pelago_bot_daily_schedule_pauses WHERE bot_id = ? AND day_key = ?').run(
      botId,
      dayKey
    )
  }
  return { botId, dayKey, paused }
}

export function isBotSchedulePausedForDayRow(
  db: SyncDatabase,
  botId: string,
  dayKey: string
): { paused: boolean; sourceAutomationId: string | null } {
  const row = db
    .prepare(
      'SELECT source_automation_id FROM pelago_bot_daily_schedule_pauses WHERE bot_id = ? AND day_key = ?'
    )
    .get(botId, dayKey) as { source_automation_id: string | null } | undefined
  return {
    paused: Boolean(row),
    sourceAutomationId: row?.source_automation_id ?? null
  }
}

export function pruneOldAutomationGuardRows(db: SyncDatabase, cutoffMs: number): void {
  db.prepare('DELETE FROM pelago_automation_guards WHERE updated_at < ?').run(cutoffMs)
  db.prepare('DELETE FROM pelago_bot_daily_schedule_pauses WHERE created_at < ?').run(cutoffMs)
}
