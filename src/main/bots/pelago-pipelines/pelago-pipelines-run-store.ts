// Run, step-execution, trajectory, and eval SQL operations for PelagoPipelinesStore.
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoTaskState } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  runRowToRecord,
  stepRowToRecord,
  type PelagoPipelineRunPatch,
  type PelagoPipelineRunsListFilter,
  type PelagoPipelineStepPatch
} from './pelago-pipelines-schema'

export function insertPipelineRun(db: SyncDatabase, run: PelagoPipelineRun): PelagoPipelineRun {
  db.prepare(
    `INSERT INTO pipeline_runs (
      run_id, pipeline_id, pipeline_version, pipeline_name, status, paused_reason,
      pause_requested, trigger_kind, provenance, acts_for_owner, initiated_by_bot_id,
      correlation_id, parent_run_id, pipeline_depth, dry_run_sinks, model_overrides_json,
      worktree_id, input_json, state_json, cursor_json, artifact_ids_json, output_json,
      error_message, total_cost_usd, started_at, updated_at, settled_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    run.runId, run.pipelineId, run.pipelineVersion, run.pipelineName, run.status,
    run.pausedReason, run.pauseRequested ? 1 : 0, run.triggerKind, run.provenance,
    run.actsForOwner ? 1 : 0, run.initiatedByBotId, run.correlationId, run.parentRunId,
    run.pipelineDepth, run.dryRunSinks ? 1 : 0, JSON.stringify(run.modelOverrides),
    run.worktreeId, JSON.stringify(run.input), JSON.stringify(run.state),
    JSON.stringify(run.cursor), JSON.stringify(run.artifactIds),
    run.output ? JSON.stringify(run.output) : null, run.errorMessage, run.totalCostUsd,
    run.startedAt, run.updatedAt, run.settledAt, run.createdAt
  )
  return run
}

export function selectPipelineRun(db: SyncDatabase, runId: string): PelagoPipelineRun | null {
  const row = db.prepare('SELECT * FROM pipeline_runs WHERE run_id = ?').get(runId)
  return row ? runRowToRecord(row) : null
}

export function selectPipelineRunsPage(
  db: SyncDatabase,
  filter: PelagoPipelineRunsListFilter = {}
): { runs: PelagoPipelineRun[]; total: number } {
  const clauses: string[] = []
  const params: (string | number)[] = []
  if (filter.pipelineId) {
    clauses.push('pipeline_id = ?')
    params.push(filter.pipelineId)
  }
  if (filter.status) {
    clauses.push('status = ?')
    params.push(filter.status)
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const limit = Math.max(1, Math.min(200, filter.limit ?? 50))
  // Count in the same SQLite snapshot without transferring older run payloads.
  const rows = db
    .prepare(
      `SELECT *, (SELECT COUNT(*) FROM pipeline_runs ${where}) AS matching_total
       FROM pipeline_runs ${where} ORDER BY created_at DESC LIMIT ?`
    )
    .all(...params, ...params, limit)
  return { runs: rows.map(runRowToRecord), total: Number(rows[0]?.matching_total ?? 0) }
}

// History is paginated by creation time. The scheduler needs every pending
// deadline, but only the IDs of expired runs need to cross the worker boundary.
export function selectApprovalDeadlines(
  db: SyncDatabase,
  nowMs: number
): { dueRunIds: string[]; nextTimeoutAt: number | null } {
  const query = db.prepare(
    `SELECT run_id, CASE WHEN json_valid(cursor_json)
       THEN json_extract(cursor_json, '$.pendingApprovalTimeoutAt') END AS deadline
     FROM pipeline_runs WHERE status = 'input-required' AND paused_reason = 'human_approval'`
  )
  const dueRunIds: string[] = []
  let nextTimeoutAt: number | null = null
  for (const { run_id, deadline } of query.iterate()) {
    if (typeof deadline !== 'number' || !Number.isFinite(deadline)) {
      continue
    }
    if (deadline <= nowMs) {
      dueRunIds.push(String(run_id))
    } else if (nextTimeoutAt === null || deadline < nextTimeoutAt) {
      nextTimeoutAt = deadline
    }
  }
  return { dueRunIds, nextTimeoutAt }
}

export function casUpdatePipelineRun(
  db: SyncDatabase,
  runId: string,
  expectedStatuses: readonly PelagoTaskState[],
  patch: PelagoPipelineRunPatch
): PelagoPipelineRun | null {
  if (expectedStatuses.length === 0) {
    return null
  }
  const sets: string[] = []
  const params: (string | number | null)[] = []
  const push = (col: string, val: string | number | null) => {
    sets.push(`${col} = ?`)
    params.push(val)
  }
  if (patch.status !== undefined) {
    push('status', patch.status)
  }
  if (patch.pausedReason !== undefined) {
    push('paused_reason', patch.pausedReason)
  }
  if (patch.pauseRequested !== undefined) {
    push('pause_requested', patch.pauseRequested ? 1 : 0)
  }
  if (patch.state !== undefined) {
    push('state_json', JSON.stringify(patch.state))
  }
  if (patch.cursor !== undefined) {
    push('cursor_json', JSON.stringify(patch.cursor))
  }
  if (patch.artifactIds !== undefined) {
    push('artifact_ids_json', JSON.stringify(patch.artifactIds))
  }
  if (patch.output !== undefined) {
    push('output_json', patch.output ? JSON.stringify(patch.output) : null)
  }
  if (patch.errorMessage !== undefined) {
    push('error_message', patch.errorMessage)
  }
  if (patch.totalCostUsd !== undefined) {
    push('total_cost_usd', patch.totalCostUsd)
  }
  if (patch.startedAt !== undefined) {
    push('started_at', patch.startedAt)
  }
  if (patch.settledAt !== undefined) {
    push('settled_at', patch.settledAt)
  }
  push('updated_at', patch.updatedAt ?? Date.now())

  const placeholders = expectedStatuses.map(() => '?').join(', ')
  const res = db
    .prepare(
      `UPDATE pipeline_runs SET ${sets.join(', ')} WHERE run_id = ? AND status IN (${placeholders})`
    )
    .run(...params, runId, ...expectedStatuses)
  if (res.changes === 0) {
    return null
  }
  return selectPipelineRun(db, runId)
}

export function upsertStepExecution(
  db: SyncDatabase,
  step: PelagoPipelineStepExecution
): PelagoPipelineStepExecution {
  db.prepare(
    `INSERT INTO pipeline_step_executions (
      step_exec_id, run_id, node_id, node_title, node_kind, iteration, attempt,
      status, execution_mode, bot_id, model_used, delegation_id, session_id,
      input_json, rendered_prompt, output_json, artifact_ids_json, verification_json, gate_result_json,
      feedback, error_message, cost_usd, usage_json, tool_uses_json, model_source, sub_agent_models_json, started_at, finished_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(step_exec_id) DO UPDATE SET
      attempt = excluded.attempt,
      status = excluded.status,
      execution_mode = excluded.execution_mode,
      bot_id = excluded.bot_id,
      model_used = excluded.model_used,
      delegation_id = excluded.delegation_id,
      session_id = excluded.session_id,
      rendered_prompt = COALESCE(excluded.rendered_prompt, pipeline_step_executions.rendered_prompt),
      output_json = excluded.output_json,
      artifact_ids_json = excluded.artifact_ids_json,
      verification_json = excluded.verification_json,
      gate_result_json = excluded.gate_result_json,
      feedback = excluded.feedback,
      error_message = excluded.error_message,
      cost_usd = excluded.cost_usd,
      usage_json = excluded.usage_json,
      tool_uses_json = excluded.tool_uses_json,
      model_source = excluded.model_source,
      sub_agent_models_json = excluded.sub_agent_models_json,
      started_at = excluded.started_at,
      finished_at = excluded.finished_at,
      updated_at = excluded.updated_at`
  ).run(
    step.stepExecId,
    step.runId,
    step.nodeId,
    step.nodeTitle,
    step.nodeKind,
    step.iteration,
    step.attempt,
    step.status,
    step.executionMode,
    step.botId,
    step.modelUsed,
    step.delegationId,
    step.sessionId,
    step.input ? JSON.stringify(step.input) : null,
    step.renderedPrompt ?? null,
    step.output ? JSON.stringify(step.output) : null,
    JSON.stringify(step.artifactIds),
    step.verification ? JSON.stringify(step.verification) : null,
    step.gateResult ? JSON.stringify(step.gateResult) : null,
    step.feedback,
    step.errorMessage,
    step.costUsd,
    step.usage ? JSON.stringify(step.usage) : null,
    step.toolUses ? JSON.stringify(step.toolUses) : null,
    step.modelSource ?? null,
    step.subAgentModels ? JSON.stringify(step.subAgentModels) : null,
    step.startedAt,
    step.finishedAt,
    step.updatedAt
  )
  return step
}

export function casUpdateStepExecution(
  db: SyncDatabase,
  stepExecId: string,
  expectedStatuses: readonly PelagoTaskState[],
  patch: PelagoPipelineStepPatch
): PelagoPipelineStepExecution | null {
  if (expectedStatuses.length === 0) {
    return null
  }
  const sets: string[] = []
  const params: (string | number | null)[] = []
  const push = (col: string, val: string | number | null) => {
    sets.push(`${col} = ?`)
    params.push(val)
  }
  if (patch.status !== undefined) {
    push('status', patch.status)
  }
  if (patch.botId !== undefined) {
    push('bot_id', patch.botId)
  }
  if (patch.modelUsed !== undefined) {
    push('model_used', patch.modelUsed)
  }
  if (patch.delegationId !== undefined) {
    push('delegation_id', patch.delegationId)
  }
  if (patch.sessionId !== undefined) {
    push('session_id', patch.sessionId)
  }
  if (patch.renderedPrompt !== undefined) {
    push('rendered_prompt', patch.renderedPrompt)
  }
  if (patch.output !== undefined) {
    push('output_json', patch.output ? JSON.stringify(patch.output) : null)
  }
  if (patch.artifactIds !== undefined) {
    push('artifact_ids_json', JSON.stringify(patch.artifactIds))
  }
  if (patch.verification !== undefined) {
    push('verification_json', patch.verification ? JSON.stringify(patch.verification) : null)
  }
  if (patch.gateResult !== undefined) {
    push('gate_result_json', patch.gateResult ? JSON.stringify(patch.gateResult) : null)
  }
  if (patch.feedback !== undefined) {
    push('feedback', patch.feedback)
  }
  if (patch.errorMessage !== undefined) {
    push('error_message', patch.errorMessage)
  }
  if (patch.costUsd !== undefined) {
    push('cost_usd', patch.costUsd)
  }
  if (patch.usage !== undefined) {
    push('usage_json', patch.usage ? JSON.stringify(patch.usage) : null)
  }
  if (patch.startedAt !== undefined) {
    push('started_at', patch.startedAt)
  }
  if (patch.finishedAt !== undefined) {
    push('finished_at', patch.finishedAt)
  }
  push('updated_at', patch.updatedAt ?? Date.now())

  const placeholders = expectedStatuses.map(() => '?').join(', ')
  const res = db
    .prepare(
      `UPDATE pipeline_step_executions SET ${sets.join(', ')} WHERE step_exec_id = ? AND status IN (${placeholders})`
    )
    .run(...params, stepExecId, ...expectedStatuses)
  if (res.changes === 0) {
    return null
  }
  const row = db
    .prepare('SELECT * FROM pipeline_step_executions WHERE step_exec_id = ?')
    .get(stepExecId)
  return row ? stepRowToRecord(row) : null
}
