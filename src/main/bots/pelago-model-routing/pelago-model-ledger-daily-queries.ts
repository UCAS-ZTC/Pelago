// Single-pass SQLite daily spend aggregation over caller-supplied local calendar day bounds.
import type { PelagoLocalDayRange } from '../../../shared/ztc-bots/pelago-briefing-dates'
import type {
  PelagoModelDailySpendBucket,
  PelagoUsageScope
} from '../../../shared/ztc-bots/pelago-model-finops-types'
import type SyncDatabase from '../../sqlite/sync-database'
import { roundUsd, safeNonNegInt, safeNonNegNumber } from './pelago-model-finops-aggregation'

export type DailyUsageQueryOptions = {
  dayRanges: readonly PelagoLocalDayRange[]
  scope?: PelagoUsageScope | 'all'
}

type RawDailyBucketRow = {
  day_idx: number
  measured_usd: number
  estimated_usd: number
  measured_calls: number
  estimated_calls: number
  unpriced_calls: number
  unmetered_calls: number
  local_free_calls: number
  total_calls: number
}

function scopeWhereSql(scope: PelagoUsageScope | 'all' | undefined): string | null {
  if (scope === 'company') {
    return "(usage_scope = 'company' OR (usage_scope = '' AND bot_id NOT IN ('__direct__', '__engineering__') AND routing_source != 'avatar-generation'))"
  }
  if (scope === 'engineering') {
    return "(usage_scope = 'engineering' OR (usage_scope = '' AND bot_id IN ('__direct__', '__engineering__') AND routing_source != 'avatar-generation'))"
  }
  if (scope === 'system') {
    return "(usage_scope = 'system' OR (usage_scope = '' AND routing_source = 'avatar-generation'))"
  }
  return null
}

function emptyDailyBucket(dayKey: string): PelagoModelDailySpendBucket {
  return {
    dayKey,
    measuredCostUsd: 0,
    estimatedCostUsd: 0,
    measuredCalls: 0,
    estimatedCalls: 0,
    unpricedCalls: 0,
    unmeteredCalls: 0,
    localFreeCalls: 0,
    totalCalls: 0
  }
}

export function emptyDailyBuckets(
  dayRanges: readonly PelagoLocalDayRange[]
): PelagoModelDailySpendBucket[] {
  return dayRanges.slice(0, 14).map((range) => emptyDailyBucket(range.dayKey))
}

/**
 * Aggregates usage events into the exact local day buckets supplied in `dayRanges` inside SQLite.
 * Uses a single bounded range scan on `created_at` so thousands of rows never leave the DB worker.
 */
export function queryDailyUsageBuckets(
  db: SyncDatabase,
  options: DailyUsageQueryOptions
): PelagoModelDailySpendBucket[] {
  const ranges = options.dayRanges.slice(0, 14)
  if (ranges.length === 0) {
    return []
  }
  let minStart = ranges[0]!.startMs
  let maxEnd = ranges[0]!.endMs
  for (const range of ranges) {
    if (range.startMs < minStart) {
      minStart = range.startMs
    }
    if (range.endMs > maxEnd) {
      maxEnd = range.endMs
    }
  }

  const caseBranches: string[] = []
  const caseParams: number[] = []
  for (let i = 0; i < ranges.length; i += 1) {
    caseBranches.push(`WHEN created_at >= ? AND created_at < ? THEN ${i}`)
    caseParams.push(ranges[i]!.startMs, ranges[i]!.endMs)
  }
  const dayIdxExpr = `CASE ${caseBranches.join(' ')} ELSE -1 END`
  const whereClauses = ['created_at >= ?', 'created_at < ?']
  const scopeSql = scopeWhereSql(options.scope)
  if (scopeSql) {
    whereClauses.push(scopeSql)
  }

  const sql = `SELECT
      (${dayIdxExpr}) AS day_idx,
      COALESCE(SUM(CASE WHEN cost_basis = 'measured' THEN cost_usd ELSE 0 END), 0) AS measured_usd,
      COALESCE(SUM(CASE WHEN cost_basis = 'estimated' THEN cost_usd ELSE 0 END), 0) AS estimated_usd,
      SUM(CASE WHEN cost_basis = 'measured' THEN 1 ELSE 0 END) AS measured_calls,
      SUM(CASE WHEN cost_basis = 'estimated' AND cost_usd > 0 THEN 1 ELSE 0 END) AS estimated_calls,
      SUM(CASE WHEN cost_basis = 'estimated' AND cost_usd <= 0 AND billing_kind != 'local' THEN 1 ELSE 0 END) AS unpriced_calls,
      SUM(CASE WHEN cost_basis = 'unmetered' THEN 1 ELSE 0 END) AS unmetered_calls,
      SUM(CASE WHEN billing_kind = 'local' OR (cost_basis = 'free' AND cost_usd <= 0) THEN 1 ELSE 0 END) AS local_free_calls,
      COUNT(*) AS total_calls
    FROM pelago_model_usage_events
    WHERE ${whereClauses.join(' AND ')}
    GROUP BY day_idx`

  const rows = db.prepare(sql).all(...caseParams, minStart, maxEnd) as RawDailyBucketRow[]
  const buckets = ranges.map((range) => emptyDailyBucket(range.dayKey))
  for (const row of rows) {
    const idx = row.day_idx
    if (idx < 0 || idx >= buckets.length) {
      continue
    }
    const target = buckets[idx]!
    target.measuredCostUsd = roundUsd(safeNonNegNumber(row.measured_usd))
    target.estimatedCostUsd = roundUsd(safeNonNegNumber(row.estimated_usd))
    target.measuredCalls = safeNonNegInt(row.measured_calls)
    target.estimatedCalls = safeNonNegInt(row.estimated_calls)
    target.unpricedCalls = safeNonNegInt(row.unpriced_calls)
    target.unmeteredCalls = safeNonNegInt(row.unmetered_calls)
    target.localFreeCalls = safeNonNegInt(row.local_free_calls)
    target.totalCalls = safeNonNegInt(row.total_calls)
  }
  return buckets
}
