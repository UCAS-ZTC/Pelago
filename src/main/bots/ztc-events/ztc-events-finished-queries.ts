// Completion-time indexed SQLite query for Briefing Home event-rule dispatches.
import type SyncDatabase from '../../sqlite/sync-database'
import type { ZtcEventDispatchWithContext } from './ztc-events-dispatch-keyset'
import { dispatchRowToRecord } from './ztc-events-rows'

export type ZtcFinishedEventDispatchesFilter = {
  sinceMs: number
  untilMs: number
  limit?: number
}

export function listFinishedEventDispatchesRows(
  db: SyncDatabase,
  filter: ZtcFinishedEventDispatchesFilter
): ZtcEventDispatchWithContext[] {
  const limit = Math.max(1, Math.min(501, Math.floor(filter.limit ?? 200)))
  const rows = db
    .prepare(
      `SELECT d.*, e.type AS event_type, e.subject AS event_subject, e.actor_bot_id AS event_actor_bot_id
       FROM event_dispatches d
       LEFT JOIN event_log e ON e.event_id = d.event_id
       WHERE d.action_kind != 'guard'
         AND d.status IN ('ok', 'failed')
         AND d.finished_at >= ?
         AND d.finished_at <= ?
       ORDER BY d.finished_at DESC, d.dispatch_id DESC
       LIMIT ?`
    )
    .all(filter.sinceMs, filter.untilMs, limit) as Record<string, unknown>[]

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
