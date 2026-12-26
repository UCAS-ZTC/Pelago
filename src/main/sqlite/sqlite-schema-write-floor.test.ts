// Unit tests for post-migration PRAGMA foreign_key_check guard in migrateSqliteSchema & migrateBotItems (W0-09).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BOT_ITEMS_MIGRATIONS, migrateBotItems } from '../bots/bot-items-schema'
import {
  assertSqliteForeignKeyIntegrity,
  migrateSqliteSchema,
  type SqliteMigration
} from './sqlite-schema-write-floor'
import SyncDatabase from './sync-database'

describe('sqlite-schema-write-floor post-migration PRAGMA foreign_key_check (W0-09)', () => {
  const dirs: string[] = []

  afterEach(() => {
    while (dirs.length > 0) {
      rmSync(dirs.pop()!, { recursive: true, force: true })
    }
  })

  it('aborts and rolls back a table-rebuild migration when PRAGMA foreign_key_check detects orphan rows or dropped parent tables', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-fk-rebuild-'))
    dirs.push(dir)
    const db = new SyncDatabase(join(dir, 'fk-rebuild.sqlite'))
    try {
      const initial: SqliteMigration[] = [
        {
          raisesWriteFloor: true,
          sql: `
            CREATE TABLE parents (id TEXT PRIMARY KEY);
            CREATE TABLE children (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parents(id));
            INSERT INTO parents (id) VALUES ('p1');
            INSERT INTO children (id, parent_id) VALUES ('c1', 'p1');
          `
        }
      ]
      expect(migrateSqliteSchema(db, initial)).toBe('current')

      // Standard SQLite table-rebuild pattern disables immediate FK checks while swapping tables;
      // PRAGMA foreign_key_check before COMMIT must catch orphan rows and roll back atomically.
      db.pragma('foreign_keys = OFF')
      const orphanRebuild: SqliteMigration = {
        raisesWriteFloor: true,
        sql: `
          CREATE TABLE parents_next (id TEXT PRIMARY KEY);
          DROP TABLE parents;
          ALTER TABLE parents_next RENAME TO parents;
        `
      }
      expect(() => migrateSqliteSchema(db, [...initial, orphanRebuild])).toThrow(
        /foreign_key_check failed/i
      )
      expect(db.pragma('user_version', { simple: true })).toBe(1)
      expect(db.prepare('SELECT id FROM parents').all()).toEqual([{ id: 'p1' }])

      // Alma PM-091 pattern: table rebuild leaves a child FK referencing a dropped/non-existent table.
      const danglingTableRebuild: SqliteMigration = {
        raisesWriteFloor: true,
        sql: `
          CREATE TABLE children_broken (
            id TEXT PRIMARY KEY,
            parent_id TEXT NOT NULL REFERENCES parents_old(id)
          );
          INSERT INTO children_broken (id, parent_id) VALUES ('c2', 'p1');
        `
      }
      expect(() => migrateSqliteSchema(db, [...initial, danglingTableRebuild])).toThrow(
        /no such table|foreign_key_check/i
      )
      expect(db.pragma('user_version', { simple: true })).toBe(1)
    } finally {
      db.close()
    }
  })

  it('passes PRAGMA foreign_key_check cleanly across all BOT_ITEMS_MIGRATIONS including step 4 table rebuild', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-bot-items-fk-'))
    dirs.push(dir)
    const db = new SyncDatabase(join(dir, 'bot-items.sqlite'))
    try {
      db.pragma('journal_mode = WAL')
      expect(migrateBotItems(db)).toBe('current')
      expect(db.pragma('user_version', { simple: true })).toBe(BOT_ITEMS_MIGRATIONS.length)
      expect(() => assertSqliteForeignKeyIntegrity(db, 'bot-items-verify')).not.toThrow()

      // Subsequent unchanged startups (`access === 'current'`, no migrations run) must not run
      // PRAGMA foreign_key_check on every open.
      db.pragma('foreign_keys = OFF')
      db.exec(`
        CREATE TABLE legacy_parents (id TEXT PRIMARY KEY);
        CREATE TABLE legacy_children (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES legacy_parents(id));
        INSERT INTO legacy_children (id, parent_id) VALUES ('orphan-1', 'missing-parent');
      `)
      expect(migrateBotItems(db)).toBe('current')
      expect(() => assertSqliteForeignKeyIntegrity(db, 'explicit-check')).toThrow(
        /foreign_key_check failed/i
      )
    } finally {
      db.close()
    }
  })
})
