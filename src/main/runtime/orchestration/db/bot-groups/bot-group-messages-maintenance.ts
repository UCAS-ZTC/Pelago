// Expression index setup, atomic single-turn patching, and explicit protected retention for bot_group_messages.
import type { BotGroupMessage, BotGroupTurn } from '../../../../../shared/bots/bot-group'
import { BotGroupMessageSchema } from '../../../../../shared/bots/bot-group-schema'
import { lazyZodSchema } from '../../../../../shared/schema/lazy-zod-schema'
import type { OrchestrationDbConnection } from '../orchestration-db'

const MessageRecordSchema = lazyZodSchema(() => BotGroupMessageSchema.omit({ sequence: true }))
const DEFAULT_MAX_ROOM_MESSAGES = 5_000
const THREAD_EXPR = "coalesce(json_extract(record, '$.threadId'), '')"
const ROOT_EXPR = "coalesce(json_extract(record, '$.rootRequestId'), id)"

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

const hasOlderColumns = new WeakMap<object, boolean>()

/** 0.2.22 looks for a message by two columns of its own. Where that version made them they are kept up, so that going
 *  back to it finds every message in its thread. */
export function fillOlderThreadColumns(
  conn: OrchestrationDbConnection,
  message: Pick<BotGroupMessage, 'id' | 'groupId' | 'threadId' | 'rootRequestId'>
): void {
  let hasThem = hasOlderColumns.get(conn.db)
  if (hasThem === undefined) {
    const names = conn.db.prepare('PRAGMA table_info(bot_group_messages)').all() as { name?: string }[]
    hasThem = ['thread_id', 'root_request_id'].every((column) => names.some(({ name }) => name === column))
    hasOlderColumns.set(conn.db, hasThem)
  }
  if (hasThem) {
    conn.db
      .prepare('UPDATE bot_group_messages SET thread_id = ?, root_request_id = ? WHERE id = ? AND group_id = ?')
      .run(message.threadId ?? '', message.rootRequestId ?? message.id, message.id, message.groupId)
  }
}

/** Ensures expression indexes exist on writable connections without altering columns or poisoning rollback state. */
export function ensureBotGroupMessageIndexes(conn: OrchestrationDbConnection): void {
  const tableExists = conn.db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bot_group_messages'")
    .get()
  if (!tableExists) {
    return
  }
  conn.db.exec(`
    CREATE INDEX IF NOT EXISTS bot_group_messages_thread
      ON bot_group_messages(group_id, ${THREAD_EXPR}, sequence);
    CREATE INDEX IF NOT EXISTS bot_group_messages_root
      ON bot_group_messages(group_id, ${THREAD_EXPR}, ${ROOT_EXPR}, sequence);
  `)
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
      .prepare('UPDATE bot_group_messages SET record = ? WHERE id = ? AND group_id = ?')
      .run(JSON.stringify({ ...storedBody, turns: persistedTurns }), storedBody.id, storedBody.groupId)
    fillOlderThreadColumns(this, storedBody)
    return nextMessage
  })
}

/** Explicitly trims older rows beyond `maxMessages` while protecting pending deliveries, unconverged fan-outs, and open remote asks. */
export function pruneBotGroupMessages(
  this: OrchestrationDbConnection,
  groupId: string,
  threadId: string | undefined,
  maxMessages = DEFAULT_MAX_ROOM_MESSAGES
): number {
  const cap = Math.max(1, Math.floor(maxMessages))
  const normThread = threadId ?? ''
  return runBotGroupSavepoint(this, () => {
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM bot_group_messages WHERE group_id = ? AND ${THREAD_EXPR} = ?`)
      .get(groupId, normThread) as { cnt?: number } | undefined
    if (Number(countRow?.cnt ?? 0) <= cap) {
      return 0
    }
    const cutoffRow = this.db
      .prepare(
        `SELECT sequence FROM bot_group_messages
         WHERE group_id = ? AND ${THREAD_EXPR} = ?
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
        `SELECT DISTINCT ${ROOT_EXPR} AS rid
         FROM bot_group_messages m
         JOIN bot_group_operations o ON o.message_id = m.id
         JOIN bot_group_pending p ON p.operation_id = o.operation_id
         WHERE m.group_id = ? AND ${THREAD_EXPR} = ?`
      )
      .all(groupId, normThread) as { rid: string }[]
    for (const r of pendingRows) {
      protectedRoots.add(String(r.rid))
    }
    // Check unconverged fan-outs and unanswered remote asks across the entire room/thread (including sequence >= cutoffSeq).
    const allFanoutOrAskRows = this.db
      .prepare(
        `SELECT id, ${ROOT_EXPR} AS rid, record FROM bot_group_messages
         WHERE group_id = ? AND ${THREAD_EXPR} = ?
           AND (json_extract(record, '$.fanoutParentOpId') IS NOT NULL OR json_extract(record, '$.remoteAsks') IS NOT NULL)`
      )
      .all(groupId, normThread) as { id: string; rid: string; record: string }[]
    const hasSynthStmt = this.db.prepare('SELECT 1 FROM bot_group_messages WHERE id = ?')
    for (const row of allFanoutOrAskRows) {
      if (protectedRoots.has(row.rid)) {
        continue
      }
      try {
        const parsed = JSON.parse(row.record) as {
          fanoutParentOpId?: string
          remoteAsks?: { reply?: unknown; state?: string }[]
        }
        if (parsed.fanoutParentOpId && !hasSynthStmt.get(`synthesis:${parsed.fanoutParentOpId}`)) {
          protectedRoots.add(row.rid)
          continue
        }
        if (parsed.remoteAsks?.some((ask) => !ask.reply && ask.state !== 'failed')) {
          protectedRoots.add(row.rid)
        }
      } catch {
        // Ignore unparseable legacy rows.
      }
    }
    const candidateRows = this.db
      .prepare(
        `SELECT id, ${ROOT_EXPR} AS rid FROM bot_group_messages
         WHERE group_id = ? AND ${THREAD_EXPR} = ? AND sequence < ?`
      )
      .all(groupId, normThread, cutoffSeq) as { id: string; rid: string }[]
    const deletableIds = candidateRows
      .filter((r) => !protectedRoots.has(r.rid))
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
