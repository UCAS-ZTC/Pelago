// SQL DDL and row decoding helpers for ZtcEventsStore.
import {
  ZTC_EVENT_HARD_MAX_DEPTH,
  type ZtcEventDispatchRecord,
  type ZtcEventEnvelope,
  type ZtcEventRoute,
  type ZtcEventRule
} from '../../../shared/ztc-events/ztc-event-types'

export const ZTC_EVENTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS event_rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  event_types_json TEXT NOT NULL,
  match_mode TEXT NOT NULL DEFAULT 'all',
  max_depth INTEGER NOT NULL DEFAULT 6,
  cooldown_ms INTEGER NOT NULL DEFAULT 0,
  routes_json TEXT NOT NULL,
  failure_count INTEGER NOT NULL DEFAULT 0,
  circuit_broken INTEGER NOT NULL DEFAULT 0,
  tripped_at INTEGER,
  created_by_bot_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS event_log (
  event_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  source TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  correlation_id TEXT NOT NULL,
  parent_event_id TEXT,
  root_key TEXT NOT NULL,
  depth INTEGER NOT NULL DEFAULT 0,
  actor_bot_id TEXT,
  subject TEXT,
  payload_json TEXT NOT NULL,
  result_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_event_log_time ON event_log (occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_log_corr ON event_log (correlation_id, occurred_at ASC);
CREATE INDEX IF NOT EXISTS idx_event_log_type ON event_log (type, occurred_at DESC);
CREATE TABLE IF NOT EXISTS event_dispatches (
  dispatch_id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  rule_name TEXT NOT NULL,
  route_id TEXT NOT NULL,
  route_name TEXT NOT NULL,
  action_kind TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT,
  error TEXT,
  metadata_json TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_event_dispatches_corr ON event_dispatches (correlation_id, started_at ASC);
CREATE INDEX IF NOT EXISTS idx_event_dispatches_event ON event_dispatches (event_id, started_at ASC);
CREATE INDEX IF NOT EXISTS idx_event_dispatches_finished_at ON event_dispatches (finished_at DESC, dispatch_id DESC);
CREATE TABLE IF NOT EXISTS event_guard_state (
  guard_kind TEXT NOT NULL,
  guard_key TEXT NOT NULL,
  rule_id TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guard_kind, guard_key)
);
CREATE INDEX IF NOT EXISTS idx_event_guard_expires ON event_guard_state (expires_at);
`

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') {
    return fallback
  }
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written by ZtcEventsStore from validated payloads.
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function eventRuleRowToRecord(row: Record<string, unknown>): ZtcEventRule {
  return {
    id: String(row.id),
    name: String(row.name),
    ...(typeof row.description === 'string' ? { description: row.description } : {}),
    enabled: Number(row.enabled) === 1,
    eventTypes: parseJson<string[]>(row.event_types_json, []),
    matchMode: row.match_mode === 'first' ? 'first' : 'all',
    maxDepth: Math.min(ZTC_EVENT_HARD_MAX_DEPTH, Math.max(1, Number(row.max_depth ?? 6))),
    cooldownMs: Math.max(0, Number(row.cooldown_ms ?? 0)),
    routes: parseJson<ZtcEventRoute[]>(row.routes_json, []),
    failureCount: Number(row.failure_count ?? 0),
    circuitBroken: Number(row.circuit_broken) === 1,
    trippedAt: typeof row.tripped_at === 'number' ? Number(row.tripped_at) : null,
    createdByBotId: typeof row.created_by_bot_id === 'string' ? row.created_by_bot_id : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  }
}

export function eventRowToEnvelope(row: Record<string, unknown>): ZtcEventEnvelope {
  return {
    eventId: String(row.event_id),
    type: String(row.type),
    source: String(row.source),
    occurredAt: Number(row.occurred_at),
    correlationId: String(row.correlation_id),
    ...(typeof row.parent_event_id === 'string' ? { parentEventId: row.parent_event_id } : {}),
    rootKey: String(row.root_key),
    depth: Number(row.depth ?? 0),
    ...(typeof row.actor_bot_id === 'string' ? { actorBotId: row.actor_bot_id } : {}),
    ...(typeof row.subject === 'string' ? { subject: row.subject } : {}),
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    result: parseJson<Record<string, unknown>>(row.result_json, {})
  }
}

export function dispatchRowToRecord(row: Record<string, unknown>): ZtcEventDispatchRecord {
  const metadata = parseJson<Record<string, unknown> | null>(row.metadata_json, null)
  return {
    dispatchId: String(row.dispatch_id),
    eventId: String(row.event_id),
    correlationId: String(row.correlation_id),
    ruleId: String(row.rule_id),
    ruleName: String(row.rule_name),
    routeId: String(row.route_id),
    routeName: String(row.route_name),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored from ZtcEventDispatchRecord.actionKind.
    actionKind: String(row.action_kind) as ZtcEventDispatchRecord['actionKind'],
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored from ZtcEventDispatchRecord.status.
    status: String(row.status) as ZtcEventDispatchRecord['status'],
    ...(typeof row.summary === 'string' ? { summary: row.summary } : {}),
    ...(typeof row.error === 'string' ? { error: row.error } : {}),
    ...(metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? { metadata } : {}),
    startedAt: Number(row.started_at),
    finishedAt: Number(row.finished_at)
  }
}
