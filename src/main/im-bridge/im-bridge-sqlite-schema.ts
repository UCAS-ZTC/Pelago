// SQLite schema & durable record types for IM Bridge (pending replies, interactive prompts, approvals, KV).
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import type SyncDatabase from '../sqlite/sync-database'

export type RawPendingReplyRow = {
  id: string
  session_id: string
  message_ref: string
  channel: string
  dm_chat_id: string
  reply_to_message_id: string | null
  bot_id: string
  bot_name: string
  created_at: number
  updated_at: number
  last_progress_at: number
  progress_count: number
  status: string
  last_error: string | null
}

export type RawPendingPromptRow = {
  target_key: string
  channel: string
  dm_chat_id: string
  owner_user_id: string
  kind: string
  session_id: string | null
  item_id: string | null
  proposal_id: string | null
  state_json: string
  card_message_ids_json: string
  created_at: number
  expires_at: number
}

const asChannel = (raw: string): ImBridgeChannelId => (raw === 'telegram' ? 'telegram' : 'feishu')
const asReplyStatus = (raw: string): DurableImPendingReplyStatus =>
  raw === 'delivering' ? 'delivering' : 'pending'
const asPromptKind = (raw: string): DurableImPromptKind =>
  raw === 'multi_select' || raw === 'free_text' || raw === 'multi_question' || raw === 'gate_note'
    ? raw
    : 'free_text'

export function mapImPendingReplyRow(row: RawPendingReplyRow): DurableImPendingReply {
  return {
    id: row.id,
    sessionId: row.session_id,
    messageRef: row.message_ref,
    channel: asChannel(row.channel),
    dmChatId: row.dm_chat_id,
    ...(row.reply_to_message_id ? { replyToMessageId: row.reply_to_message_id } : {}),
    botId: row.bot_id,
    botName: row.bot_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastProgressAt: row.last_progress_at,
    progressCount: row.progress_count,
    status: asReplyStatus(row.status),
    ...(row.last_error ? { lastError: row.last_error } : {})
  }
}

export function mapImPendingPromptRow(row: RawPendingPromptRow): DurableImPendingPrompt {
  let ids: string[] = []
  try {
    const parsed: unknown = JSON.parse(row.card_message_ids_json)
    if (Array.isArray(parsed)) {
      ids = parsed.filter((x): x is string => typeof x === 'string' && x.length > 0)
    }
  } catch {
    ids = []
  }
  return {
    targetKey: row.target_key,
    kind: asPromptKind(row.kind),
    channel: asChannel(row.channel),
    dmChatId: row.dm_chat_id,
    ownerUserId: row.owner_user_id,
    ...(row.session_id ? { sessionId: row.session_id } : {}),
    ...(row.item_id ? { itemId: row.item_id } : {}),
    ...(row.proposal_id ? { proposalId: row.proposal_id } : {}),
    stateJson: row.state_json,
    cardMessageIds: ids,
    createdAt: row.created_at,
    expiresAt: row.expires_at
  }
}

export function runImSqliteTx<T>(db: SyncDatabase, fn: () => T): T {
  if (db.isTransaction) {
    return fn()
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const val = fn()
    db.exec('COMMIT')
    return val
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // Ignore rollback failure when already rolled back.
    }
    throw err
  }
}

export type DurableImPendingReplyStatus = 'pending' | 'delivering'

export type DurableImPendingReply = {
  id: string
  sessionId: string
  messageRef: string
  channel: ImBridgeChannelId
  dmChatId: string
  replyToMessageId?: string
  botId: string
  botName: string
  createdAt: number
  updatedAt: number
  lastProgressAt: number
  progressCount: number
  status: DurableImPendingReplyStatus
  lastError?: string
}

export type DurableImPromptKind =
  | 'multi_select'
  | 'free_text'
  | 'multi_question'
  | 'gate_note'

export type DurableImPendingPrompt = {
  targetKey: string
  kind: DurableImPromptKind
  channel: ImBridgeChannelId
  dmChatId: string
  ownerUserId: string
  sessionId?: string
  itemId?: string
  proposalId?: string
  stateJson: string
  cardMessageIds: string[]
  createdAt: number
  expiresAt: number
}

export type DurableImApprovalSnapshot = {
  callbacksJson: string
  trackedJson: string
  updatedAt: number
}

export type ImBridgeDurableCounts = {
  pendingRepliesByChannel: Record<ImBridgeChannelId, number>
  pendingPromptsByChannel: Record<ImBridgeChannelId, number>
}

export const IM_BRIDGE_SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS im_pending_replies (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  message_ref TEXT NOT NULL UNIQUE,
  channel TEXT NOT NULL,
  dm_chat_id TEXT NOT NULL,
  reply_to_message_id TEXT,
  bot_id TEXT NOT NULL,
  bot_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_progress_at INTEGER NOT NULL,
  progress_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_im_pending_replies_session
  ON im_pending_replies (session_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_im_pending_replies_channel
  ON im_pending_replies (channel, created_at ASC);

CREATE TABLE IF NOT EXISTS im_pending_prompts (
  target_key TEXT NOT NULL,
  channel TEXT NOT NULL,
  dm_chat_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  session_id TEXT,
  item_id TEXT,
  proposal_id TEXT,
  state_json TEXT NOT NULL,
  card_message_ids_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (target_key, channel)
);

CREATE INDEX IF NOT EXISTS idx_im_pending_prompts_chat
  ON im_pending_prompts (channel, dm_chat_id, created_at DESC);

CREATE TABLE IF NOT EXISTS im_approval_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  callbacks_json TEXT NOT NULL,
  tracked_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS im_channel_kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`
