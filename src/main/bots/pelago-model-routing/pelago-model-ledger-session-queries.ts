// Multi-session spend and token usage queries for automation runs (main chat + subtask sessions).
import type SyncDatabase from '../../sqlite/sync-database'
import { roundUsd, safeNonNegInt, safeNonNegNumber } from './pelago-model-finops-aggregation'
import type { SessionUsageTotals } from './pelago-model-ledger-queries'

/** Sums recorded USD spend across one or more sessions (e.g. an automation run + its subtasks). */
export function readMultiSessionSpendUsd(
  db: SyncDatabase,
  sessionIds: readonly string[],
  sinceMs = 0,
  untilMs?: number
): number {
  const unique = [...new Set(sessionIds.filter((id) => typeof id === 'string' && id.length > 0))]
  if (unique.length === 0) {
    return 0
  }
  const placeholders = unique.map(() => '?').join(', ')
  const start = Math.max(0, Math.floor(sinceMs))
  const hasUntil = typeof untilMs === 'number' && Number.isFinite(untilMs)
  const sql = hasUntil
    ? `SELECT COALESCE(SUM(cost_usd), 0) AS total_usd
       FROM pelago_model_usage_events
       WHERE session_id IN (${placeholders}) AND created_at >= ? AND created_at <= ?`
    : `SELECT COALESCE(SUM(cost_usd), 0) AS total_usd
       FROM pelago_model_usage_events
       WHERE session_id IN (${placeholders}) AND created_at >= ?`
  const params: (string | number)[] = hasUntil
    ? [...unique, start, Math.ceil(untilMs)]
    : [...unique, start]
  const row = db.prepare(sql).get(...params) as { total_usd: number } | undefined
  return roundUsd(safeNonNegNumber(row?.total_usd))
}

/** Aggregates token & cost totals across multiple sessions (e.g. child subruns & delegations). */
export function readMultiSessionUsageTotals(
  db: SyncDatabase,
  sessionIds: readonly string[],
  sinceMs: number,
  untilMs: number
): SessionUsageTotals {
  const unique = [...new Set(sessionIds.filter((id) => typeof id === 'string' && id.length > 0))]
  if (unique.length === 0) {
    return {
      calls: 0,
      model: null,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0,
      countedCalls: 0
    }
  }
  const placeholders = unique.map(() => '?').join(', ')
  const rows = db
    .prepare(
      `SELECT model, COUNT(*) AS calls, SUM(input_tokens) AS input_tokens,
              SUM(output_tokens) AS output_tokens, SUM(cache_read_tokens) AS cache_read_tokens,
              SUM(cache_creation_tokens) AS cache_creation_tokens, SUM(cost_usd) AS cost_usd,
              SUM(CASE WHEN id LIKE 'turn:%' AND cost_basis = 'unmetered' THEN 0 ELSE 1 END) AS counted_calls
       FROM pelago_model_usage_events
       WHERE session_id IN (${placeholders}) AND created_at >= ? AND created_at <= ?
       GROUP BY model ORDER BY calls DESC, model`
    )
    .all(...unique, Math.floor(sinceMs), Math.ceil(untilMs)) as {
    model: string | null
    calls: number
    input_tokens: number
    output_tokens: number
    cache_read_tokens: number
    cache_creation_tokens: number
    cost_usd: number
    counted_calls: number
  }[]
  const sum = (pick: (row: (typeof rows)[number]) => number): number =>
    rows.reduce((total, row) => total + pick(row), 0)
  return {
    calls: sum((row) => row.calls),
    model: rows[0]?.model ?? null,
    inputTokens: safeNonNegInt(sum((row) => row.input_tokens)),
    outputTokens: safeNonNegInt(sum((row) => row.output_tokens)),
    cacheReadTokens: safeNonNegInt(sum((row) => row.cache_read_tokens)),
    cacheWriteTokens: safeNonNegInt(sum((row) => row.cache_creation_tokens)),
    costUsd: roundUsd(safeNonNegNumber(sum((row) => row.cost_usd))),
    countedCalls: safeNonNegInt(sum((row) => row.counted_calls))
  }
}
