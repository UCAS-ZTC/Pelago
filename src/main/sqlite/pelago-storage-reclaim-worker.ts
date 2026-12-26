// Worker-only SQLite storage diagnostics & space reclamation engine (runs inside bots-db-worker).
import { statSync } from 'node:fs'
import type {
  PelagoStorageAutoVacuumMode,
  PelagoStorageDatabaseDiagnostics,
  PelagoStorageDiagnosticsSnapshot,
  PelagoStorageReclaimDatabaseResult,
  PelagoStorageReclaimResult
} from '../../shared/ztc-bots/pelago-storage-reclaim-contract'
import { reclaimWalDatabaseSpace } from './open-wal-database'
import type { PelagoDiscoveredDatabase } from './pelago-storage-discovery'
import SyncDatabase from './sync-database'

const RECLAIM_BUSY_TIMEOUT_MS = 1_500
const INSPECT_BUSY_TIMEOUT_MS = 1_000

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

  databases.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name))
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

    const after = measureDatabaseFootprint(entry.path)
    const entryReclaimed = Math.max(0, before.totalBytes - after.totalBytes)
    databases.push({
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
