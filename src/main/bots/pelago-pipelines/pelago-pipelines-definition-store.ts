// Pipeline definition CRUD and retention SQL operations for PelagoPipelinesStore.
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { definitionRowToRecord } from './pelago-pipelines-schema'

const MAX_RETAINED_SETTLED_RUNS = 2_000
const MAX_RETAINED_EVAL_REPORTS = 500
const RETENTION_WINDOW_MS = 90 * 24 * 60 * 60 * 1_000

export function selectPipelineDefinitions(
  db: SyncDatabase,
  enabledOnly = false
): PelagoPipelineDefinition[] {
  const sql = enabledOnly
    ? 'SELECT * FROM pipeline_definitions WHERE enabled = 1 ORDER BY updated_at DESC'
    : 'SELECT * FROM pipeline_definitions ORDER BY updated_at DESC'
  return db.prepare(sql).all().map(definitionRowToRecord)
}

export function selectPipelineDefinition(
  db: SyncDatabase,
  pipelineId: string
): PelagoPipelineDefinition | null {
  const row = db.prepare('SELECT * FROM pipeline_definitions WHERE pipeline_id = ?').get(pipelineId)
  return row ? definitionRowToRecord(row) : null
}

export function upsertPipelineDefinition(
  db: SyncDatabase,
  def: PelagoPipelineDefinition
): PelagoPipelineDefinition {
  const existing = selectPipelineDefinition(db, def.pipelineId)
  const nextVersion = existing ? existing.version + 1 : Math.max(1, def.version)
  const createdAt = existing ? existing.createdAt : def.createdAt
  const saved: PelagoPipelineDefinition = { ...def, version: nextVersion, createdAt }
  db.prepare(
    `INSERT INTO pipeline_definitions (
      pipeline_id, name, description, version, enabled, root_node_json, default_state_json,
      default_worktree_id, requires_workspace, schedule_json, max_total_cost_usd, max_duration_ms, max_concurrent_runs,
      cooldown_ms, owner_bot_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(pipeline_id) DO UPDATE SET
      name = excluded.name,
      description = excluded.description,
      version = excluded.version,
      enabled = excluded.enabled,
      root_node_json = excluded.root_node_json,
      default_state_json = excluded.default_state_json,
      default_worktree_id = excluded.default_worktree_id,
      requires_workspace = excluded.requires_workspace,
      schedule_json = excluded.schedule_json,
      max_total_cost_usd = excluded.max_total_cost_usd,
      max_duration_ms = excluded.max_duration_ms,
      max_concurrent_runs = excluded.max_concurrent_runs,
      cooldown_ms = excluded.cooldown_ms,
      owner_bot_id = excluded.owner_bot_id,
      updated_at = excluded.updated_at`
  ).run(
    saved.pipelineId,
    saved.name,
    saved.description,
    saved.version,
    saved.enabled ? 1 : 0,
    JSON.stringify(saved.rootNode),
    JSON.stringify(saved.defaultState),
    saved.defaultWorktreeId ?? null,
    saved.requiresWorkspace ? 1 : 0,
    saved.schedule ? JSON.stringify(saved.schedule) : null,
    saved.maxTotalCostUsd,
    saved.maxDurationMs,
    saved.maxConcurrentRuns,
    saved.cooldownMs,
    saved.ownerBotId,
    saved.createdAt,
    saved.updatedAt
  )
  return saved
}

export function prunePipelineRunsRetention(db: SyncDatabase, now: number): number {
  const cutoff = now - RETENTION_WINDOW_MS
  const staleRows = db
    .prepare(
      `SELECT run_id FROM pipeline_runs
        WHERE status IN ('completed', 'failed', 'canceled')
          AND (COALESCE(settled_at, updated_at, created_at) < ? OR run_id NOT IN (
            SELECT run_id FROM pipeline_runs
             WHERE status IN ('completed', 'failed', 'canceled')
             ORDER BY COALESCE(settled_at, updated_at, created_at) DESC LIMIT ?
          ))
        LIMIT 500`
    )
    .all(cutoff, MAX_RETAINED_SETTLED_RUNS)
  if (staleRows.length === 0) {
    return 0
  }
  const ids = staleRows.map((row) => String(row.run_id ?? '')).filter(Boolean)
  if (ids.length === 0) {
    return 0
  }
  const placeholders = ids.map(() => '?').join(', ')
  db.prepare(`DELETE FROM pipeline_step_executions WHERE run_id IN (${placeholders})`).run(...ids)
  db.prepare(`DELETE FROM pipeline_trajectory_events WHERE run_id IN (${placeholders})`).run(...ids)
  db.prepare(`DELETE FROM pipeline_run_definitions WHERE run_id IN (${placeholders})`).run(...ids)
  db.prepare(`DELETE FROM pipeline_runs WHERE run_id IN (${placeholders})`).run(...ids)
  return ids.length
}

export function prunePipelineEvalsRetention(db: SyncDatabase, now: number): void {
  const cutoff = now - RETENTION_WINDOW_MS
  db.prepare(
    `DELETE FROM pipeline_eval_reports
      WHERE status IN ('completed', 'failed', 'canceled')
        AND (COALESCE(settled_at, updated_at, created_at) < ? OR eval_id NOT IN (
          SELECT eval_id FROM pipeline_eval_reports
           WHERE status IN ('completed', 'failed', 'canceled')
           ORDER BY COALESCE(settled_at, updated_at, created_at) DESC LIMIT ?
        ))`
  ).run(cutoff, MAX_RETAINED_EVAL_REPORTS)
}
