// Worker-only SQLite storage diagnostics & space reclamation engine (runs inside bots-db-worker).
import { PELAGO_ORG_SCHEMA_VERSION } from '../bots/pelago-org/pelago-org-store'
import { PELAGO_MODEL_LEDGER_SCHEMA_VERSION } from '../bots/pelago-model-routing/pelago-model-ledger-store'
import { PIPELINES_SCHEMA_VERSION } from '../bots/pelago-pipelines/pelago-pipelines-database'
import { ZTC_EVENTS_SCHEMA_VERSION } from '../bots/ztc-events/ztc-events-store-ops'
import { statSync } from 'node:fs'
import type {
  PelagoStorageAutoVacuumMode,
  PelagoStorageDatabaseDiagnostics,
  PelagoStorageDiagnosticsSnapshot,
  PelagoStorageReclaimDatabaseResult,
  PelagoStorageReclaimResult
} from '../../shared/ztc-bots/pelago-storage-reclaim-contract'
import { BOT_ITEMS_MIGRATIONS } from '../bots/bot-items-schema'
import { JOURNAL_DB_SCHEMA_VERSION } from '../native-chat/agent-session-journal/database/journal-database-schema'
import { JOURNAL_DOMAIN_SCHEMA_VERSION } from '../native-chat/agent-session-journal/database/journal-domain-migrations'
import { PROFILE_STATE_DATABASE_SCHEMA_VERSION } from '../persistence/profile-state/database/profile-state-database-schema'
import { SCHEMA_VERSION as ORCHESTRATION_SCHEMA_VERSION } from '../runtime/orchestration/db/contract-constants'
import { hardenSqliteDatabaseFiles } from './harden-database-files'
import { reclaimWalDatabaseSpace } from './open-wal-database'
import type { PelagoDiscoveredDatabase } from './pelago-storage-discovery'
import { sqliteSchemaAccess } from './sqlite-schema-write-floor'
import SyncDatabase from './sync-database'

const RECLAIM_BUSY_TIMEOUT_MS = 1_500
const INSPECT_BUSY_TIMEOUT_MS = 1_000

const KNOWN_SCHEMA_VERSIONS: readonly [RegExp, number][] = [
  [/^bot-items\.(?:sqlite|db)$/i, BOT_ITEMS_MIGRATIONS.length],
  [/^agent-session-journal\.db$/i, JOURNAL_DB_SCHEMA_VERSION],
  [/^agent-session-domain\.db$/i, JOURNAL_DOMAIN_SCHEMA_VERSION],
  [/^profile-state\.db$/i, PROFILE_STATE_DATABASE_SCHEMA_VERSION],
  [/^orchestration\.(?:sqlite|db)$/i, ORCHESTRATION_SCHEMA_VERSION],
  [/^pelago-model-ledger\.sqlite$/i, PELAGO_MODEL_LEDGER_SCHEMA_VERSION],
  [/^pelago-org\.sqlite$/i, PELAGO_ORG_SCHEMA_VERSION],
  [/^bot-pipelines\.sqlite$/i, PIPELINES_SCHEMA_VERSION],
  [/^ztc-events\.sqlite$/i, ZTC_EVENTS_SCHEMA_VERSION],
  [/^bot-artifacts\.sqlite$/i, 1],
  [/^bot-cards\.sqlite$/i, 1]
]

function knownSchemaVersionForDatabase(fileName: string): number | null {
  for (const [pattern, version] of KNOWN_SCHEMA_VERSIONS) {
    if (pattern.test(fileName)) {
      return version
    }
  }
  return null
}

/**
 * Probes a database read-only first so downgraded builds never run `VACUUM` or alter `auto_vacuum`
 * on a newer build's database file.
 */
function canSafelyReclaimDatabase(dbPath: string, fileName: string): boolean {
  const knownVersion = knownSchemaVersionForDatabase(fileName)
  if (knownVersion === null) {
    return true
  }
  let probe: SyncDatabase | null = null
  try {
    probe = new SyncDatabase(dbPath, {
      readonly: true,
      fileMustExist: true,
      timeout: INSPECT_BUSY_TIMEOUT_MS
    })
    return sqliteSchemaAccess(probe, knownVersion) === 'current'
  } catch {
    return false
  } finally {
    try {
      probe?.close()
    } catch {
      // Ignore secondary close failure.
    }
  }
}

function fileBytes(path: string): number {
  try {
    const info = statSync(path)
    return info.isFile() ? Math.max(0, info.size) : 0
  } catch {
    return 0
  }
}

function measureDatabaseFootprint(dbPath: string): {
  dbBytes: number
  walBytes: number
  shmBytes: number
  totalBytes: number
} {
  const dbBytes = fileBytes(dbPath)
  const walBytes = fileBytes(`${dbPath}-wal`)
  const shmBytes = fileBytes(`${dbPath}-shm`)
  return {
    dbBytes,
    walBytes,
    shmBytes,
    totalBytes: dbBytes + walBytes + shmBytes
  }
}

function toAutoVacuumLabel(raw: unknown): PelagoStorageAutoVacuumMode {
  const num = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : 0
  if (num === 2) {
    return 'incremental'
  }
  if (num === 1) {
    return 'full'
  }
  return 'none'
}

/** Measures real SQLite + WAL + freelist footprint across discovered Pelago databases. */
export function inspectPelagoSqliteDatabases(
  entries: readonly PelagoDiscoveredDatabase[]
): PelagoStorageDiagnosticsSnapshot {
  const databases: PelagoStorageDatabaseDiagnostics[] = []
  let totalBytes = 0
  let databaseBytes = 0
  let walBytes = 0
  let reclaimableBytes = 0

  for (const entry of entries) {
    const footprint = measureDatabaseFootprint(entry.path)
    if (footprint.totalBytes === 0) {
      continue
    }
    let autoVacuum: PelagoStorageAutoVacuumMode = 'none'
    let freeBytes = 0
    let db: SyncDatabase | null = null
    try {
      db = new SyncDatabase(entry.path, {
        readonly: true,
        fileMustExist: true,
        timeout: INSPECT_BUSY_TIMEOUT_MS
      })
      const pageSize = Number(db.pragma('page_size', { simple: true }) ?? 0)
      const freelistCount = Number(db.pragma('freelist_count', { simple: true }) ?? 0)
      autoVacuum = toAutoVacuumLabel(db.pragma('auto_vacuum', { simple: true }))
      if (
        Number.isFinite(pageSize) &&
        Number.isFinite(freelistCount) &&
        pageSize > 0 &&
        freelistCount > 0
      ) {
        freeBytes = Math.floor(pageSize * freelistCount)
      }
    } catch {
      // Non-SQLite or temporarily busy file still reports accurate on-disk byte totals.
    } finally {
      try {
        db?.close()
      } catch {
        // Ignore secondary close failure.
      }
    }

    const entryReclaimable = freeBytes + footprint.walBytes
    databases.push({
      path: entry.path,
      name: entry.name,
      category: entry.category,
      bytes: footprint.totalBytes,
      walBytes: footprint.walBytes + footprint.shmBytes,
      reclaimableBytes: entryReclaimable,
      autoVacuum
    })
    totalBytes += footprint.totalBytes
    databaseBytes += footprint.dbBytes
    walBytes += footprint.walBytes + footprint.shmBytes
    reclaimableBytes += entryReclaimable
  }

  databases.sort(
    (a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name) || a.path.localeCompare(b.path)
  )
  return {
    totalBytes,
    databaseBytes,
    walBytes,
    reclaimableBytes,
    databaseCount: databases.length,
    databases,
    measuredAt: Date.now()
  }
}

/**
 * Safely reclaims disk space across all discovered Pelago SQLite databases using
 * `PRAGMA wal_checkpoint(TRUNCATE)` + `PRAGMA incremental_vacuum` (and lock-safe `VACUUM`
 * for legacy non-incremental files with meaningful freelist pages).
 */
export function reclaimPelagoSqliteDatabases(
  entries: readonly PelagoDiscoveredDatabase[]
): PelagoStorageReclaimResult {
  const databases: PelagoStorageReclaimDatabaseResult[] = []
  let beforeBytes = 0
  let afterBytes = 0
  let walBytesBefore = 0
  let walBytesAfter = 0

  for (const entry of entries) {
    const before = measureDatabaseFootprint(entry.path)
    if (before.totalBytes === 0) {
      continue
    }
    let mode: PelagoStorageReclaimDatabaseResult['mode'] = 'skipped'
    if (canSafelyReclaimDatabase(entry.path, entry.name)) {
      let db: SyncDatabase | null = null
      try {
        db = new SyncDatabase(entry.path)
        db.pragma(`busy_timeout = ${RECLAIM_BUSY_TIMEOUT_MS}`)
        const outcome = reclaimWalDatabaseSpace(db, {
          allowFullVacuum: true,
          minFreeBytesForFullVacuum: 64 * 1024
        })
        mode = outcome.mode
      } catch {
        // Busy or read-only database is skipped safely without corrupting active handles.
        mode = 'skipped'
      } finally {
        try {
          db?.close()
        } catch {
          // Ignore secondary close failure.
        }
      }
      if (mode === 'vacuum' || mode === 'incremental' || mode === 'checkpoint-only') {
        hardenSqliteDatabaseFiles(entry.path)
      }
    }

    const after = measureDatabaseFootprint(entry.path)
    const entryReclaimed = Math.max(0, before.totalBytes - after.totalBytes)
    databases.push({
      path: entry.path,
      name: entry.name,
      category: entry.category,
      beforeBytes: before.totalBytes,
      afterBytes: after.totalBytes,
      reclaimedBytes: entryReclaimed,
      mode
    })
    beforeBytes += before.totalBytes
    afterBytes += after.totalBytes
    walBytesBefore += before.walBytes + before.shmBytes
    walBytesAfter += after.walBytes + after.shmBytes
  }

  databases.sort((a, b) => b.reclaimedBytes - a.reclaimedBytes || b.beforeBytes - a.beforeBytes)
  return {
    beforeBytes,
    afterBytes,
    reclaimedBytes: Math.max(0, beforeBytes - afterBytes),
    databaseCount: databases.length,
    walBytesBefore,
    walBytesAfter,
    databases,
    completedAt: Date.now()
  }
}
