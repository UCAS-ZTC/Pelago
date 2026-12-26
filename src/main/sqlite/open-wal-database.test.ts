// Unit tests for shared WAL SQLite opener: transactional schema migrations and guaranteed FD close on error.
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PelagoArtifactsStore } from '../bots/pelago-artifacts/pelago-artifacts-store'
import { PelagoModelLedgerStore } from '../bots/pelago-model-routing/pelago-model-ledger-store'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { PelagoPipelinesStore } from '../bots/pelago-pipelines/pelago-pipelines-store'
import { ZtcCardsStore } from '../bots/ztc-cards/ztc-cards-store'
import {
  hasTableColumn,
  openWalDatabase,
  reclaimWalDatabaseSpace,
  shrinkAndReclaimIdleWalDatabase
} from './open-wal-database'
import SyncDatabase from './sync-database'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('openWalDatabase (R1-04 transactional migrations & FD leak guard)', () => {
  it('applies schema migration transactionally, sets user_version, and skips redundant runs on reopen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-wal-open-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'store.sqlite')
    let migrateRuns = 0

    const db1 = openWalDatabase({
      path: dbPath,
      schemaVersion: 2,
      migrate: (conn) => {
        migrateRuns += 1
        conn.exec('CREATE TABLE items (id TEXT PRIMARY KEY, label TEXT NOT NULL)')
        if (!hasTableColumn(conn, 'items', 'extra')) {
          conn.exec('ALTER TABLE items ADD COLUMN extra TEXT')
        }
      }
    })
    try {
      expect(migrateRuns).toBe(1)
      expect(hasTableColumn(db1, 'items', 'extra')).toBe(true)
      expect(db1.pragma('user_version', { simple: true })).toBe(2)
      expect(String(db1.pragma('journal_mode', { simple: true })).toLowerCase()).toBe('wal')
      db1.prepare('INSERT INTO items (id, label, extra) VALUES (?, ?, ?)').run('a', 'Alpha', 'ok')
    } finally {
      db1.close()
    }

    // Reopening at the same schemaVersion must not re-run migrate().
    const db2 = openWalDatabase({
      path: dbPath,
      schemaVersion: 2,
      migrate: () => {
        migrateRuns += 1
      }
    })
    try {
      expect(migrateRuns).toBe(1)
      const row = db2.prepare('SELECT label, extra FROM items WHERE id = ?').get('a') as {
        label: string
        extra: string
      }
      expect(row).toEqual({ label: 'Alpha', extra: 'ok' })
    } finally {
      db2.close()
    }
  })

  it('rolls back partial schema DDL and closes the SQLite handle on migration error (zero Windows EBUSY leak)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-wal-fail-'))
    const dbPath = join(dir, 'broken.sqlite')

    expect(() =>
      openWalDatabase({
        path: dbPath,
        schemaVersion: 3,
        migrate: (conn) => {
          conn.exec('CREATE TABLE partial_table (id TEXT PRIMARY KEY)')
          throw new Error('Injected mid-migration failure')
        }
      })
    ).toThrow(/Injected mid-migration failure/)

    // Verify rollback atomicity: neither partial_table nor user_version=3 was persisted.
    const probe = new SyncDatabase(dbPath)
    try {
      expect(probe.pragma('user_version', { simple: true })).toBe(0)
      const tableRow = probe
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'partial_table'")
        .get()
      expect(tableRow).toBeUndefined()
    } finally {
      probe.close()
    }

    // Because openWalDatabase closed the handle on failure, deleting the temp directory immediately succeeds on Windows.
    rmSync(dir, { recursive: true, force: true })
  })

  it('enables PRAGMA auto_vacuum = INCREMENTAL on all 5 newer Pelago DBs and reclaims free pages safely', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-wal-autovacuum-'))
    tempDirs.push(dir)

    const paths = {
      org: join(dir, 'pelago-org.sqlite'),
      pipelines: join(dir, 'bot-pipelines.sqlite'),
      artifacts: join(dir, 'bot-artifacts.sqlite'),
      ledger: join(dir, 'pelago-model-ledger.sqlite'),
      cards: join(dir, 'bot-cards.sqlite')
    }

    const org = PelagoOrgStore.open(paths.org)
    const pipelines = PelagoPipelinesStore.open(paths.pipelines)
    const artifacts = PelagoArtifactsStore.open(paths.artifacts)
    const ledger = PelagoModelLedgerStore.open(paths.ledger)
    const cards = ZtcCardsStore.open(paths.cards)
    try {
      org.dispose()
      pipelines.dispose()
      artifacts.dispose()
      ledger.dispose()
      cards.dispose()
    } catch {
      // Already disposed.
    }

    for (const [label, dbPath] of Object.entries(paths)) {
      const probe = new SyncDatabase(dbPath, { readonly: true, fileMustExist: true })
      try {
        expect(
          probe.pragma('auto_vacuum', { simple: true }),
          `${label} should enable auto_vacuum = INCREMENTAL (2)`
        ).toBe(2)
      } finally {
        probe.close()
      }
    }

    // Verify bounded idle reclamation + full incremental reclaim actually shrink disk footprint.
    const benchPath = join(dir, 'reclaim-incremental.sqlite')
    const db = openWalDatabase({
      path: benchPath,
      schemaVersion: 1,
      migrate: (conn) => {
        conn.exec('CREATE TABLE blobs (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)')
      }
    })
    try {
      const payload = 'X'.repeat(8_000)
      const insert = db.prepare('INSERT INTO blobs (payload) VALUES (?)')
      db.exec('BEGIN IMMEDIATE')
      for (let i = 0; i < 120; i += 1) {
        insert.run(payload)
      }
      db.exec('COMMIT')
      db.pragma('wal_checkpoint(TRUNCATE)')
      const sizeBeforeDelete = statSync(benchPath).size

      db.exec('DELETE FROM blobs WHERE id > 10')
      db.pragma('wal_checkpoint(TRUNCATE)')
      const idleReclaimed = shrinkAndReclaimIdleWalDatabase(db, {
        minFreelistPages: 4,
        maxPages: 16
      })
      expect(idleReclaimed).toBeGreaterThan(0)

      const outcome = reclaimWalDatabaseSpace(db)
      expect(outcome.mode).toBe('incremental')
      expect(outcome.afterFreelistPages).toBe(0)
      const sizeAfterReclaim = statSync(benchPath).size
      expect(sizeAfterReclaim).toBeLessThan(sizeBeforeDelete)
      const remaining = db.prepare('SELECT COUNT(*) AS n FROM blobs').get() as { n: number }
      expect(remaining.n).toBe(10)
    } finally {
      db.close()
    }
  })

  it('aborts and rolls back openWalDatabase migrations that leave foreign_key_check violations', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-wal-fk-check-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'fk-broken.sqlite')

    // Seed a v1 DB with an orphan FK row created while foreign_keys=OFF (SQLite ignores PRAGMA foreign_keys
    // inside transactions), then verify openWalDatabase's post-migration PRAGMA foreign_key_check catches
    // the violation and rolls back v2 cleanly.
    const seed = new SyncDatabase(dbPath)
    try {
      seed.pragma('foreign_keys = OFF')
      seed.exec(`
        CREATE TABLE parents (id TEXT PRIMARY KEY);
        CREATE TABLE children (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parents(id));
        INSERT INTO children (id, parent_id) VALUES ('c1', 'missing-parent');
        PRAGMA user_version = 1;
      `)
    } finally {
      seed.close()
    }

    expect(() =>
      openWalDatabase({
        path: dbPath,
        schemaVersion: 2,
        migrate: (conn) => {
          conn.exec('CREATE TABLE v2_marker (id INTEGER PRIMARY KEY)')
        }
      })
    ).toThrow(/foreign_key_check failed/i)

    const probe = new SyncDatabase(dbPath)
    try {
      expect(probe.pragma('user_version', { simple: true })).toBe(1)
      const table = probe
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'v2_marker'")
        .get()
      expect(table).toBeUndefined()
    } finally {
      probe.close()
    }
  })
})
