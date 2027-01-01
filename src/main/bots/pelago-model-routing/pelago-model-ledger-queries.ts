// Pure SQL filter builders & row mappers for PelagoModelLedgerStore FinOps summary queries.
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type {
  PelagoCostBasis,
  PelagoHandoffCheckpointSummary,
  PelagoRecentRouteEntry,
  PelagoTokenSource,
  PelagoUsageScope
} from '../../../shared/ztc-bots/pelago-model-finops-types'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type SyncDatabase from '../../sqlite/sync-database'
import { roundUsd, safeNonNegInt, safeNonNegNumber } from './pelago-model-finops-aggregation'
import { resolveRowUsageScope } from './pelago-model-finops-buckets'
import { isValidCheckpointSummary } from './pelago-model-ledger-schema'
import {
  collectSubtreeDepartmentIds,
  readOrgDepartmentsReadOnly
} from './pelago-org-departments-readonly'

export type CachedHandoffCheckpoint = {
  sessionId: string
  epoch: string
  throughSequence: number
  summary: PelagoHandoffCheckpointSummary
  modelUsed: string
  createdAt: number
}

export function readHandoffCheckpointRow(
  db: SyncDatabase,
  sessionId: string,
  epoch: string,
  throughSequence: number
): CachedHandoffCheckpoint | null {
  const row = db
    .prepare(
      `SELECT session_id, epoch, through_sequence, summary_json, model_used, created_at
       FROM pelago_handoff_checkpoints
       WHERE session_id = ? AND epoch = ? AND through_sequence = ?`
    )
    .get(sessionId, epoch, throughSequence) as
    | {
        session_id: string
        epoch: string
        through_sequence: number
        summary_json: string
        model_used: string
        created_at: number
      }
    | undefined
  if (!row) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(row.summary_json)
    if (!isValidCheckpointSummary(parsed)) {
      return null
    }
    return {
      sessionId: row.session_id,
      epoch: row.epoch,
      throughSequence: row.through_sequence,
      summary: parsed,
      modelUsed: row.model_used,
      createdAt: row.created_at
    }
  } catch {
    return null
  }
}

export function writeHandoffCheckpointRow(
  db: SyncDatabase,
  input: {
    sessionId: string
    epoch: string
    throughSequence: number
    summary: PelagoHandoffCheckpointSummary
    modelUsed: string
    createdAt: number
  }
): void {
  db.prepare(
    `INSERT OR REPLACE INTO pelago_handoff_checkpoints
     (session_id, epoch, through_sequence, summary_json, model_used, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    input.sessionId,
    input.epoch,
    safeNonNegInt(input.throughSequence),
    JSON.stringify(input.summary),
    input.modelUsed.slice(0, 160),
    input.createdAt
  )
}

export type UsageSummaryQueryOptions = {
  windowDays?: number
  sinceMs?: number
  botId?: string
  deptId?: string
  deptIds?: readonly string[]
  memberBotIds?: readonly string[]
  departments?: readonly PelagoDepartmentRecord[]
  scope?: PelagoUsageScope
  includeRecentRoutes?: boolean
  now?: number
}

const DAY_MS = 24 * 60 * 60 * 1_000
const MAX_WINDOW_DAYS = 90

/** From a named start, or so many days back; never more than 90 days. */
export function resolveUsageWindow(
  { windowDays, sinceMs }: Pick<UsageSummaryQueryOptions, 'windowDays' | 'sinceMs'>,
  now: number
): { windowDays: number; sinceMs?: number; startMs: number } {
  const clamp = (days: number): number => Math.max(1, Math.min(MAX_WINDOW_DAYS, days))
  if (sinceMs !== undefined) {
    const startMs = Math.max(sinceMs, now - MAX_WINDOW_DAYS * DAY_MS)
    return { windowDays: clamp(Math.ceil((now - startMs) / DAY_MS)), sinceMs: startMs, startMs }
  }
  const days = clamp(
    typeof windowDays === 'number' && Number.isFinite(windowDays) ? Math.floor(windowDays) : 7
  )
  return { windowDays: days, startMs: now - days * DAY_MS }
}

export type RawRecentRouteRow = {
  id: string
  bot_id: string
  agent: string
  model: string | null
  tier: string
  task_kind: string | null
  routing_source: string
  routing_reason: string | null
  escalated_from_tier: string | null
  cost_basis: string
  cost_usd: number
  usage_scope: string
  token_source: string
  created_at: number
}

export function buildUsageSummaryWhereClause(
  options: UsageSummaryQueryOptions,
  sinceMs: number
): { whereClause: string; params: (string | number)[] } {
  const clauses = ['created_at >= ?']
  const params: (string | number)[] = [sinceMs]
  if (options.botId) {
    clauses.push('bot_id = ?')
    params.push(options.botId)
  }
  if (options.deptId || (options.deptIds && options.deptIds.length > 0)) {
    const departments = options.departments ?? readOrgDepartmentsReadOnly()
    const resolvedDeptIds = [
      ...new Set(
        [
          ...(options.deptIds ?? []),
          ...(options.deptId ? collectSubtreeDepartmentIds(departments, options.deptId) : [])
        ].filter(Boolean)
      )
    ]
    const subtreeSet = new Set(resolvedDeptIds)
    const headBotIds = departments
      .filter((d) => subtreeSet.has(d.deptId) && d.headBotId)
      .map((d) => d.headBotId!)
    const resolvedMemberBotIds = [
      ...new Set([...(options.memberBotIds ?? []), ...headBotIds].filter(Boolean))
    ]
    const deptBranches: string[] = []
    if (resolvedDeptIds.length > 0) {
      deptBranches.push(`dept_id IN (${resolvedDeptIds.map(() => '?').join(', ')})`)
      params.push(...resolvedDeptIds)
    }
    if (resolvedMemberBotIds.length > 0) {
      deptBranches.push(
        `(dept_id IS NULL AND bot_id IN (${resolvedMemberBotIds.map(() => '?').join(', ')}))`
      )
      params.push(...resolvedMemberBotIds)
    }
    if (deptBranches.length > 0) {
      clauses.push(`(${deptBranches.join(' OR ')})`)
    }
  }
  if (options.scope === 'company') {
    clauses.push(
      "(usage_scope = 'company' OR (usage_scope = '' AND bot_id NOT IN ('__direct__', '__engineering__') AND routing_source != 'avatar-generation'))"
    )
  } else if (options.scope === 'engineering') {
    clauses.push(
      "(usage_scope = 'engineering' OR (usage_scope = '' AND bot_id IN ('__direct__', '__engineering__') AND routing_source != 'avatar-generation'))"
    )
  } else if (options.scope === 'system') {
    clauses.push(
      "(usage_scope = 'system' OR (usage_scope = '' AND routing_source = 'avatar-generation'))"
    )
  }
  return { whereClause: clauses.join(' AND '), params }
}

export function mapRecentRouteRows(rows: readonly RawRecentRouteRow[]): PelagoRecentRouteEntry[] {
  return rows.map((r) => ({
    id: r.id,
    botId: r.bot_id,
    agent: r.agent,
    model: r.model,
    tier: (r.tier === 'economy' || r.tier === 'frontier'
      ? r.tier
      : 'balanced') as PelagoRoutableTier,
    taskKind: r.task_kind,
    routingSource: r.routing_source,
    routingReason: r.routing_reason,
    escalatedFromTier:
      r.escalated_from_tier === 'economy' ||
      r.escalated_from_tier === 'balanced' ||
      r.escalated_from_tier === 'frontier'
        ? r.escalated_from_tier
        : null,
    costBasis: (r.cost_basis === 'measured' ||
    r.cost_basis === 'unmetered' ||
    r.cost_basis === 'free'
      ? r.cost_basis
      : 'estimated') as PelagoCostBasis,
    costUsd: roundUsd(safeNonNegNumber(r.cost_usd)),
    usageScope: resolveRowUsageScope(r),
    tokenSource: (r.token_source === 'gateway' ||
    r.token_source === 'cli_context' ||
    r.token_source === 'char_estimate' ||
    r.token_source === 'none'
      ? r.token_source
      : 'unknown') as PelagoTokenSource,
    createdAt: r.created_at
  }))
}

export type SessionUsageTotals = {
  calls: number
  model: string | null
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costUsd: number
  /** Without the total row of a turn on an engine's own login: Pelago sees no call there and only guesses. */
  countedCalls: number
}

/** What one chat used between two times; `model` is the one that took the most calls. With `turnId`
 *  a turn's own total row, written after it ended, counts for that turn alone and at any time. */
export function readSessionUsageTotals(
  db: SyncDatabase,
  sessionId: string,
  sinceMs: number,
  untilMs: number,
  turnId?: string
): SessionUsageTotals {
  const range = [sessionId, Math.floor(sinceMs), Math.ceil(untilMs)]
  const rows = db
    .prepare(
      `SELECT model, COUNT(*) AS calls, SUM(input_tokens) AS input_tokens,
              SUM(output_tokens) AS output_tokens, SUM(cache_read_tokens) AS cache_read_tokens,
              SUM(cache_creation_tokens) AS cache_creation_tokens, SUM(cost_usd) AS cost_usd,
              SUM(CASE WHEN id LIKE 'turn:%' AND cost_basis = 'unmetered' THEN 0 ELSE 1 END) AS counted_calls
       FROM pelago_model_usage_events
       WHERE session_id = ? AND ${
         turnId === undefined
           ? 'created_at >= ? AND created_at <= ?'
           : "((created_at >= ? AND created_at <= ? AND id NOT LIKE 'turn:%') OR id = ?)"
       }
       GROUP BY model ORDER BY calls DESC, model`
    )
    .all(
      ...range,
      ...(turnId === undefined ? [] : [`turn:${sessionId}:${turnId}`.slice(0, 200)])
    ) as {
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
