import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { closeBotsDbStores, handleBotsDbRequest } from '../bots/db-worker/bots-db-worker-entry'
import { PELAGO_ORG_SCHEMA_VERSION } from '../bots/pelago-org/pelago-org-store'
import { openWalDatabase } from './open-wal-database'
import { checkPelagoSqliteDatabaseHealth } from './pelago-sqlite-health-check'
import SyncDatabase from './sync-database'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-sqlite-health-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  closeBotsDbStores()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('checkPelagoSqliteDatabaseHealth', () => {
  it('reports zero problems on a healthy WAL database with valid foreign keys and known schema version', () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'pelago-org.sqlite')
    const db = openWalDatabase({
      path: dbPath,
      schemaVersion: PELAGO_ORG_SCHEMA_VERSION,
      migrate: (conn) => {
        conn.exec(`
          CREATE TABLE parents (id TEXT PRIMARY KEY);
          CREATE TABLE children (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parents(id));
          INSERT INTO parents VALUES ('p1');
          INSERT INTO children VALUES ('c1', 'p1');
        `)
      }
    })
    db.close()

    const outcome = checkPelagoSqliteDatabaseHealth({
      path: dbPath,
      name: 'pelago-org.sqlite',
      category: 'company-org'
    })

    expect(outcome.timedOut).toBe(false)
    expect(outcome.skippedReason).toBeNull()
    expect(outcome.schemaNewer).toBe(false)
    expect(outcome.storedUserVersion).toBe(PELAGO_ORG_SCHEMA_VERSION)
    expect(outcome.knownSchemaVersion).toBe(PELAGO_ORG_SCHEMA_VERSION)
    expect(outcome.integrityErrors).toEqual([])
    expect(outcome.foreignKeyViolations).toEqual([])
  })

  it('reports integrityErrors on a corrupted SQLite file', () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'bot-cards.sqlite')
    const db = openWalDatabase({
      path: dbPath,
      schemaVersion: 1,
      migrate: (conn) => {
        conn.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, body TEXT);')
        for (let i = 0; i < 60; i += 1) {
          conn.prepare('INSERT INTO t VALUES (?, ?)').run(i, 'x'.repeat(200))
        }
      }
    })
    db.close()

    // Corrupt page 2 (bytes 4096..8192) while preserving the valid 100-byte header on page 1.
    const fileBuf = Buffer.from(readFileSync(dbPath))
    for (let i = Math.min(4096, fileBuf.length - 1); i < Math.min(8192, fileBuf.length); i += 1) {
      fileBuf[i] = 0xab
    }
    writeFileSync(dbPath, fileBuf)

    const outcome = checkPelagoSqliteDatabaseHealth({
      path: dbPath,
      name: 'bot-cards.sqlite',
      category: 'cards'
    })

    expect(outcome.timedOut).toBe(false)
    expect(outcome.integrityErrors.length).toBeGreaterThan(0)
  })

  it('reports foreignKeyViolations when a child row references a missing parent', () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'bot-pipelines.sqlite')
    const db = new SyncDatabase(dbPath)
    db.pragma('foreign_keys = OFF')
    db.exec(`
      CREATE TABLE parents (id TEXT PRIMARY KEY);
      CREATE TABLE children (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parents(id));
      INSERT INTO children VALUES ('orphan-1', 'missing-parent');
      PRAGMA user_version = 1;
    `)
    db.close()

    const outcome = checkPelagoSqliteDatabaseHealth({
      path: dbPath,
      name: 'bot-pipelines.sqlite',
      category: 'pipelines'
    })

    expect(outcome.timedOut).toBe(false)
    expect(outcome.integrityErrors).toEqual([])
    expect(outcome.foreignKeyViolations.length).toBe(1)
    expect(outcome.foreignKeyViolations[0]).toContain('children#')
    expect(outcome.foreignKeyViolations[0]).toContain('parents')
  })

  it('flags schemaNewer without modifying the database when user_version exceeds known schema version', () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'pelago-org.sqlite')
    const db = new SyncDatabase(dbPath)
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY); PRAGMA user_version = 99;')
    db.close()
    const sizeBefore = statSync(dbPath).size

    const outcome = checkPelagoSqliteDatabaseHealth({
      path: dbPath,
      name: 'pelago-org.sqlite',
      category: 'company-org'
    })

    expect(outcome.schemaNewer).toBe(true)
    expect(outcome.storedUserVersion).toBe(99)
    expect(outcome.knownSchemaVersion).toBe(PELAGO_ORG_SCHEMA_VERSION)
    expect(outcome.integrityErrors).toEqual([])
    expect(outcome.foreignKeyViolations).toEqual([])
    expect(statSync(dbPath).size).toBe(sizeBefore)
  })

  it('skips cleanly on timeBudgetMs timeout without reporting integrity or foreign key errors', () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'agent-session-domain.db')
    const db = new SyncDatabase(dbPath)
    db.exec(`
      CREATE TABLE alpha (id INTEGER PRIMARY KEY);
      CREATE TABLE beta (id INTEGER PRIMARY KEY);
      INSERT INTO alpha VALUES (1);
      INSERT INTO beta VALUES (2);
      PRAGMA user_version = 2;
    `)
    db.close()

    // Deterministic clock: starts at 0, then jumps past timeBudgetMs during chunked table iteration.
    let ticks = 0
    const fakeNow = () => {
      ticks += 1
      return ticks <= 2 ? 0 : 5_000
    }

    const outcome = checkPelagoSqliteDatabaseHealth(
      {
        path: dbPath,
        name: 'agent-session-domain.db',
        category: 'session-journal'
      },
      {
        timeBudgetMs: 1_000,
        chunkThresholdBytes: 0,
        now: fakeNow
      }
    )

    expect(outcome.timedOut).toBe(true)
    expect(outcome.skippedReason).toBe('timeout')
    expect(outcome.integrityErrors).toEqual([])
    expect(outcome.foreignKeyViolations).toEqual([])
  })

  it('serves storage.healthCheck through bots-db-worker without blocking the main thread', () => {
    const dir = makeTempDir()
    const dbPath = join(dir, 'bot-cards.sqlite')
    const db = openWalDatabase({
      path: dbPath,
      schemaVersion: 1,
      migrate: (conn) => {
        conn.exec('CREATE TABLE cards (id TEXT PRIMARY KEY);')
      }
    })
    db.close()

    const res = handleBotsDbRequest({
      id: 1,
      store: 'storage',
      path: '__storage__',
      op: 'healthCheck',
      args: [{ path: dbPath, name: 'bot-cards.sqlite', category: 'cards' }, { timeBudgetMs: 1_500 }]
    })

    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.value).toMatchObject({
        name: 'bot-cards.sqlite',
        timedOut: false,
        schemaNewer: false,
        integrityErrors: [],
        foreignKeyViolations: []
      })
    }
  })
})
