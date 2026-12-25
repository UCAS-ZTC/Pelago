// Shared WAL SQLite open helper: transactional schema/user_version migration, FD leak cleanup, and file hardening.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { hardenSqliteDatabaseFiles } from './harden-database-files'
import SyncDatabase from './sync-database'

const SAFE_SQLITE_IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/

export type OpenWalDatabaseOptions = {
  path: string
  busyTimeoutMs?: number
  schemaVersion?: number
  migrate: (db: SyncDatabase, currentVersion: number) => void
}

/** Runs `fn` inside an immediate write transaction (re-entrant when already inside a transaction). */
export function runInWalTransaction<T>(db: SyncDatabase, fn: () => T): T {
  if (db.isTransaction) {
    return fn()
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = fn()
    db.exec('COMMIT')
    return value
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // Ignore secondary rollback error if SQLite already rolled back.
    }
    throw error
  }
}

/** Returns true when `table` already defines `column` (safe identifier check). */
export function hasTableColumn(db: SyncDatabase, table: string, column: string): boolean {
  if (!SAFE_SQLITE_IDENT_RE.test(table)) {
    throw new Error(`Unsafe SQLite table identifier: ${table}`)
  }
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name?: string }[]
  return rows.some((row) => row.name === column)
}

function readUserVersion(db: SyncDatabase): number {
  const raw = db.pragma('user_version', { simple: true })
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : 0
}

/**
 * Opens a WAL-mode SQLite database with guaranteed `db.close()` on initialization failure
 * (preventing Windows file-handle locks) and transactional schema + `PRAGMA user_version` migration.
 */
export function openWalDatabase(options: OpenWalDatabaseOptions): SyncDatabase {
  const { path, busyTimeoutMs = 5_000, schemaVersion, migrate } = options
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true })
  }
  const db = new SyncDatabase(path)
  try {
    db.pragma(`busy_timeout = ${Math.max(0, Math.floor(busyTimeoutMs))}`)
    db.pragma('journal_mode = WAL')
    const hasTargetVersion = typeof schemaVersion === 'number' && Number.isInteger(schemaVersion)
    if (!hasTargetVersion || readUserVersion(db) < schemaVersion) {
      runInWalTransaction(db, () => {
        const currentVersion = readUserVersion(db)
        if (!hasTargetVersion || currentVersion < schemaVersion) {
          migrate(db, currentVersion)
          if (hasTargetVersion && schemaVersion > currentVersion) {
            db.pragma(`user_version = ${schemaVersion}`)
          }
        }
      })
    }
    if (path !== ':memory:') {
      hardenSqliteDatabaseFiles(path)
    }
    return db
  } catch (error) {
    try {
      db.close()
    } catch {
      // Ignore secondary close failure during failed initialization.
    }
    throw error
  }
}
