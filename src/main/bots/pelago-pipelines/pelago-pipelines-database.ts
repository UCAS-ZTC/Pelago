import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import SyncDatabase from '../../sqlite/sync-database'
import { repairPipelineHistory } from './pelago-pipeline-history-repair'
import { PELAGO_PIPELINES_SCHEMA } from './pelago-pipelines-ddl'

export function withPipelineTransaction<T>(db: SyncDatabase, fn: () => T): T {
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
      // Some SQLite failures already rolled back the transaction.
    }
    throw error
  }
}

export function openPipelineDatabase(path: string): SyncDatabase {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true })
  }
  const db = new SyncDatabase(path)
  try {
    db.pragma('busy_timeout = 5000')
    db.pragma('journal_mode = WAL')
    withPipelineTransaction(db, () => {
      db.exec(PELAGO_PIPELINES_SCHEMA)
      if (!db.prepare("SELECT 1 FROM pragma_table_info('pipeline_definitions') WHERE name = 'schedule_json'").get()) {
        db.exec('ALTER TABLE pipeline_definitions ADD COLUMN schedule_json TEXT')
      }
      if (!db.prepare("SELECT 1 FROM pragma_table_info('pipeline_definitions') WHERE name = 'default_worktree_id'").get()) {
        db.exec('ALTER TABLE pipeline_definitions ADD COLUMN default_worktree_id TEXT')
      }
      if (!db.prepare("SELECT 1 FROM pragma_table_info('pipeline_definitions') WHERE name = 'requires_workspace'").get()) {
        db.exec('ALTER TABLE pipeline_definitions ADD COLUMN requires_workspace INTEGER NOT NULL DEFAULT 0')
      }
      if (!db.prepare("SELECT 1 FROM pragma_table_info('pipeline_step_executions') WHERE name = 'usage_json'").get()) {
        db.exec('ALTER TABLE pipeline_step_executions ADD COLUMN usage_json TEXT')
      }
      if (!db.prepare("SELECT 1 FROM pragma_table_info('pipeline_step_executions') WHERE name = 'rendered_prompt'").get()) {
        db.exec('ALTER TABLE pipeline_step_executions ADD COLUMN rendered_prompt TEXT')
      }
      repairPipelineHistory(db)
    })
    hardenSqliteDatabaseFiles(path)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
