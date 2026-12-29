// SQLite schema and queries for persistent owner standing permissions ("do not ask again").
import { randomUUID } from 'node:crypto'
import { runInWalTransaction } from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'

export const PELAGO_STANDING_PERMISSIONS_SCHEMA = `
CREATE TABLE IF NOT EXISTS pelago_standing_permissions (
  id TEXT PRIMARY KEY,
  bot_id TEXT,
  kind TEXT NOT NULL,
  server_id TEXT,
  server_name TEXT,
  server_digest TEXT,
  tool_name TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  uses INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_pelago_standing_lookup
  ON pelago_standing_permissions (kind, bot_id, server_id, tool_name);
CREATE INDEX IF NOT EXISTS idx_pelago_standing_server
  ON pelago_standing_permissions (server_id);
`

export type StoredStandingPermission = {
  id: string
  botId: string | null
  kind: 'work' | 'tool'
  serverId: string | null
  serverName: string | null
  serverDigest: string | null
  toolName: string | null
  createdAt: number
  lastUsedAt: number | null
  uses: number
}

export type StandingPermissionUpsertInput =
  | { botId: string | null; kind: 'work' }
  | {
      botId: string | null
      kind: 'tool'
      serverId: string
      serverName: string
      serverDigest: string
      toolName: string | null
    }

export type StandingPermissionUseDelta = {
  id: string
  delta: number
  lastUsedAt: number
}

function optStr(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function optNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function rowToRecord(row: Record<string, unknown>): StoredStandingPermission {
  return {
    id: String(row.id),
    botId: optStr(row.bot_id),
    kind: row.kind === 'tool' ? 'tool' : 'work',
    serverId: optStr(row.server_id),
    serverName: optStr(row.server_name),
    serverDigest: optStr(row.server_digest),
    toolName: optStr(row.tool_name),
    createdAt: Number(row.created_at),
    lastUsedAt: optNum(row.last_used_at),
    uses: Number(row.uses ?? 0)
  }
}

export function ensureStandingPermissionMigrations(db: SyncDatabase): void {
  db.exec(PELAGO_STANDING_PERMISSIONS_SCHEMA)
}

export function listStandingPermissionRows(db: SyncDatabase): StoredStandingPermission[] {
  return db
    .prepare('SELECT * FROM pelago_standing_permissions ORDER BY created_at DESC, id ASC')
    .all()
    .map(rowToRecord)
}

export function getStandingPermissionRow(
  db: SyncDatabase,
  id: string
): StoredStandingPermission | null {
  const row = db.prepare('SELECT * FROM pelago_standing_permissions WHERE id = ?').get(id)
  return row ? rowToRecord(row) : null
}

export function upsertStandingPermissionRow(
  db: SyncDatabase,
  input: StandingPermissionUpsertInput,
  now = Date.now()
): StoredStandingPermission {
  return runInWalTransaction(db, () => {
    const existing =
      input.kind === 'work'
        ? db
            .prepare(
              "SELECT * FROM pelago_standing_permissions WHERE kind = 'work' AND bot_id IS ? LIMIT 1"
            )
            .get(input.botId)
        : db
            .prepare(
              "SELECT * FROM pelago_standing_permissions WHERE kind = 'tool' AND bot_id IS ? AND server_id = ? AND tool_name IS ? LIMIT 1"
            )
            .get(input.botId, input.serverId, input.toolName)

    if (existing) {
      const current = rowToRecord(existing)
      if (input.kind === 'tool') {
        const digestChanged = current.serverDigest !== input.serverDigest
        if (digestChanged) {
          db.prepare(
            'UPDATE pelago_standing_permissions SET server_name = ?, server_digest = ?, created_at = ?, last_used_at = NULL, uses = 0 WHERE id = ?'
          ).run(input.serverName, input.serverDigest, now, current.id)
        } else if (current.serverName !== input.serverName) {
          db.prepare('UPDATE pelago_standing_permissions SET server_name = ? WHERE id = ?').run(
            input.serverName,
            current.id
          )
        }
        return getStandingPermissionRow(db, current.id)!
      }
      return current
    }

    const id = `SP-${randomUUID().replaceAll('-', '').slice(0, 12)}`
    db.prepare(
      'INSERT INTO pelago_standing_permissions (id, bot_id, kind, server_id, server_name, server_digest, tool_name, created_at, last_used_at, uses) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)'
    ).run(
      id,
      input.botId,
      input.kind,
      input.kind === 'tool' ? input.serverId : null,
      input.kind === 'tool' ? input.serverName : null,
      input.kind === 'tool' ? input.serverDigest : null,
      input.kind === 'tool' ? input.toolName : null,
      now
    )
    return getStandingPermissionRow(db, id)!
  })
}

export function deleteStandingPermissionRow(db: SyncDatabase, id: string): boolean {
  return Number(db.prepare('DELETE FROM pelago_standing_permissions WHERE id = ?').run(id).changes) > 0
}

export function deleteStandingPermissionsForBotRows(db: SyncDatabase, botId: string): number {
  return Number(
    db.prepare('DELETE FROM pelago_standing_permissions WHERE bot_id = ?').run(botId).changes
  )
}

export function deleteStandingPermissionsForServerRows(db: SyncDatabase, serverId: string): number {
  return Number(
    db.prepare('DELETE FROM pelago_standing_permissions WHERE server_id = ?').run(serverId).changes
  )
}

export function recordStandingPermissionUsesBatch(
  db: SyncDatabase,
  updates: readonly StandingPermissionUseDelta[]
): number {
  if (updates.length === 0) {
    return 0
  }
  return runInWalTransaction(db, () => {
    const stmt = db.prepare(
      'UPDATE pelago_standing_permissions SET uses = uses + ?, last_used_at = CASE WHEN last_used_at IS NULL OR last_used_at < ? THEN ? ELSE last_used_at END WHERE id = ?'
    )
    let updated = 0
    for (const entry of updates) {
      if (entry.delta <= 0) {
        continue
      }
      updated += Number(stmt.run(entry.delta, entry.lastUsedAt, entry.lastUsedAt, entry.id).changes)
    }
    return updated
  })
}
