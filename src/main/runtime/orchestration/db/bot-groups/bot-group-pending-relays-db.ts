// Durable SQLite persistence for deferred group @mention relays waiting on active sibling turns.
import type { OrchestrationDbConnection } from '../orchestration-db'

export type StoredPendingMentionRelay = {
  readonly groupId: string
  readonly threadId?: string
  readonly rootRequestId: string
  readonly rootSequence: number
  readonly fromBotId: string
  readonly fromBotName: string
  readonly fromOperationId: string
  readonly targetBotId: string
  readonly mentionStart: number
  readonly reply: { readonly full: string; readonly saved: string }
  readonly completedAt: number
  readonly fanoutParentOpId?: string
  readonly fromDispatcher?: boolean
}

export const BOT_GROUP_PENDING_RELAYS_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS bot_group_pending_relays (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    root_request_id TEXT NOT NULL,
    target_bot_id TEXT NOT NULL,
    record TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS bot_group_pending_relays_target
    ON bot_group_pending_relays(group_id, thread_id, root_request_id, target_bot_id, created_at);
  CREATE INDEX IF NOT EXISTS bot_group_pending_relays_group
    ON bot_group_pending_relays(group_id, thread_id);
`

export function pendingMentionRelayRowId(fromOperationId: string, targetBotId: string): string {
  return `${fromOperationId}:${targetBotId}`
}

export function ensureBotGroupPendingRelaysTable(conn: OrchestrationDbConnection): void {
  conn.db.exec(BOT_GROUP_PENDING_RELAYS_SCHEMA_SQL)
}

export function upsertBotGroupPendingRelay(
  conn: OrchestrationDbConnection,
  relay: StoredPendingMentionRelay
): void {
  const id = pendingMentionRelayRowId(relay.fromOperationId, relay.targetBotId)
  conn.db
    .prepare(
      `INSERT INTO bot_group_pending_relays(id, group_id, thread_id, root_request_id, target_bot_id, record, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET record = excluded.record, created_at = excluded.created_at`
    )
    .run(
      id,
      relay.groupId,
      relay.threadId ?? '',
      relay.rootRequestId,
      relay.targetBotId,
      JSON.stringify(relay),
      relay.completedAt
    )
}

function parseRelayRow(raw: unknown): StoredPendingMentionRelay | null {
  try {
    const parsed = JSON.parse(String(raw)) as Partial<StoredPendingMentionRelay>
    if (
      typeof parsed.groupId !== 'string' ||
      typeof parsed.rootRequestId !== 'string' ||
      typeof parsed.fromBotId !== 'string' ||
      typeof parsed.fromOperationId !== 'string' ||
      typeof parsed.targetBotId !== 'string' ||
      !parsed.reply ||
      typeof parsed.reply.full !== 'string' ||
      typeof parsed.reply.saved !== 'string'
    ) {
      return null
    }
    return parsed as StoredPendingMentionRelay
  } catch {
    return null
  }
}

export function listBotGroupPendingRelays(
  conn: OrchestrationDbConnection,
  filter: {
    groupId: string
    threadId?: string
    allThreads?: boolean
    rootRequestId?: string
    targetBotId?: string
  }
): StoredPendingMentionRelay[] {
  const clauses = ['group_id = ?']
  const params: (string | number)[] = [filter.groupId]
  if (filter.allThreads !== true) {
    clauses.push('thread_id = ?')
    params.push(filter.threadId ?? '')
  }
  if (filter.rootRequestId !== undefined) {
    clauses.push('root_request_id = ?')
    params.push(filter.rootRequestId)
  }
  if (filter.targetBotId !== undefined) {
    clauses.push('target_bot_id = ?')
    params.push(filter.targetBotId)
  }
  const rows = conn.db
    .prepare(
      `SELECT record FROM bot_group_pending_relays WHERE ${clauses.join(' AND ')} ORDER BY created_at ASC, rowid ASC`
    )
    .all(...params) as { record: unknown }[]
  return rows.flatMap((row) => {
    const parsed = parseRelayRow(row.record)
    return parsed ? [parsed] : []
  })
}

export function deleteBotGroupPendingRelayIds(
  conn: OrchestrationDbConnection,
  ids: readonly string[]
): void {
  if (ids.length === 0) {
    return
  }
  const stmt = conn.db.prepare('DELETE FROM bot_group_pending_relays WHERE id = ?')
  for (const id of ids) {
    stmt.run(id)
  }
}

export function deleteBotGroupPendingRelays(
  conn: OrchestrationDbConnection,
  filter: {
    groupId: string
    threadId?: string
    allThreads?: boolean
    rootRequestId?: string
    targetBotId?: string
  }
): void {
  const clauses = ['group_id = ?']
  const params: (string | number)[] = [filter.groupId]
  if (filter.allThreads !== true) {
    clauses.push('thread_id = ?')
    params.push(filter.threadId ?? '')
  }
  if (filter.rootRequestId !== undefined) {
    clauses.push('root_request_id = ?')
    params.push(filter.rootRequestId)
  }
  if (filter.targetBotId !== undefined) {
    clauses.push('target_bot_id = ?')
    params.push(filter.targetBotId)
  }
  conn.db.prepare(`DELETE FROM bot_group_pending_relays WHERE ${clauses.join(' AND ')}`).run(...params)
}

export function deleteExpiredBotGroupPendingRelays(
  conn: OrchestrationDbConnection,
  cutoffMs: number
): void {
  conn.db.prepare('DELETE FROM bot_group_pending_relays WHERE created_at < ?').run(cutoffMs)
}
