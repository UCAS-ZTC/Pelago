// Off-main-thread SQLite store for crash-safe IM Bridge pending replies, prompts, approvals & channel KV.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { defaultImChannelAdapterRegistry } from './im-bridge-adapter-registry'
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import SyncDatabase from '../sqlite/sync-database'
import {
  IM_BRIDGE_SQLITE_SCHEMA,
  mapImPendingPromptRow,
  mapImPendingReplyRow,
  runImSqliteTx,
  type DurableImApprovalSnapshot,
  type DurableImPendingPrompt,
  type DurableImPendingReply,
  type ImBridgeDurableCounts,
  type RawPendingPromptRow,
  type RawPendingReplyRow
} from './im-bridge-sqlite-schema'

const PENDING_REPLY_TTL_MS = 24 * 60 * 60_000

export class ImBridgeSqliteStore {
  private hardenedAfterWrite = false
  private constructor(
    private readonly db: SyncDatabase,
    private readonly dbPath: string
  ) {}

  static open(path: string): ImBridgeSqliteStore {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    }
    const db = new SyncDatabase(path)
    try {
      db.pragma('busy_timeout = 5000')
      db.pragma('journal_mode = WAL')
      runImSqliteTx(db, () => {
        db.exec(IM_BRIDGE_SQLITE_SCHEMA)
      })
      hardenSqliteDatabaseFiles(path)
      return new ImBridgeSqliteStore(db, path)
    } catch (error) {
      db.close()
      throw error
    }
  }

  private ensureSidecarsHardened(): void {
    if (!this.hardenedAfterWrite && this.dbPath !== ':memory:') {
      this.hardenedAfterWrite = true
      hardenSqliteDatabaseFiles(this.dbPath)
    }
  }

  shrinkMemory(): void {
    try {
      this.db.pragma('shrink_memory')
    } catch {
      // Best-effort idle memory release.
    }
  }

  dispose(): void {
    this.db.close()
  }

  upsertPendingReply(entry: DurableImPendingReply): void {
    this.db
      .prepare(
        `INSERT INTO im_pending_replies (
          id, session_id, message_ref, channel, dm_chat_id, reply_to_message_id,
          bot_id, bot_name, created_at, updated_at, last_progress_at, progress_count, status, last_error
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(message_ref) DO UPDATE SET
          id = excluded.id,
          session_id = excluded.session_id,
          channel = excluded.channel,
          dm_chat_id = excluded.dm_chat_id,
          reply_to_message_id = excluded.reply_to_message_id,
          bot_id = excluded.bot_id,
          bot_name = excluded.bot_name,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          last_progress_at = excluded.last_progress_at,
          progress_count = excluded.progress_count,
          status = excluded.status,
          last_error = excluded.last_error`
      )
      .run(
        entry.id,
        entry.sessionId,
        entry.messageRef,
        entry.channel,
        entry.dmChatId,
        entry.replyToMessageId ?? null,
        entry.botId,
        entry.botName,
        entry.createdAt,
        entry.updatedAt,
        entry.lastProgressAt,
        entry.progressCount,
        entry.status,
        entry.lastError ?? null
      )
    this.ensureSidecarsHardened()
  }

  listPendingReplies(minCreatedAt = 0): DurableImPendingReply[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM im_pending_replies WHERE created_at >= ? ORDER BY created_at ASC`
      )
      .all(minCreatedAt) as RawPendingReplyRow[]
    return rows.map(mapImPendingReplyRow)
  }

  updatePendingReplyProgress(id: string, lastProgressAt: number, progressCount: number): void {
    this.db
      .prepare(
        `UPDATE im_pending_replies SET last_progress_at = ?, progress_count = ?, updated_at = ? WHERE id = ?`
      )
      .run(lastProgressAt, progressCount, lastProgressAt, id)
  }

  markPendingReplyError(id: string, error: string, now: number): void {
    this.db
      .prepare(
        `UPDATE im_pending_replies SET status = 'pending', last_error = ?, updated_at = ? WHERE id = ?`
      )
      .run(error.slice(0, 300), now, id)
  }

  deletePendingReply(id: string): void {
    this.db.prepare('DELETE FROM im_pending_replies WHERE id = ?').run(id)
  }

  deletePendingRepliesForSession(sessionId: string): void {
    this.db.prepare('DELETE FROM im_pending_replies WHERE session_id = ?').run(sessionId)
  }

  deletePendingRepliesForChannel(channel: ImBridgeChannelId): void {
    this.db.prepare('DELETE FROM im_pending_replies WHERE channel = ?').run(channel)
  }

  pruneExpiredPendingReplies(cutoffMs: number): number {
    const res = this.db.prepare('DELETE FROM im_pending_replies WHERE created_at < ?').run(cutoffMs)
    return Number(res.changes)
  }

  upsertPendingPrompt(prompt: DurableImPendingPrompt): void {
    this.db
      .prepare(
        `INSERT INTO im_pending_prompts (
          target_key, channel, dm_chat_id, owner_user_id, kind, session_id, item_id, proposal_id,
          state_json, card_message_ids_json, created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(target_key, channel) DO UPDATE SET
          dm_chat_id = excluded.dm_chat_id,
          owner_user_id = excluded.owner_user_id,
          kind = excluded.kind,
          session_id = excluded.session_id,
          item_id = excluded.item_id,
          proposal_id = excluded.proposal_id,
          state_json = excluded.state_json,
          card_message_ids_json = excluded.card_message_ids_json,
          expires_at = excluded.expires_at`
      )
      .run(
        prompt.targetKey,
        prompt.channel,
        prompt.dmChatId,
        prompt.ownerUserId,
        prompt.kind,
        prompt.sessionId ?? null,
        prompt.itemId ?? null,
        prompt.proposalId ?? null,
        prompt.stateJson,
        JSON.stringify(prompt.cardMessageIds),
        prompt.createdAt,
        prompt.expiresAt
      )
  }

  listPendingPrompts(now = Date.now()): DurableImPendingPrompt[] {
    this.db.prepare('DELETE FROM im_pending_prompts WHERE expires_at <= ?').run(now)
    const rows = this.db
      .prepare('SELECT * FROM im_pending_prompts WHERE expires_at > ? ORDER BY created_at DESC')
      .all(now) as RawPendingPromptRow[]
    return rows.map(mapImPendingPromptRow)
  }

  deletePendingPromptByTarget(targetKey: string): void {
    this.db.prepare('DELETE FROM im_pending_prompts WHERE target_key = ?').run(targetKey)
  }

  deletePendingPromptsForChannel(channel: ImBridgeChannelId): void {
    this.db.prepare('DELETE FROM im_pending_prompts WHERE channel = ?').run(channel)
  }

  loadApprovalState(): DurableImApprovalSnapshot | null {
    const row = this.db
      .prepare('SELECT callbacks_json, tracked_json, updated_at FROM im_approval_state WHERE id = 1')
      .get() as { callbacks_json: string; tracked_json: string; updated_at: number } | undefined
    if (!row) {
      return null
    }
    return {
      callbacksJson: row.callbacks_json,
      trackedJson: row.tracked_json,
      updatedAt: row.updated_at
    }
  }

  saveApprovalState(callbacksJson: string, trackedJson: string, updatedAt = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO im_approval_state (id, callbacks_json, tracked_json, updated_at)
         VALUES (1, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           callbacks_json = excluded.callbacks_json,
           tracked_json = excluded.tracked_json,
           updated_at = excluded.updated_at`
      )
      .run(callbacksJson, trackedJson, updatedAt)
  }

  getKv(key: string): string | null {
    const row = this.db.prepare('SELECT v FROM im_channel_kv WHERE k = ?').get(key) as
      | { v: string }
      | undefined
    return row?.v ?? null
  }

  setKv(key: string, value: string, updatedAt = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO im_channel_kv (k, v, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at`
      )
      .run(key, value, updatedAt)
  }

  countDurableWork(
    now = Date.now(),
    channelIds: readonly string[] = defaultImChannelAdapterRegistry.listIds()
  ): ImBridgeDurableCounts {
    const replies: Record<string, number> = {}
    const prompts: Record<string, number> = {}
    for (const id of channelIds) {
      replies[id] = 0
      prompts[id] = 0
    }
    const replyRows = this.db
      .prepare('SELECT channel, COUNT(*) AS cnt FROM im_pending_replies WHERE created_at >= ? GROUP BY channel')
      .all(now - PENDING_REPLY_TTL_MS) as { channel: string; cnt: number }[]
    for (const r of replyRows) {
      replies[r.channel] = r.cnt
    }
    const promptRows = this.db
      .prepare(
        'SELECT channel, COUNT(*) AS cnt FROM im_pending_prompts WHERE expires_at > ? GROUP BY channel'
      )
      .all(now) as { channel: string; cnt: number }[]
    for (const r of promptRows) {
      prompts[r.channel] = r.cnt
    }
    return {
      pendingRepliesByChannel: replies as Record<ImBridgeChannelId, number>,
      pendingPromptsByChannel: prompts as Record<ImBridgeChannelId, number>
    }
  }
}
