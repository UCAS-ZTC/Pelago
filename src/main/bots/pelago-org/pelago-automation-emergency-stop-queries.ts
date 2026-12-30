// SQLite schema & queries for the global automation emergency stop state and held-item helpers.
import type {
  AutomationEmergencyStopState,
  EmergencyStopActorKind
} from '../../../shared/automations/automation-emergency-stop'
import type SyncDatabase from '../../sqlite/sync-database'
import type { PelagoDeferredAutomationEventRecord } from './pelago-automation-deferred-events-queries'

export const PELAGO_AUTOMATION_EMERGENCY_STOP_SCHEMA = `
CREATE TABLE IF NOT EXISTS pelago_automation_emergency_stop (
  singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
  stopped INTEGER NOT NULL DEFAULT 0,
  stopped_at INTEGER,
  stopped_by_kind TEXT,
  stopped_by_bot_id TEXT,
  stopped_by_name TEXT,
  reason TEXT,
  resumed_at INTEGER,
  replaying_held INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pelago_del_created_id
  ON pelago_delegations (created_at DESC, delegation_id DESC);
`

export function ensureAutomationEmergencyStopMigration(conn: SyncDatabase): void {
  conn.exec(PELAGO_AUTOMATION_EMERGENCY_STOP_SCHEMA)
  const cols = conn
    .prepare('PRAGMA table_info(pelago_automation_emergency_stop)')
    .all() as { name?: string }[]
  if (!cols.some((col) => col.name === 'replaying_held')) {
    conn.exec(
      'ALTER TABLE pelago_automation_emergency_stop ADD COLUMN replaying_held INTEGER NOT NULL DEFAULT 0'
    )
  }
}

export type WriteEmergencyStopRowInput = {
  stopped: boolean
  actorKind: EmergencyStopActorKind
  actorBotId?: string | null
  actorName?: string | null
  reason?: string | null
  replayingHeld?: boolean
}

function defaultNotStoppedState(now = 0): AutomationEmergencyStopState {
  return {
    stopped: false,
    unreadable: false,
    unreadableReason: null,
    stoppedAt: null,
    stoppedByKind: null,
    stoppedByBotId: null,
    stoppedByName: null,
    reason: null,
    resumedAt: null,
    replayingHeld: false,
    updatedAt: now
  }
}

export function readAutomationEmergencyStopRow(db: SyncDatabase): AutomationEmergencyStopState {
  const row = db
    .prepare('SELECT * FROM pelago_automation_emergency_stop WHERE singleton_id = 1')
    .get() as Record<string, unknown> | undefined
  if (!row) {
    return defaultNotStoppedState(0)
  }
  const stopped = Number(row.stopped) === 1
  return {
    stopped,
    unreadable: false,
    unreadableReason: null,
    stoppedAt: typeof row.stopped_at === 'number' ? row.stopped_at : null,
    stoppedByKind:
      row.stopped_by_kind === 'owner' || row.stopped_by_kind === 'bot'
        ? row.stopped_by_kind
        : null,
    stoppedByBotId:
      typeof row.stopped_by_bot_id === 'string' && row.stopped_by_bot_id.length > 0
        ? row.stopped_by_bot_id
        : null,
    stoppedByName:
      typeof row.stopped_by_name === 'string' && row.stopped_by_name.length > 0
        ? row.stopped_by_name
        : null,
    reason: typeof row.reason === 'string' && row.reason.length > 0 ? row.reason : null,
    resumedAt: typeof row.resumed_at === 'number' ? row.resumed_at : null,
    replayingHeld: !stopped && Number(row.replaying_held) === 1,
    updatedAt: typeof row.updated_at === 'number' ? row.updated_at : 0
  }
}

export function writeAutomationEmergencyStopRow(
  db: SyncDatabase,
  input: WriteEmergencyStopRowInput,
  now = Date.now()
): AutomationEmergencyStopState {
  const current = readAutomationEmergencyStopRow(db)
  const stoppedAt = input.stopped ? (current.stopped && current.stoppedAt ? current.stoppedAt : now) : current.stoppedAt
  const resumedAt = input.stopped ? current.resumedAt : now
  const stoppedByKind = input.stopped ? input.actorKind : current.stoppedByKind
  const stoppedByBotId = input.stopped ? (input.actorBotId ?? null) : current.stoppedByBotId
  const stoppedByName = input.stopped ? (input.actorName ?? null) : current.stoppedByName
  const reason = input.stopped ? (input.reason?.trim() || null) : current.reason
  const replayingHeld = input.stopped
    ? 0
    : input.replayingHeld !== undefined
      ? input.replayingHeld
        ? 1
        : 0
      : current.replayingHeld
        ? 1
        : 0

  db.prepare(
    `INSERT INTO pelago_automation_emergency_stop (
       singleton_id, stopped, stopped_at, stopped_by_kind, stopped_by_bot_id,
       stopped_by_name, reason, resumed_at, replaying_held, updated_at
     ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(singleton_id) DO UPDATE SET
       stopped = excluded.stopped,
       stopped_at = excluded.stopped_at,
       stopped_by_kind = excluded.stopped_by_kind,
       stopped_by_bot_id = excluded.stopped_by_bot_id,
       stopped_by_name = excluded.stopped_by_name,
       reason = excluded.reason,
       resumed_at = excluded.resumed_at,
       replaying_held = excluded.replaying_held,
       updated_at = excluded.updated_at`
  ).run(
    input.stopped ? 1 : 0,
    stoppedAt,
    stoppedByKind,
    stoppedByBotId,
    stoppedByName,
    reason,
    resumedAt,
    replayingHeld,
    now
  )
  return readAutomationEmergencyStopRow(db)
}

export function setAutomationEmergencyStopReplayingRow(
  db: SyncDatabase,
  replaying: boolean,
  now = Date.now()
): AutomationEmergencyStopState {
  const current = readAutomationEmergencyStopRow(db)
  if (current.stopped && replaying) {
    return current
  }
  db.prepare(
    `INSERT INTO pelago_automation_emergency_stop (
       singleton_id, stopped, stopped_at, stopped_by_kind, stopped_by_bot_id,
       stopped_by_name, reason, resumed_at, replaying_held, updated_at
     ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(singleton_id) DO UPDATE SET
       replaying_held = excluded.replaying_held,
       updated_at = excluded.updated_at`
  ).run(
    current.stopped ? 1 : 0,
    current.stoppedAt,
    current.stoppedByKind,
    current.stoppedByBotId,
    current.stoppedByName,
    current.reason,
    current.resumedAt,
    replaying ? 1 : 0,
    now
  )
  return readAutomationEmergencyStopRow(db)
}

export function listPendingDeferredEventsByReasonPrefixRow(
  db: SyncDatabase,
  reasonPrefix: string
): PelagoDeferredAutomationEventRecord[] {
  const escaped = reasonPrefix.replace(/[\\%_]/g, '\\$&')
  const rows = db
    .prepare(
      `SELECT * FROM pelago_automation_deferred_events
       WHERE replayed_at IS NULL AND (reason = ? OR reason LIKE ? ESCAPE '\\')
       ORDER BY enqueued_at ASC, id ASC`
    )
    .all(reasonPrefix, `${escaped}:%`) as Record<string, unknown>[]
  return rows.map((row) => ({
    id: Number(row.id),
    automationId: String(row.automation_id),
    eventKey: String(row.event_key),
    eventJson: String(row.event_json),
    reason: String(row.reason),
    enqueuedAt: Number(row.enqueued_at),
    replayedAt: typeof row.replayed_at === 'number' ? row.replayed_at : null
  }))
}

export function markDeferredEventsReplayedByIdsRow(
  db: SyncDatabase,
  ids: readonly number[],
  now = Date.now()
): number {
  if (ids.length === 0) {
    return 0
  }
  const placeholders = ids.map(() => '?').join(', ')
  const info = db
    .prepare(
      `UPDATE pelago_automation_deferred_events
       SET replayed_at = ?
       WHERE replayed_at IS NULL AND id IN (${placeholders})`
    )
    .run(now, ...ids)
  return Number(info.changes ?? 0)
}
