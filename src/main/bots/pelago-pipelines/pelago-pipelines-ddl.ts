// SQL DDL definitions for PelagoPipelinesStore (`bot-pipelines.sqlite`).

export const PELAGO_PIPELINES_SCHEMA = `
CREATE TABLE IF NOT EXISTS pipeline_data_migrations (name TEXT PRIMARY KEY);

CREATE TABLE IF NOT EXISTS pipeline_definitions (
  pipeline_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  root_node_json TEXT NOT NULL,
  default_state_json TEXT NOT NULL DEFAULT '{}',
  default_worktree_id TEXT,
  requires_workspace INTEGER NOT NULL DEFAULT 0,
  schedule_json TEXT,
  max_total_cost_usd REAL,
  max_duration_ms INTEGER,
  max_concurrent_runs INTEGER NOT NULL DEFAULT 2,
  cooldown_ms INTEGER NOT NULL DEFAULT 0,
  owner_bot_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- A schedule slot is the UTC minute due, even for a late catch-up.
-- Independent of run retention so pruning cannot cause a second launch.
CREATE TABLE IF NOT EXISTS pipeline_cron_slots (
  pipeline_id TEXT PRIMARY KEY,
  due_minute INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pipeline_runs (
  run_id TEXT PRIMARY KEY,
  pipeline_id TEXT NOT NULL,
  pipeline_version INTEGER NOT NULL,
  pipeline_name TEXT NOT NULL,
  status TEXT NOT NULL,
  paused_reason TEXT,
  pause_requested INTEGER NOT NULL DEFAULT 0,
  trigger_kind TEXT NOT NULL,
  provenance TEXT NOT NULL,
  acts_for_owner INTEGER NOT NULL DEFAULT 0,
  initiated_by_bot_id TEXT,
  correlation_id TEXT NOT NULL,
  parent_run_id TEXT,
  pipeline_depth INTEGER NOT NULL DEFAULT 0,
  dry_run_sinks INTEGER NOT NULL DEFAULT 0,
  model_overrides_json TEXT NOT NULL DEFAULT '[]',
  worktree_id TEXT,
  input_json TEXT NOT NULL DEFAULT '{}',
  state_json TEXT NOT NULL DEFAULT '{}',
  cursor_json TEXT NOT NULL DEFAULT '{}',
  artifact_ids_json TEXT NOT NULL DEFAULT '[]',
  output_json TEXT,
  error_message TEXT,
  total_cost_usd REAL NOT NULL DEFAULT 0,
  started_at INTEGER,
  updated_at INTEGER NOT NULL,
  settled_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pipeline_runs_status
  ON pipeline_runs (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_pipeline_runs_finished_at
  ON pipeline_runs (COALESCE(settled_at, updated_at) DESC, run_id DESC);
CREATE INDEX IF NOT EXISTS idx_pipeline_runs_pipeline
  ON pipeline_runs (pipeline_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pipeline_runs_corr
  ON pipeline_runs (correlation_id);

CREATE TABLE IF NOT EXISTS pipeline_step_executions (
  step_exec_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  node_title TEXT NOT NULL,
  node_kind TEXT NOT NULL,
  iteration INTEGER NOT NULL DEFAULT 1,
  attempt INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,
  execution_mode TEXT NOT NULL,
  bot_id TEXT,
  model_used TEXT,
  delegation_id TEXT,
  session_id TEXT,
  input_json TEXT,
  rendered_prompt TEXT,
  output_json TEXT,
  artifact_ids_json TEXT NOT NULL DEFAULT '[]',
  verification_json TEXT,
  gate_result_json TEXT,
  feedback TEXT,
  error_message TEXT,
  cost_usd REAL NOT NULL DEFAULT 0,
  usage_json TEXT,
  tool_uses_json TEXT,
  model_source TEXT,
  sub_agent_models_json TEXT,
  started_at INTEGER,
  finished_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pipeline_steps_run
  ON pipeline_step_executions (run_id, started_at ASC, updated_at ASC);
CREATE INDEX IF NOT EXISTS idx_pipeline_steps_delegation
  ON pipeline_step_executions (delegation_id);
CREATE INDEX IF NOT EXISTS idx_pipeline_steps_session
  ON pipeline_step_executions (session_id, status);
CREATE INDEX IF NOT EXISTS idx_pipeline_steps_bot_run
  ON pipeline_step_executions (bot_id, run_id, status);

CREATE TABLE IF NOT EXISTS pipeline_trajectory_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT UNIQUE NOT NULL,
  run_id TEXT NOT NULL,
  step_exec_id TEXT,
  node_id TEXT,
  iteration INTEGER,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  data_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pipeline_trajectory_run
  ON pipeline_trajectory_events (run_id, seq ASC);

CREATE TABLE IF NOT EXISTS pipeline_eval_reports (
  eval_id TEXT PRIMARY KEY,
  pipeline_id TEXT NOT NULL,
  pipeline_name TEXT NOT NULL,
  status TEXT NOT NULL,
  overrides_json TEXT NOT NULL DEFAULT '[]',
  cases_json TEXT NOT NULL DEFAULT '[]',
  aggregate_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  settled_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pipeline_eval_pipeline
  ON pipeline_eval_reports (pipeline_id, created_at DESC);

-- A plan that waits for its owner. A row stays, emptied, once it has ended: the revision only goes up,
-- so a card or an answer from before can never meet a later plan of the same workflow.
CREATE TABLE IF NOT EXISTS pipeline_drafts (
  pipeline_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  ended_as TEXT,
  name TEXT NOT NULL,
  plan_json TEXT NOT NULL,
  definition_json TEXT NOT NULL,
  replaces_version INTEGER,
  created_by_bot_id TEXT NOT NULL,
  session_id TEXT,
  trial_run_id TEXT,
  tool_grants_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- What a trial runs, kept until the run itself goes: nothing else holds it once the plan has changed.
CREATE TABLE IF NOT EXISTS pipeline_run_definitions (
  run_id TEXT PRIMARY KEY,
  definition_json TEXT NOT NULL,
  approval_json TEXT NOT NULL
);

-- What the owner said yes to when they confirmed a plan: which operations of their own tools, and where to
-- report. For exactly that version; a later save of the workflow leaves it behind.
CREATE TABLE IF NOT EXISTS pipeline_confirmations (
  pipeline_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  approval_json TEXT NOT NULL
);
`
