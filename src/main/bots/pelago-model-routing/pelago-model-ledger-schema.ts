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
CREATE INDEX IF NOT EXISTS idx_pelago_usage_session_time ON pelago_model_usage_events(session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pelago_usage_dept_time ON pelago_model_usage_events(dept_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pelago_usage_scope_time ON pelago_model_usage_events(usage_scope, created_at DESC);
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
CREATE TABLE IF NOT EXISTS pelago_output_compression_savings (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  bot_id TEXT,
  command_family TEXT NOT NULL,
  raw_tokens INTEGER NOT NULL,
  compressed_tokens INTEGER NOT NULL,
  saved_tokens INTEGER NOT NULL,
  usage_scope TEXT NOT NULL DEFAULT 'engineering',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pelago_rtk_time ON pelago_output_compression_savings(created_at DESC);
`

export const MODEL_LEDGER_MIGRATION_SQLS: readonly string[] = [
  'ALTER TABLE pelago_model_usage_events ADD COLUMN cache_creation_tokens INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE pelago_model_usage_events ADD COLUMN task_kind TEXT',
  'ALTER TABLE pelago_model_usage_events ADD COLUMN routing_reason TEXT',
  'ALTER TABLE pelago_model_usage_events ADD COLUMN escalated_from_tier TEXT',
  "ALTER TABLE pelago_model_usage_events ADD COLUMN usage_scope TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE pelago_model_usage_events ADD COLUMN token_source TEXT NOT NULL DEFAULT 'unknown'"
]

export const MODEL_LEDGER_INDEX_SQLS: readonly string[] = [
  'CREATE INDEX IF NOT EXISTS idx_pelago_usage_session_time ON pelago_model_usage_events(session_id, created_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_pelago_usage_dept_time ON pelago_model_usage_events(dept_id, created_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_pelago_usage_scope_time ON pelago_model_usage_events(usage_scope, created_at DESC)'
]

export type ModelLedgerSpendTotals = {
  dailyUsd: number
  weeklyUsd: number
  dailyQuotaUnits: number
}

export type ModelLedgerGroupedSpendRow = {
  botId: string
  deptId: string | null
  usageScope: string
  routingSource: string
  dailyUsd: number
  weeklyUsd: number
  dailyQuotaUnits: number
}

export type ModelLedgerSpendTotalsSnapshot = {
  company: ModelLedgerSpendTotals
  byBot: Record<string, ModelLedgerSpendTotals>
  rows: ModelLedgerGroupedSpendRow[]
}

export const ALL_SPEND_TOTALS_SNAPSHOT_SQL = `SELECT
  bot_id, dept_id, usage_scope, routing_source,
  COALESCE(SUM(CASE WHEN created_at >= ? AND cost_basis != 'unmetered' THEN cost_usd ELSE 0 END), 0) AS daily_usd,
  COALESCE(SUM(CASE WHEN cost_basis != 'unmetered' THEN cost_usd ELSE 0 END), 0) AS weekly_usd,
  COALESCE(SUM(CASE WHEN created_at >= ? AND billing_kind != 'local' THEN CASE WHEN quota_weight > 0 THEN quota_weight ELSE 1 END ELSE 0 END), 0) AS daily_quota
FROM pelago_model_usage_events
WHERE created_at >= ?
GROUP BY bot_id, dept_id, usage_scope, routing_source`

const roundSpendUsd = (v: number): number => Math.round(v * 10_000) / 10_000
const roundSpendQuota = (v: number): number => Math.round(v * 100) / 100

function isCompanyScopeRow(row: {
  botId: string
  usageScope: string
  routingSource: string
}): boolean {
  if (row.usageScope === 'company') {
    return true
  }
  return (
    !row.usageScope &&
    row.botId !== '__direct__' &&
    row.botId !== '__engineering__' &&
    row.routingSource !== 'avatar-generation'
  )
}

export function buildSpendTotalsSnapshot(
  rawRows: readonly {
    bot_id: string
    dept_id: string | null
    usage_scope: string | null
    routing_source: string | null
    daily_usd: number
    weekly_usd: number
    daily_quota: number
  }[]
): ModelLedgerSpendTotalsSnapshot {
  let compDaily = 0
  let compWeekly = 0
  let compQuota = 0
  const botAcc = new Map<string, { daily: number; weekly: number; quota: number }>()
  const rows: ModelLedgerGroupedSpendRow[] = []
  for (const r of rawRows) {
    const dailyUsd = Number.isFinite(r.daily_usd) && r.daily_usd > 0 ? r.daily_usd : 0
    const weeklyUsd = Number.isFinite(r.weekly_usd) && r.weekly_usd > 0 ? r.weekly_usd : 0
    const dailyQuotaUnits = Number.isFinite(r.daily_quota) && r.daily_quota > 0 ? r.daily_quota : 0
    const row: ModelLedgerGroupedSpendRow = {
      botId: r.bot_id,
      deptId: r.dept_id ?? null,
      usageScope: r.usage_scope ?? '',
      routingSource: r.routing_source ?? '',
      dailyUsd,
      weeklyUsd,
      dailyQuotaUnits
    }
    rows.push(row)
    if (isCompanyScopeRow(row)) {
      compDaily += dailyUsd
      compWeekly += weeklyUsd
      compQuota += dailyQuotaUnits
    }
    const existing = botAcc.get(row.botId)
    if (existing) {
      existing.daily += dailyUsd
      existing.weekly += weeklyUsd
      existing.quota += dailyQuotaUnits
    } else {
      botAcc.set(row.botId, { daily: dailyUsd, weekly: weeklyUsd, quota: dailyQuotaUnits })
    }
  }
  const byBot: Record<string, ModelLedgerSpendTotals> = {}
  for (const [botId, acc] of botAcc) {
    byBot[botId] = {
      dailyUsd: roundSpendUsd(acc.daily),
      weeklyUsd: roundSpendUsd(acc.weekly),
      dailyQuotaUnits: roundSpendQuota(acc.quota)
    }
  }
  return {
    company: {
      dailyUsd: roundSpendUsd(compDaily),
      weeklyUsd: roundSpendUsd(compWeekly),
      dailyQuotaUnits: roundSpendQuota(compQuota)
    },
    byBot,
    rows
  }
}

export function computeDepartmentTotalsFromSnapshot(
  snapshot: ModelLedgerSpendTotalsSnapshot,
  deptIds: readonly string[],
  memberBotIds?: readonly string[]
): ModelLedgerSpendTotals {
  const deptSet = new Set(deptIds.filter(Boolean))
  const botSet = new Set((memberBotIds ?? []).filter(Boolean))
  let dailyUsd = 0
  let weeklyUsd = 0
  let dailyQuotaUnits = 0
  for (const row of snapshot.rows) {
    const matchDept = row.deptId !== null && deptSet.has(row.deptId)
    const matchNullDeptMember = row.deptId === null && botSet.has(row.botId)
    if (matchDept || matchNullDeptMember) {
      dailyUsd += row.dailyUsd
      weeklyUsd += row.weeklyUsd
      dailyQuotaUnits += row.dailyQuotaUnits
    }
  }
  return {
    dailyUsd: roundSpendUsd(dailyUsd),
    weeklyUsd: roundSpendUsd(weeklyUsd),
    dailyQuotaUnits: roundSpendQuota(dailyQuotaUnits)
  }
}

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
