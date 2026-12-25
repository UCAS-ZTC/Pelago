// Idempotent index migration, atomic single-turn patching, and protected retention for bot_group_messages.
import type { BotGroupMessage, BotGroupTurn } from '../../../../../shared/bots/bot-group'
import { BotGroupMessageSchema } from '../../../../../shared/bots/bot-group-schema'
import { lazyZodSchema } from '../../../../../shared/schema/lazy-zod-schema'
import type Database from '../../../../sqlite/sync-database'
import type { OrchestrationDbConnection } from '../orchestration-db'

const MessageRecordSchema = lazyZodSchema(() => BotGroupMessageSchema.omit({ sequence: true }))
const DEFAULT_MAX_ROOM_MESSAGES = 5_000
const PRUNE_EVERY_N_APPENDS = 100
const migratedDbs = new WeakSet<Database>()
const appendCountsByDb = new WeakMap<Database, Map<string, number>>()

export function runBotGroupSavepoint<T>(conn: OrchestrationDbConnection, work: () => T): T {
  conn.db.exec('SAVEPOINT bot_group_write')
  try {
    const out = work()
    conn.db.exec('RELEASE bot_group_write')
    return out
  } catch (error) {
    conn.db.exec('ROLLBACK TO bot_group_write')
    conn.db.exec('RELEASE bot_group_write')
    throw error
  }
}

/** Lazily adds indexed `thread_id` & `root_request_id` columns, backfills legacy rows, and creates composite indexes. */
export function ensureBotGroupMessageIndexes(conn: OrchestrationDbConnection): void {
  if (migratedDbs.has(conn.db)) {
    return
  }
  const tableExists = conn.db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bot_group_messages'")
    .get()
  if (!tableExists) {
    return
  }
  runBotGroupSavepoint(conn, () => {
    const cols = new Set(
      (conn.db.prepare('PRAGMA table_info(bot_group_messages)').all() as { name: string }[]).map(
        (c) => String(c.name)
      )
    )
    if (!cols.has('thread_id')) {
      conn.db.exec("ALTER TABLE bot_group_messages ADD COLUMN thread_id TEXT NOT NULL DEFAULT ''")
      conn.db.exec(
        "UPDATE bot_group_messages SET thread_id = coalesce(json_extract(record, '$.threadId'), '') WHERE thread_id = ''"
      )
    }
    if (!cols.has('root_request_id')) {
      conn.db.exec(
        "ALTER TABLE bot_group_messages ADD COLUMN root_request_id TEXT NOT NULL DEFAULT ''"
      )
      conn.db.exec(
        "UPDATE bot_group_messages SET root_request_id = coalesce(json_extract(record, '$.rootRequestId'), id) WHERE root_request_id = ''"
      )
    }
    conn.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_bot_group_messages_room_thread_seq
        ON bot_group_messages(group_id, thread_id, sequence DESC);
      CREATE INDEX IF NOT EXISTS idx_bot_group_messages_root_lookup
        ON bot_group_messages(group_id, thread_id, root_request_id, sequence ASC);
    `)
  })
  migratedDbs.add(conn.db)
}

function parseStoredMessage(
  conn: OrchestrationDbConnection,
  row: Record<string, unknown>
): BotGroupMessage {
  const message = MessageRecordSchema.parse(JSON.parse(String(row.record)))
  const workers = conn.db.prepare(
    'SELECT dispatch_id FROM bot_group_worker_operations WHERE operation_id = ? ORDER BY rowid'
  )
  return {
    ...message,
    sequence: Number(row.sequence),
    turns: message.turns.map(({ workerDispatchIds: _stored, ...turn }) => {
      const dispatchIds = workers.all(turn.operationId).map((w) => String(w.dispatch_id))
      return dispatchIds.length > 0 ? { ...turn, workerDispatchIds: dispatchIds } : turn
    })
  }
}

/**
 * Atomically re-reads `messageId` inside a SQLite `SAVEPOINT`, updates only the turn matching
 * `operationId` (plus optional top-level patch), and persists — preventing sibling lost updates.
 */
export function patchBotGroupMessageTurn(
  this: OrchestrationDbConnection,
  messageId: string,
  operationId: string,
  updater: (turn: BotGroupTurn, message: BotGroupMessage) => BotGroupTurn | null,
  messagePatch?: (message: BotGroupMessage) => Partial<Omit<BotGroupMessage, 'sequence' | 'turns'>> | null
): BotGroupMessage | null {
  ensureBotGroupMessageIndexes(this)
  return runBotGroupSavepoint(this, () => {
    const row = this.db
      .prepare('SELECT sequence, record FROM bot_group_messages WHERE id = ?')
      .get(messageId)
    if (!row) {
      return null
    }
    const current = parseStoredMessage(this, row)
    let matched = false
    let changed = false
    const nextTurns = current.turns.map((turn) => {
      if (turn.operationId !== operationId) {
        return turn
      }
      matched = true
      const updated = updater(turn, current)
      if (!updated) {
        return turn
      }
      changed = true
      return updated
    })
    if (!matched) {
      return current
    }
    const extra = messagePatch?.(current) ?? null
    if (!changed && !extra) {
      return current
    }
    const nextMessage: BotGroupMessage = {
      ...current,
      ...extra,
      turns: nextTurns
    }
    const { sequence: _seq, ...storedBody } = nextMessage
    const persistedTurns = storedBody.turns.map(({ workerDispatchIds: _w, ...t }) => t)
    this.db
      .prepare(
        'UPDATE bot_group_messages SET thread_id = ?, root_request_id = ?, record = ? WHERE id = ? AND group_id = ?'
      )
      .run(
        storedBody.threadId ?? '',
        storedBody.rootRequestId ?? storedBody.id,
        JSON.stringify({ ...storedBody, turns: persistedTurns }),
        storedBody.id,
        storedBody.groupId
      )
    return nextMessage
  })
}

/** Retains the newest `maxMessages` per room/thread while protecting pending deliveries & unconverged fan-outs. */
export function pruneBotGroupMessages(
  this: OrchestrationDbConnection,
  groupId: string,
  threadId: string | undefined,
  maxMessages = DEFAULT_MAX_ROOM_MESSAGES
): number {
  ensureBotGroupMessageIndexes(this)
  const cap = Math.max(1, Math.floor(maxMessages))
  const normThread = threadId ?? ''
  return runBotGroupSavepoint(this, () => {
    const countRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM bot_group_messages WHERE group_id = ? AND thread_id = ?')
      .get(groupId, normThread) as { cnt?: number } | undefined
    if (Number(countRow?.cnt ?? 0) <= cap) {
      return 0
    }
    const cutoffRow = this.db
      .prepare(
        `SELECT sequence FROM bot_group_messages
         WHERE group_id = ? AND thread_id = ?
         ORDER BY sequence DESC LIMIT 1 OFFSET ?`
      )
      .get(groupId, normThread, cap - 1) as { sequence?: number } | undefined
    if (cutoffRow?.sequence === undefined) {
      return 0
    }
    const cutoffSeq = Number(cutoffRow.sequence)
    const protectedRoots = new Set<string>()
    const pendingRows = this.db
      .prepare(
        `SELECT DISTINCT m.root_request_id AS rid
         FROM bot_group_messages m
         JOIN bot_group_operations o ON o.message_id = m.id
         JOIN bot_group_pending p ON p.operation_id = o.operation_id
         WHERE m.group_id = ? AND m.thread_id = ?`
      )
      .all(groupId, normThread) as { rid: string }[]
    for (const r of pendingRows) {
      protectedRoots.add(String(r.rid))
    }
    const candidateRows = this.db
      .prepare(
        `SELECT id, root_request_id, record FROM bot_group_messages
         WHERE group_id = ? AND thread_id = ? AND sequence < ?`
      )
      .all(groupId, normThread, cutoffSeq) as { id: string; root_request_id: string; record: string }[]
    if (candidateRows.length === 0) {
      return 0
    }
    const hasSynthStmt = this.db.prepare('SELECT 1 FROM bot_group_messages WHERE id = ?')
    for (const row of candidateRows) {
      if (protectedRoots.has(row.root_request_id)) {
        continue
      }
      try {
        const parsed = JSON.parse(row.record) as { fanoutParentOpId?: string }
        if (parsed.fanoutParentOpId && !hasSynthStmt.get(`synthesis:${parsed.fanoutParentOpId}`)) {
          protectedRoots.add(row.root_request_id)
        }
      } catch {
        // Ignore unparseable legacy rows.
      }
    }
    const deletableIds = candidateRows
      .filter((r) => !protectedRoots.has(r.root_request_id))
      .map((r) => r.id)
    if (deletableIds.length === 0) {
      return 0
    }
    const delWorker = this.db.prepare(
      'DELETE FROM bot_group_worker_operations WHERE operation_id IN (SELECT operation_id FROM bot_group_operations WHERE message_id = ?)'
    )
    const delOp = this.db.prepare('DELETE FROM bot_group_operations WHERE message_id = ?')
    const delAsk = this.db.prepare('DELETE FROM bot_group_remote_asks WHERE message_id = ?')
    const delMsg = this.db.prepare('DELETE FROM bot_group_messages WHERE id = ?')
    for (const id of deletableIds) {
      delWorker.run(id)
      delOp.run(id)
      delAsk.run(id)
      delMsg.run(id)
    }
    return deletableIds.length
  })
}

export function maybePruneBotGroupRoomMessages(
  conn: OrchestrationDbConnection,
  groupId: string,
  threadId: string | undefined
): void {
  let counts = appendCountsByDb.get(conn.db)
  if (!counts) {
    counts = new Map()
    appendCountsByDb.set(conn.db, counts)
  }
  const key = `${groupId}\0${threadId ?? ''}`
  const next = (counts.get(key) ?? 0) + 1
  if (next >= PRUNE_EVERY_N_APPENDS) {
    counts.set(key, 0)
    pruneBotGroupMessages.call(conn, groupId, threadId)
  } else {
    counts.set(key, next)
  }
}
