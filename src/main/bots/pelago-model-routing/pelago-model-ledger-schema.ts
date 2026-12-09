// SQLite DDL schema and runtime row validators for `pelago-model-ledger.sqlite`.
import type { PelagoHandoffCheckpointSummary } from '../../../shared/ztc-bots/pelago-model-finops-types'

export const MODEL_LEDGER_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS pelago_handoff_checkpoints (
  session_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  through_sequence INTEGER NOT NULL,
  summary_json TEXT NOT NULL,
  model_used TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, epoch, through_sequence)
);
CREATE INDEX IF NOT EXISTS idx_pelago_ckpt_created ON pelago_handoff_checkpoints(created_at);
CREATE TABLE IF NOT EXISTS pelago_model_usage_events (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  dept_id TEXT,
  session_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  model TEXT,
  tier TEXT NOT NULL,
  billing_kind TEXT NOT NULL,
  quota_weight REAL NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL,
  cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL,
  cost_basis TEXT NOT NULL,
  routing_source TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pelago_usage_bot_time ON pelago_model_usage_events(bot_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pelago_usage_time ON pelago_model_usage_events(created_at DESC);
CREATE TABLE IF NOT EXISTS pelago_cache_affinity (
  scope_key TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  ttl_ms INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_hit_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pelago_affinity_expires ON pelago_cache_affinity(expires_at);
CREATE INDEX IF NOT EXISTS idx_pelago_affinity_provider ON pelago_cache_affinity(provider_id, key_id);
`

export function buildSummarizeUsageSql(whereClause: string): string {
  return `SELECT bot_id, agent, tier, billing_kind, cost_basis, routing_source,
                 COUNT(*) AS calls,
                 COALESCE(SUM(quota_weight), 0) AS quota_weight,
                 COALESCE(SUM(input_tokens), 0) AS input_tokens,
                 COALESCE(SUM(output_tokens), 0) AS output_tokens,
                 COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
                 COALESCE(SUM(cache_creation_tokens), 0) AS cache_creation_tokens,
                 COALESCE(SUM(cost_usd), 0) AS cost_usd,
                 COALESCE(SUM(CASE WHEN tier = 'frontier' THEN cost_usd ELSE MAX(cost_usd,
                   ((input_tokens + cache_creation_tokens) / 1000000.0) * ? + (output_tokens / 1000000.0) * ? + (cache_read_tokens / 1000000.0) * ?
                 ) END), 0) AS baseline_usd
          FROM pelago_model_usage_events
          WHERE ${whereClause}
          GROUP BY bot_id, agent, tier, billing_kind, cost_basis, routing_source`
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

export function isValidCheckpointSummary(raw: unknown): raw is PelagoHandoffCheckpointSummary {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false
  }
  const obj = raw as Record<string, unknown>
  return (
    typeof obj.latestState === 'string' &&
    obj.latestState.length > 0 &&
    isStringList(obj.goals) &&
    isStringList(obj.decisions) &&
    isStringList(obj.modifiedFiles) &&
    isStringList(obj.openTodos) &&
    isStringList(obj.constraints)
  )
}
