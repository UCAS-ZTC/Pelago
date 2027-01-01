// Keyset-paginated event-rule dispatch query and wake-bot session lookup for unified runs & chat folding.
import type { ZtcEventDispatchRecord } from '../../../shared/ztc-events/ztc-event-types'
import type SyncDatabase from '../../sqlite/sync-database'
import { dispatchRowToRecord } from './ztc-events-rows'
export type { ZtcFinishedEventDispatchesFilter } from './ztc-events-finished-queries'

export type ZtcEventDispatchWithContext = ZtcEventDispatchRecord & {
  eventType: string
  eventSubject?: string
  eventActorBotId?: string
}

export type ZtcEventDispatchesKeysetFilter = {
  sinceMs?: number
  untilMs?: number
  beforeTime?: number
  beforeId?: string
  includeGuards?: boolean
  limit?: number
}

export function insertEventDispatchRow(db: SyncDatabase, record: ZtcEventDispatchRecord): void {
  db.prepare(
    `INSERT INTO event_dispatches (
       dispatch_id, event_id, correlation_id, rule_id, rule_name, route_id, route_name,
       action_kind, status, summary, error, metadata_json, started_at, finished_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    record.dispatchId,
    record.eventId,
    record.correlationId,
    record.ruleId,
    record.ruleName,
    record.routeId,
    record.routeName,
    record.actionKind,
    record.status,
    record.summary ?? null,
    record.error ?? null,
    record.metadata ? JSON.stringify(record.metadata) : null,
    record.startedAt,
    record.finishedAt
  )
}

export function listEventDispatchesKeysetRows(
  db: SyncDatabase,
  filter: ZtcEventDispatchesKeysetFilter = {}
): ZtcEventDispatchWithContext[] {
  const clauses: string[] = []
  const params: (string | number)[] = []
  if (!filter.includeGuards) {
    clauses.push("d.action_kind != 'guard'")
  }
  if (typeof filter.sinceMs === 'number') {
    clauses.push('d.started_at >= ?')
    params.push(filter.sinceMs)
  }
  if (typeof filter.untilMs === 'number') {
    clauses.push('d.started_at <= ?')
    params.push(filter.untilMs)
  }
  if (typeof filter.beforeTime === 'number' && typeof filter.beforeId === 'string') {
    clauses.push('(d.started_at < ? OR (d.started_at = ? AND d.dispatch_id < ?))')
    params.push(filter.beforeTime, filter.beforeTime, filter.beforeId)
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const limit = Math.max(1, Math.min(500, filter.limit ?? 100))
  const rows = db
    .prepare(
      `SELECT d.*, e.type AS event_type, e.subject AS event_subject, e.actor_bot_id AS event_actor_bot_id
       FROM event_dispatches d
       LEFT JOIN event_log e ON e.event_id = d.event_id
       ${where}
       ORDER BY d.started_at DESC, d.dispatch_id DESC
       LIMIT ?`
    )
    .all(...params, limit) as Record<string, unknown>[]
  return rows.map((row) => ({
    ...dispatchRowToRecord(row),
    eventType: typeof row.event_type === 'string' ? row.event_type : '',
    ...(typeof row.event_subject === 'string' && row.event_subject
      ? { eventSubject: row.event_subject }
      : {}),
    ...(typeof row.event_actor_bot_id === 'string' && row.event_actor_bot_id
      ? { eventActorBotId: row.event_actor_bot_id }
      : {})
  }))
}

export type ZtcWakeBotSessionDispatch = {
  dispatchId: string
  ruleId: string
  ruleName: string
  sessionId: string
  botId: string
  status: 'ok' | 'failed' | 'skipped'
  finishedAt: number
}

/** Reads recent `wake_bot` dispatches that created a new chat for `botId`, used by routine chat folding. */
export function listWakeBotNewChatDispatchesRows(
  db: SyncDatabase,
  botId: string,
  limit = 200
): ZtcWakeBotSessionDispatch[] {
  const escaped = botId.replace(/[\\%_]/g, '\\$&')
  const rows = db
    .prepare(
      `SELECT dispatch_id, rule_id, rule_name, status, metadata_json, finished_at
       FROM event_dispatches
       WHERE action_kind = 'wake_bot' AND metadata_json LIKE ? ESCAPE '\\'
       ORDER BY finished_at DESC
       LIMIT ?`
    )
    .all(`%"botId":"${escaped}"%`, Math.max(1, Math.min(500, limit))) as Record<string, unknown>[]
  const out: ZtcWakeBotSessionDispatch[] = []
  for (const row of rows) {
    if (typeof row.metadata_json !== 'string') {
      continue
    }
    try {
      const meta = JSON.parse(row.metadata_json) as Record<string, unknown>
      if (
        meta.target === 'new_chat' &&
        meta.botId === botId &&
        typeof meta.sessionId === 'string' &&
        meta.sessionId.length > 0
      ) {
        out.push({
          dispatchId: String(row.dispatch_id),
          ruleId: String(row.rule_id),
          ruleName: String(row.rule_name),
          sessionId: meta.sessionId,
          botId,
          status:
            row.status === 'failed' ? 'failed' : row.status === 'skipped' ? 'skipped' : 'ok',
          finishedAt: Number(row.finished_at)
        })
      }
    } catch {
      // Ignore malformed metadata rows.
    }
  }
  return out
}
