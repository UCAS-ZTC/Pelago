// Shared WAL SQLite open helper: transactional schema/user_version migration, FD leak cleanup, and file hardening.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { hardenSqliteDatabaseFiles } from './harden-database-files'
import { assertSqliteForeignKeyIntegrity } from './sqlite-schema-write-floor'
import SyncDatabase from './sync-database'

const SAFE_SQLITE_IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/
const DEFAULT_JOURNAL_SIZE_LIMIT_BYTES = 8 * 1024 * 1024
const DEFAULT_IDLE_MIN_FREELIST_PAGES = 32
const DEFAULT_IDLE_INCREMENTAL_PAGES = 128
const DEFAULT_RECLAIM_STEP_PAGES = 512
const DEFAULT_FULL_VACUUM_MIN_FREE_BYTES = 64 * 1024
const MAX_INCREMENTAL_VACUUM_STEPS = 256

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

function readNumericPragma(db: SyncDatabase, pragma: string): number {
  const raw = db.pragma(pragma, { simple: true })
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : 0
}

function readUserVersion(db: SyncDatabase): number {
  return readNumericPragma(db, 'user_version')
}

export type WalReclaimOutcome = {
  beforeFreelistPages: number
  afterFreelistPages: number
  pageSize: number
  autoVacuumMode: number
  mode: 'incremental' | 'vacuum' | 'checkpoint-only' | 'skipped'
}

/**
 * Bounded idle incremental vacuum + SQLite page-cache release for WAL databases.
 * Safely no-ops during active transactions or on legacy non-incremental databases.
 */
export function shrinkAndReclaimIdleWalDatabase(
  db: SyncDatabase,
  options: { minFreelistPages?: number; maxPages?: number } = {}
): number {
  if (db.isTransaction) {
    return 0
  }
  let reclaimedPages = 0
  try {
    const autoVacuum = readNumericPragma(db, 'auto_vacuum')
    if (autoVacuum === 2) {
      const minFree = Math.max(1, Math.floor(options.minFreelistPages ?? DEFAULT_IDLE_MIN_FREELIST_PAGES))
      const maxPages = Math.max(1, Math.floor(options.maxPages ?? DEFAULT_IDLE_INCREMENTAL_PAGES))
      const before = readNumericPragma(db, 'freelist_count')
      if (before >= minFree) {
        db.pragma(`incremental_vacuum(${maxPages})`)
        const after = readNumericPragma(db, 'freelist_count')
        reclaimedPages = Math.max(0, before - after)
      }
    }
  } catch {
    // Best-effort idle reclamation must never disturb live store traffic.
  }
  try {
    db.pragma('shrink_memory')
  } catch {
    // Best-effort page cache release.
  }
  return reclaimedPages
}

/**
 * Reclaims WAL and free-page space on a SQLite database safely:
 * 1. Always checkpoints & truncates the WAL (`PRAGMA wal_checkpoint(TRUNCATE)`).
 * 2. When `auto_vacuum = INCREMENTAL` (2), drains free pages via bounded `PRAGMA incremental_vacuum`.
 * 3. On legacy `auto_vacuum = NONE` (0) files with meaningful free space, upgrades to `INCREMENTAL`
 *    and runs `VACUUM` inside lock-safe error handling (falling back cleanly on `SQLITE_BUSY`).
 */
export function reclaimWalDatabaseSpace(
  db: SyncDatabase,
  options: {
    incrementalStepPages?: number
    allowFullVacuum?: boolean
    minFreeBytesForFullVacuum?: number
  } = {}
): WalReclaimOutcome {
  const pageSize = Math.max(512, readNumericPragma(db, 'page_size'))
  const beforeFreelistPages = Math.max(0, readNumericPragma(db, 'freelist_count'))
  let autoVacuumMode = readNumericPragma(db, 'auto_vacuum')
  if (db.isTransaction) {
    return {
      beforeFreelistPages,
      afterFreelistPages: beforeFreelistPages,
      pageSize,
      autoVacuumMode,
      mode: 'skipped'
    }
  }

  try {
    db.pragma('wal_checkpoint(TRUNCATE)')
  } catch {
    // Active readers may hold a WAL snapshot; proceed conservatively.
  }

  const stepPages = Math.max(
    1,
    Math.floor(options.incrementalStepPages ?? DEFAULT_RECLAIM_STEP_PAGES)
  )
  const allowFullVacuum = options.allowFullVacuum ?? true
  const minFreeBytes = Math.max(
    0,
    Math.floor(options.minFreeBytesForFullVacuum ?? DEFAULT_FULL_VACUUM_MIN_FREE_BYTES)
  )

  let mode: WalReclaimOutcome['mode'] = 'checkpoint-only'
  if (autoVacuumMode === 2 && beforeFreelistPages > 0) {
    let free = beforeFreelistPages
    for (let step = 0; step < MAX_INCREMENTAL_VACUUM_STEPS && free > 0; step += 1) {
      try {
        db.pragma(`incremental_vacuum(${stepPages})`)
      } catch {
        break
      }
      mode = 'incremental'
      const remaining = Math.max(0, readNumericPragma(db, 'freelist_count'))
      if (remaining >= free) {
        break
      }
      free = remaining
    }
    try {
      db.pragma('wal_checkpoint(TRUNCATE)')
    } catch {
      // Best-effort final WAL truncation.
    }
  } else if (
    allowFullVacuum &&
    autoVacuumMode === 0 &&
    beforeFreelistPages * pageSize >= minFreeBytes
  ) {
    try {
      db.pragma('auto_vacuum = INCREMENTAL')
      db.exec('VACUUM')
      autoVacuumMode = readNumericPragma(db, 'auto_vacuum')
      mode = 'vacuum'
      try {
        db.pragma('wal_checkpoint(TRUNCATE)')
      } catch {
        // Best-effort final WAL truncation after VACUUM.
      }
    } catch {
      // If another connection holds a lock (SQLITE_BUSY), degrade safely without corrupting handles.
      mode = 'checkpoint-only'
    }
  }

  try {
    db.pragma('shrink_memory')
  } catch {
    // Best-effort cache release.
  }

  const afterFreelistPages = Math.max(0, readNumericPragma(db, 'freelist_count'))
  return {
    beforeFreelistPages,
    afterFreelistPages,
    pageSize,
    autoVacuumMode,
    mode
  }
}

/**
 * Opens a WAL-mode SQLite database with `PRAGMA auto_vacuum = INCREMENTAL` on newly created files,
 * guaranteed `db.close()` on initialization failure (preventing Windows file-handle locks),
 * transactional schema + `PRAGMA user_version` migration, and post-migration `PRAGMA foreign_key_check`.
 */
export function openWalDatabase(options: OpenWalDatabaseOptions): SyncDatabase {
  const { path, busyTimeoutMs = 5_000, schemaVersion, migrate } = options
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true })
  }
  const db = new SyncDatabase(path)
  try {
    db.pragma(`busy_timeout = ${Math.max(0, Math.floor(busyTimeoutMs))}`)
    // Enable incremental auto_vacuum before journal_mode=WAL and table creation on brand-new DBs
    // so deleted rows can return pages to the OS in bounded non-blocking steps.
    if (readNumericPragma(db, 'page_count') === 0) {
      db.pragma('auto_vacuum = INCREMENTAL')
    }
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
    db.pragma(`journal_size_limit = ${DEFAULT_JOURNAL_SIZE_LIMIT_BYTES}`)
    const hasTargetVersion = typeof schemaVersion === 'number' && Number.isInteger(schemaVersion)
    if (!hasTargetVersion || readUserVersion(db) < schemaVersion) {
      runInWalTransaction(db, () => {
        const currentVersion = readUserVersion(db)
        if (!hasTargetVersion || currentVersion < schemaVersion) {
          migrate(db, currentVersion)
          assertSqliteForeignKeyIntegrity(db, path === ':memory:' ? ':memory:' : path)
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
