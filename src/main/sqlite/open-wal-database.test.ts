// Unit tests for shared WAL SQLite opener: transactional schema migrations and guaranteed FD close on error.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hasTableColumn, openWalDatabase } from './open-wal-database'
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
})
