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
  task_kind TEXT,
  routing_reason TEXT,
  escalated_from_tier TEXT,
  usage_scope TEXT NOT NULL DEFAULT 'company',
  token_source TEXT NOT NULL DEFAULT 'unknown',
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

export const MODEL_LEDGER_MIGRATION_SQLS: readonly string[] = [
  'ALTER TABLE pelago_model_usage_events ADD COLUMN cache_creation_tokens INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE pelago_model_usage_events ADD COLUMN task_kind TEXT',
  'ALTER TABLE pelago_model_usage_events ADD COLUMN routing_reason TEXT',
  'ALTER TABLE pelago_model_usage_events ADD COLUMN escalated_from_tier TEXT',
  "ALTER TABLE pelago_model_usage_events ADD COLUMN usage_scope TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE pelago_model_usage_events ADD COLUMN token_source TEXT NOT NULL DEFAULT 'unknown'"
]

export function buildSummarizeUsageSql(whereClause: string): string {
  return `SELECT bot_id, agent, model, tier, billing_kind, cost_basis, routing_source, task_kind, usage_scope,
                 COUNT(*) AS calls,
                 COALESCE(SUM(quota_weight), 0) AS quota_weight,
                 COALESCE(SUM(input_tokens), 0) AS input_tokens,
                 COALESCE(SUM(output_tokens), 0) AS output_tokens,
                 COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
                 COALESCE(SUM(cache_creation_tokens), 0) AS cache_creation_tokens,
                 COALESCE(SUM(cost_usd), 0) AS cost_usd,
                 COALESCE(SUM(CASE
                   WHEN billing_kind = 'local' OR cost_basis = 'unmetered' OR (cost_basis = 'free' AND cost_usd <= 0) THEN 0
                   WHEN tier = 'frontier' THEN cost_usd
                   ELSE MAX(cost_usd,
                     ((input_tokens + cache_creation_tokens) / 1000000.0) * ? + (output_tokens / 1000000.0) * ? + (cache_read_tokens / 1000000.0) * ?
                   )
                 END), 0) AS baseline_usd
          FROM pelago_model_usage_events
          WHERE ${whereClause}
          GROUP BY bot_id, agent, model, tier, billing_kind, cost_basis, routing_source, task_kind, usage_scope`
}

export function buildScopedSpendTotalsSql(extraWhere: string): string {
  const whereClause = extraWhere ? `${extraWhere} AND created_at >= ?` : 'created_at >= ?'
  return `SELECT
            COALESCE(SUM(CASE WHEN created_at >= ? AND cost_basis != 'unmetered' THEN cost_usd ELSE 0 END), 0) AS daily_usd,
            COALESCE(SUM(CASE WHEN cost_basis != 'unmetered' THEN cost_usd ELSE 0 END), 0) AS weekly_usd,
            COALESCE(SUM(CASE WHEN created_at >= ? AND billing_kind != 'local' THEN CASE WHEN quota_weight > 0 THEN quota_weight ELSE 1 END ELSE 0 END), 0) AS daily_quota
          FROM pelago_model_usage_events
          WHERE ${whereClause}`
}

export function queryChunkedDepartmentSpend(
  query: (
    where: string,
    params: readonly string[]
  ) => {
    dailyUsd: number
    weeklyUsd: number
    dailyQuotaUnits: number
  },
  deptIds: string | readonly string[],
  memberBotIds?: readonly string[]
): { dailyUsd: number; weeklyUsd: number; dailyQuotaUnits: number } {
  const ids = [...new Set((typeof deptIds === 'string' ? [deptIds] : deptIds).filter(Boolean))]
  const bots = [...new Set((memberBotIds ?? []).filter(Boolean))]
  let dailyUsd = 0
  let weeklyUsd = 0
  let dailyQuotaUnits = 0
  const acc = (values: readonly string[], prefix: string) => {
    for (let i = 0; i < values.length; i += 400) {
      const slice = values.slice(i, i + 400)
      const part = query(`${prefix}(${slice.map(() => '?').join(', ')})`, slice)
      dailyUsd += part.dailyUsd
      weeklyUsd += part.weeklyUsd
      dailyQuotaUnits += part.dailyQuotaUnits
    }
  }
  acc(ids, 'dept_id IN ')
  acc(bots, 'dept_id IS NULL AND bot_id IN ')
  return {
    dailyUsd: Math.round(dailyUsd * 1_000_000) / 1_000_000,
    weeklyUsd: Math.round(weeklyUsd * 1_000_000) / 1_000_000,
    dailyQuotaUnits: Math.round(dailyQuotaUnits * 100) / 100
  }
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
