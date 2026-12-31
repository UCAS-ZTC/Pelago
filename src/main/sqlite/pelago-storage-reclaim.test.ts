import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { openPipelineDatabase } from '../bots/pelago-pipelines/pelago-pipelines-database'
import { PELAGO_STORAGE_METHODS } from '../runtime/rpc/methods/pelago-storage-methods'
import * as hardenModule from './harden-database-files'
import { openWalDatabase } from './open-wal-database'
import {
  classifyPelagoDatabaseCategory,
  discoverPelagoSqliteDatabases
} from './pelago-storage-discovery'
import {
  inspectPelagoSqliteDatabases,
  reclaimPelagoSqliteDatabases
} from './pelago-storage-reclaim-worker'
import SyncDatabase from './sync-database'

describe('Pelago storage diagnostics & one-click Reclaim Space (W0-09)', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true })
    }
  })

  it('discovers Pelago SQLite databases across userData, ai-vault, profiles, and shared bots and reclaims disk space safely', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-storage-reclaim-'))
    tempDirs.push(root)
    const userDataPath = join(root, 'userData')
    const botsRoot = join(root, 'bots')
    mkdirSync(join(userDataPath, 'ai-vault'), { recursive: true })
    mkdirSync(join(userDataPath, 'profiles', 'default'), { recursive: true })
    mkdirSync(join(botsRoot, '_shared'), { recursive: true })

    // 1. Incremental WAL DB (new Pelago DB via openWalDatabase) with deleted rows + uncheckpointed WAL.
    const orgDbPath = join(userDataPath, 'pelago-org.sqlite')
    const orgDb = openWalDatabase({
      path: orgDbPath,
      schemaVersion: 1,
      migrate: (conn) => {
        conn.exec('CREATE TABLE audit (id INTEGER PRIMARY KEY, body TEXT NOT NULL)')
      }
    })
    const bigRow = 'A'.repeat(10_000)
    orgDb.exec('BEGIN IMMEDIATE')
    const insertOrg = orgDb.prepare('INSERT INTO audit (body) VALUES (?)')
    for (let i = 0; i < 80; i += 1) {
      insertOrg.run(bigRow)
    }
    orgDb.exec('COMMIT')
    orgDb.exec('DELETE FROM audit WHERE id > 5')
    orgDb.close()

    // 2. Legacy non-incremental DB (`auto_vacuum = NONE`) with >= 64 KiB reclaimable freelist pages.
    const ledgerDbPath = join(botsRoot, '_shared', 'pelago-model-ledger.sqlite')
    const legacyDb = new SyncDatabase(ledgerDbPath)
    legacyDb.pragma('auto_vacuum = NONE')
    legacyDb.pragma('journal_mode = WAL')
    legacyDb.exec('CREATE TABLE usage (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)')
    legacyDb.exec('BEGIN IMMEDIATE')
    const insertLedger = legacyDb.prepare('INSERT INTO usage (payload) VALUES (?)')
    for (let i = 0; i < 80; i += 1) {
      insertLedger.run(bigRow)
    }
    legacyDb.exec('COMMIT')
    legacyDb.exec('DELETE FROM usage WHERE id > 5')
    legacyDb.pragma('wal_checkpoint(TRUNCATE)')
    legacyDb.close()

    // 3. AI Vault search cache DB.
    const searchDbPath = join(userDataPath, 'ai-vault', 'session-search.sqlite')
    const searchDb = openWalDatabase({
      path: searchDbPath,
      schemaVersion: 1,
      migrate: (conn) => {
        conn.exec('CREATE TABLE docs (id INTEGER PRIMARY KEY, text TEXT NOT NULL)')
        conn.prepare('INSERT INTO docs (text) VALUES (?)').run('hello')
      }
    })
    searchDb.close()

    // 4. Profile-scoped DB.
    const profileDbPath = join(userDataPath, 'profiles', 'default', 'profile-state.db')
    const profileDb = openWalDatabase({
      path: profileDbPath,
      schemaVersion: 1,
      migrate: (conn) => {
        conn.exec('CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)')
        conn.prepare('INSERT INTO kv (k, v) VALUES (?, ?)').run('mode', 'company')
      }
    })
    profileDb.close()

    const discovered = await discoverPelagoSqliteDatabases({ userDataPath, botsRoot })
    expect(discovered.map((d) => d.name).sort()).toEqual([
      'pelago-model-ledger.sqlite',
      'pelago-org.sqlite',
      'profile-state.db',
      'session-search.sqlite'
    ])
    expect(discovered.find((d) => d.name === 'pelago-model-ledger.sqlite')?.category).toBe(
      'model-routing'
    )

    const diagBefore = inspectPelagoSqliteDatabases(discovered)
    expect(diagBefore.databaseCount).toBe(4)
    expect(diagBefore.totalBytes).toBeGreaterThan(0)
    expect(diagBefore.reclaimableBytes).toBeGreaterThan(0)
    expect(diagBefore.databases.every((d) => d.path.length > 0)).toBe(true)

    const hardenSpy = vi.spyOn(hardenModule, 'hardenSqliteDatabaseFiles')
    const result = reclaimPelagoSqliteDatabases(discovered)
    expect(hardenSpy).toHaveBeenCalledWith(ledgerDbPath)
    hardenSpy.mockRestore()
    expect(result.databaseCount).toBe(4)
    expect(result.beforeBytes).toBeGreaterThan(result.afterBytes)
    expect(result.reclaimedBytes).toBe(result.beforeBytes - result.afterBytes)
    expect(result.reclaimedBytes).toBeGreaterThan(500_000)
    expect(result.databases.find((d) => d.name === 'pelago-org.sqlite')?.mode).toBe('incremental')
    expect(result.databases.find((d) => d.name === 'pelago-model-ledger.sqlite')?.mode).toBe(
      'vacuum'
    )

    // Verify legacy DB was upgraded to INCREMENTAL and all surviving rows remain intact.
    const verifyOrg = new SyncDatabase(orgDbPath, { readonly: true, fileMustExist: true })
    const verifyLedger = new SyncDatabase(ledgerDbPath, { readonly: true, fileMustExist: true })
    try {
      expect((verifyOrg.prepare('SELECT COUNT(*) AS n FROM audit').get() as { n: number }).n).toBe(
        5
      )
      expect(
        (verifyLedger.prepare('SELECT COUNT(*) AS n FROM usage').get() as { n: number }).n
      ).toBe(5)
      expect(verifyLedger.pragma('auto_vacuum', { simple: true })).toBe(2)
    } finally {
      verifyOrg.close()
      verifyLedger.close()
    }
  })

  it('enforces desktop-owner caller gate on pelago.storage.diagnostics and pelago.storage.reclaim', async () => {
    const diagMethod = PELAGO_STORAGE_METHODS.find((m) => m.name === 'pelago.storage.diagnostics')!
    const reclaimMethod = PELAGO_STORAGE_METHODS.find((m) => m.name === 'pelago.storage.reclaim')!
    expect(diagMethod.permission).toBe('workspace')
    expect(reclaimMethod.permission).toBe('host-admin')

    const nonOwnerContext = {
      caller: { kind: 'agent', agentSessionId: 'sess-1' },
      plugin: null,
      runtime: {}
    } as never

    await expect(diagMethod.handler({}, nonOwnerContext)).rejects.toThrow(/desktop owner/i)
    await expect(reclaimMethod.handler({}, nonOwnerContext)).rejects.toThrow(/desktop owner/i)
  })

  it('excludes non-SQLite .db files and timestamped .backup.*.db files, and classifies agent-session-domain.db as session-journal', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-storage-discovery-filter-'))
    tempDirs.push(root)
    const userDataPath = join(root, 'userData')
    const botsRoot = join(root, 'bots')
    mkdirSync(join(userDataPath, 'profiles', 'default'), { recursive: true })
    mkdirSync(join(botsRoot, '_shared'), { recursive: true })

    // Real SQLite session domain DB must be discovered and classified under session-journal.
    const domainDbPath = join(userDataPath, 'agent-session-domain.db')
    const domainDb = openWalDatabase({
      path: domainDbPath,
      schemaVersion: 2,
      migrate: (conn) => {
        conn.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY)')
      }
    })
    domainDb.close()

    // Valid SQLite timestamped backup must be excluded from active breakdown.
    const backupDbPath = join(
      userDataPath,
      'profiles',
      'default',
      'profile-state.db.backup.1766701234.db'
    )
    const backupDb = openWalDatabase({
      path: backupDbPath,
      schemaVersion: 3,
      migrate: (conn) => {
        conn.exec('CREATE TABLE kv (k TEXT PRIMARY KEY)')
      }
    })
    backupDb.close()

    // Non-SQLite .db files (Windows Thumbs.db and arbitrary binary .db) must be excluded.
    writeFileSync(join(userDataPath, 'Thumbs.db'), Buffer.from('not-a-sqlite-file-header'))
    writeFileSync(join(userDataPath, 'custom-cache.db'), Buffer.from('LevelDB-binary-payload'))

    const discovered = await discoverPelagoSqliteDatabases({ userDataPath, botsRoot })
    expect(discovered.map((d) => d.name)).toEqual(['agent-session-domain.db'])
    expect(discovered[0]?.category).toBe('session-journal')
    expect(classifyPelagoDatabaseCategory('agent-session-domain.db')).toBe('session-journal')
  })

  it('reclaims the databases this very build writes, whatever version they have reached', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-storage-current-'))
    tempDirs.push(root)
    const userDataPath = join(root, 'userData')
    const shared = join(root, 'bots', '_shared')
    mkdirSync(userDataPath, { recursive: true })
    mkdirSync(shared, { recursive: true })
    PelagoOrgStore.open(join(shared, 'pelago-org.sqlite')).dispose()
    openPipelineDatabase(join(shared, 'bot-pipelines.sqlite')).close()

    const discovered = await discoverPelagoSqliteDatabases({ userDataPath, botsRoot: join(root, 'bots') })
    const result = reclaimPelagoSqliteDatabases(discovered)
    expect(result.databases.map(({ name }) => name).sort()).toEqual(['bot-pipelines.sqlite', 'pelago-org.sqlite'])
    expect(result.databases.map(({ mode }) => mode)).not.toContain('skipped')
  })

  it('skips VACUUM on newer-schema databases during downgrade via sqliteSchemaAccess guard', async () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-storage-downgrade-guard-'))
    tempDirs.push(root)
    const userDataPath = join(root, 'userData')
    const botsRoot = join(root, 'bots')
    mkdirSync(join(userDataPath, 'profiles', 'default'), { recursive: true })

    // Simulate a future Pelago build's profile-state.db (user_version = 999, auto_vacuum = NONE)
    // with substantial free pages that would otherwise trigger VACUUM.
    const futureDbPath = join(userDataPath, 'profiles', 'default', 'profile-state.db')
    const futureDb = new SyncDatabase(futureDbPath)
    futureDb.pragma('auto_vacuum = NONE')
    futureDb.exec('CREATE TABLE future_kv (id INTEGER PRIMARY KEY, body TEXT NOT NULL)')
    const bigRow = 'F'.repeat(10_000)
    const insert = futureDb.prepare('INSERT INTO future_kv (body) VALUES (?)')
    futureDb.exec('BEGIN IMMEDIATE')
    for (let i = 0; i < 40; i += 1) {
      insert.run(bigRow)
    }
    futureDb.exec('COMMIT')
    futureDb.exec('DELETE FROM future_kv WHERE id > 1')
    futureDb.pragma('user_version = 999')
    futureDb.close()

    const discovered = await discoverPelagoSqliteDatabases({ userDataPath, botsRoot })
    const result = reclaimPelagoSqliteDatabases(discovered)
    expect(result.databases).toHaveLength(1)
    expect(result.databases[0]?.mode).toBe('skipped')

    const verify = new SyncDatabase(futureDbPath, { readonly: true, fileMustExist: true })
    try {
      expect(verify.pragma('user_version', { simple: true })).toBe(999)
      expect(verify.pragma('auto_vacuum', { simple: true })).toBe(0)
    } finally {
      verify.close()
    }
  })
})
