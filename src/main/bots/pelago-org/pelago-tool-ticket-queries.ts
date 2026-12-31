// SQLite rows of the tool entrance: requests whose call was answered before their end, and the chats' own keys.
import type SyncDatabase from '../../sqlite/sync-database'
import type { ToolTicketPhase, ToolTicketRow } from '../../pelago-tools/entrance/tool-tickets'

const DELIVERED_KEPT_MS = 14 * 24 * 60 * 60 * 1_000
const MAX_KEYS = 5_000

const SCHEMA = `
CREATE TABLE IF NOT EXISTS pelago_tool_tickets (
  ticket_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  label TEXT NOT NULL,
  phase TEXT NOT NULL,
  result_text TEXT,
  is_error INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  delivered_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pelago_tool_tickets_undelivered
  ON pelago_tool_tickets (created_at) WHERE delivered_at IS NULL;
CREATE TABLE IF NOT EXISTS pelago_tool_entrance_keys (
  session_id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  bot_id TEXT NOT NULL,
  told TEXT,
  created_at INTEGER NOT NULL
);
`

export type ToolEntranceKeyRow = { sessionId: string; botId: string }

export function ensureToolTicketMigrations(conn: SyncDatabase): void {
  conn.exec(SCHEMA)
}

const PHASES: readonly ToolTicketPhase[] = ['sheet', 'working', 'settled']

function ticketOf(row: Record<string, unknown>): ToolTicketRow {
  return {
    ticketId: String(row.ticket_id),
    botId: String(row.bot_id),
    sessionId: String(row.session_id),
    tool: String(row.tool),
    label: String(row.label),
    // An unreadable phase counts as "may have begun", never as "nothing was done".
    phase: PHASES.find((phase) => phase === row.phase) ?? 'working',
    resultText: typeof row.result_text === 'string' ? row.result_text : null,
    isError: Number(row.is_error) === 1,
    createdAt: Number(row.created_at)
  }
}

/** Does not bring back a request that was already delivered or stopped. */
export function saveToolTicketRow(db: SyncDatabase, row: ToolTicketRow): void {
  db.prepare(
    `INSERT INTO pelago_tool_tickets
       (ticket_id, bot_id, session_id, tool, label, phase, result_text, is_error, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (ticket_id) DO UPDATE SET
       phase = excluded.phase, result_text = excluded.result_text, is_error = excluded.is_error`
  ).run(
    row.ticketId,
    row.botId,
    row.sessionId,
    row.tool,
    row.label,
    row.phase,
    row.resultText,
    row.isError ? 1 : 0,
    row.createdAt
  )
}

/** The result itself is in the chat from now on, so it is not kept a second time. */
export function markToolTicketDeliveredRow(db: SyncDatabase, ticketId: string, now: number): void {
  db.prepare(
    'UPDATE pelago_tool_tickets SET delivered_at = ?, result_text = NULL WHERE ticket_id = ? AND delivered_at IS NULL'
  ).run(now, ticketId)
  db.prepare('DELETE FROM pelago_tool_tickets WHERE delivered_at < ?').run(now - DELIVERED_KEPT_MS)
}

export function listUndeliveredToolTicketRows(db: SyncDatabase): ToolTicketRow[] {
  return db
    .prepare('SELECT * FROM pelago_tool_tickets WHERE delivered_at IS NULL ORDER BY created_at LIMIT 200')
    .all()
    .map((row) => ticketOf(row as Record<string, unknown>))
}

export function saveToolEntranceKeyRow(
  db: SyncDatabase,
  input: ToolEntranceKeyRow & { keyHash: string },
  now: number
): void {
  db.prepare(
    `INSERT INTO pelago_tool_entrance_keys (session_id, key_hash, bot_id, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (session_id) DO UPDATE SET
       key_hash = excluded.key_hash, bot_id = excluded.bot_id, created_at = excluded.created_at`
  ).run(input.sessionId, input.keyHash, input.botId, now)
  db.prepare(
    `DELETE FROM pelago_tool_entrance_keys WHERE session_id IN
       (SELECT session_id FROM pelago_tool_entrance_keys ORDER BY created_at DESC LIMIT -1 OFFSET ?)`
  ).run(MAX_KEYS)
}

export function findToolEntranceKeyRow(db: SyncDatabase, keyHash: string): ToolEntranceKeyRow | null {
  const row = db
    .prepare('SELECT session_id, bot_id FROM pelago_tool_entrance_keys WHERE key_hash = ?')
    .get(keyHash) as Record<string, unknown> | undefined
  return row ? { sessionId: String(row.session_id), botId: String(row.bot_id) } : null
}

/** What the chat was last told about these tools; null for nothing yet. */
export function readToolEntranceToldRow(db: SyncDatabase, sessionId: string): string | null {
  const row = db
    .prepare('SELECT told FROM pelago_tool_entrance_keys WHERE session_id = ?')
    .get(sessionId) as { told?: unknown } | undefined
  return typeof row?.told === 'string' ? row.told : null
}

export function saveToolEntranceToldRow(db: SyncDatabase, sessionId: string, told: string): void {
  db.prepare('UPDATE pelago_tool_entrance_keys SET told = ? WHERE session_id = ?').run(told, sessionId)
}
