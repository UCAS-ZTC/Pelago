// SQLite persistence helpers for `pelago_model_subruns` inside `pelago-model-ledger.sqlite`.
import type { BotAgent } from '../../../shared/bot-types'
import type {
  PelagoModelSpecialty,
  PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoModelSubrunDeliveryState,
  PelagoModelSubrunRecord,
  PelagoModelSubrunStatus
} from '../../../shared/ztc-bots/pelago-model-subrun-types'
import type SyncDatabase from '../../sqlite/sync-database'

export const MODEL_SUBRUNS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS pelago_model_subruns (
  run_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  caller_session_id TEXT,
  caller_turn_id TEXT,
  batch_key TEXT,
  child_session_id TEXT NOT NULL,
  async_mode INTEGER NOT NULL DEFAULT 0,
  acts_for_owner INTEGER NOT NULL DEFAULT 0,
  agent TEXT NOT NULL,
  provider_id TEXT,
  model TEXT,
  tier TEXT NOT NULL,
  specialty TEXT,
  prompt_preview TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT,
  modified_files_json TEXT,
  error_message TEXT,
  delivery_state TEXT NOT NULL DEFAULT 'none',
  started_at INTEGER NOT NULL,
  settled_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pelago_subruns_bot_time ON pelago_model_subruns(bot_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_pelago_subruns_caller_status ON pelago_model_subruns(caller_session_id, status);
CREATE INDEX IF NOT EXISTS idx_pelago_subruns_batch ON pelago_model_subruns(batch_key, started_at ASC);
CREATE INDEX IF NOT EXISTS idx_pelago_subruns_child ON pelago_model_subruns(child_session_id);
`

export type ListModelSubrunsFilter = {
  botId?: string
  callerSessionId?: string
  batchKey?: string
  status?: PelagoModelSubrunStatus
  deliveryState?: PelagoModelSubrunDeliveryState
  limit?: number
}

function parseFiles(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

function rowToSubrun(row: Record<string, unknown>): PelagoModelSubrunRecord {
  return {
    runId: String(row.run_id),
    botId: String(row.bot_id),
    callerSessionId: typeof row.caller_session_id === 'string' ? row.caller_session_id : null,
    callerTurnId: typeof row.caller_turn_id === 'string' ? row.caller_turn_id : null,
    batchKey: typeof row.batch_key === 'string' ? row.batch_key : null,
    childSessionId: String(row.child_session_id),
    asyncMode: Number(row.async_mode) === 1,
    actsForOwner: Number(row.acts_for_owner) === 1,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written from BotAgent.
    agent: String(row.agent) as BotAgent,
    providerId: typeof row.provider_id === 'string' ? row.provider_id : null,
    model: typeof row.model === 'string' ? row.model : null,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written from PelagoRoutableTier.
    tier: String(row.tier) as PelagoRoutableTier,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written from PelagoModelSpecialty.
    specialty: typeof row.specialty === 'string' ? (row.specialty as PelagoModelSpecialty) : null,
    promptPreview: String(row.prompt_preview ?? ''),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written from PelagoModelSubrunStatus.
    status: String(row.status) as PelagoModelSubrunStatus,
    summary: typeof row.summary === 'string' ? row.summary : null,
    modifiedFiles: parseFiles(row.modified_files_json),
    errorMessage: typeof row.error_message === 'string' ? row.error_message : null,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written from PelagoModelSubrunDeliveryState.
    deliveryState: String(row.delivery_state ?? 'none') as PelagoModelSubrunDeliveryState,
    startedAt: Number(row.started_at),
    settledAt: row.settled_at === null || row.settled_at === undefined ? null : Number(row.settled_at),
    updatedAt: Number(row.updated_at)
  }
}

export function upsertModelSubrunRow(db: SyncDatabase, rec: PelagoModelSubrunRecord): void {
  db.prepare(
    `INSERT INTO pelago_model_subruns (
      run_id, bot_id, caller_session_id, caller_turn_id, batch_key, child_session_id,
      async_mode, acts_for_owner, agent, provider_id, model, tier, specialty,
      prompt_preview, status, summary, modified_files_json, error_message,
      delivery_state, started_at, settled_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(run_id) DO UPDATE SET
      child_session_id = excluded.child_session_id,
      agent = excluded.agent,
      provider_id = excluded.provider_id,
      model = excluded.model,
      tier = excluded.tier,
      status = excluded.status,
      summary = excluded.summary,
      modified_files_json = excluded.modified_files_json,
      error_message = excluded.error_message,
      delivery_state = excluded.delivery_state,
      settled_at = excluded.settled_at,
      updated_at = excluded.updated_at`
  ).run(
    rec.runId,
    rec.botId,
    rec.callerSessionId,
    rec.callerTurnId,
    rec.batchKey,
    rec.childSessionId,
    rec.asyncMode ? 1 : 0,
    rec.actsForOwner ? 1 : 0,
    rec.agent,
    rec.providerId,
    rec.model,
    rec.tier,
    rec.specialty,
    rec.promptPreview.slice(0, 240),
    rec.status,
    rec.summary,
    rec.modifiedFiles.length > 0 ? JSON.stringify(rec.modifiedFiles) : null,
    rec.errorMessage,
    rec.deliveryState,
    rec.startedAt,
    rec.settledAt,
    rec.updatedAt
  )
}

export function getModelSubrunRow(
  db: SyncDatabase,
  idOrSessionId: string
): PelagoModelSubrunRecord | null {
  const row = db
    .prepare('SELECT * FROM pelago_model_subruns WHERE run_id = ? OR child_session_id = ? LIMIT 1')
    .get(idOrSessionId, idOrSessionId)
  return row ? rowToSubrun(row) : null
}

export function listModelSubrunRows(
  db: SyncDatabase,
  filter: ListModelSubrunsFilter = {}
): PelagoModelSubrunRecord[] {
  const clauses: string[] = []
  const params: (string | number)[] = []
  if (filter.botId) {
    clauses.push('bot_id = ?')
    params.push(filter.botId)
  }
  if (filter.callerSessionId) {
    clauses.push('caller_session_id = ?')
    params.push(filter.callerSessionId)
  }
  if (filter.batchKey) {
    clauses.push('batch_key = ?')
    params.push(filter.batchKey)
  }
  if (filter.status) {
    clauses.push('status = ?')
    params.push(filter.status)
  }
  if (filter.deliveryState) {
    clauses.push('delivery_state = ?')
    params.push(filter.deliveryState)
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const limit = Math.max(1, Math.min(200, Math.floor(filter.limit ?? 50)))
  const rows = db
    .prepare(`SELECT * FROM pelago_model_subruns ${where} ORDER BY started_at DESC LIMIT ?`)
    .all(...params, limit)
  return rows.map(rowToSubrun)
}

export function markModelSubrunsDeliveredRows(
  db: SyncDatabase,
  runIds: readonly string[],
  deliveryState: PelagoModelSubrunDeliveryState,
  now: number
): number {
  if (runIds.length === 0) {
    return 0
  }
  const placeholders = runIds.map(() => '?').join(', ')
  const res = db
    .prepare(
      `UPDATE pelago_model_subruns
       SET delivery_state = ?, updated_at = ?
       WHERE run_id IN (${placeholders}) AND delivery_state = 'pending'`
    )
    .run(deliveryState, now, ...runIds)
  return Number(res.changes ?? 0)
}

export function markRunningModelSubrunsInterruptedRows(
  db: SyncDatabase,
  now: number,
  excludeRunIds: readonly string[] = []
): PelagoModelSubrunRecord[] {
  const excluded = new Set(excludeRunIds)
  const running = listModelSubrunRows(db, { status: 'running', limit: 200 }).filter(
    (entry) => !excluded.has(entry.runId)
  )
  const reason = 'Interrupted because Pelago restarted while this subtask was still running.'
  const stmt = db.prepare(
    `UPDATE pelago_model_subruns
     SET status = 'failed',
         summary = COALESCE(summary, ?),
         error_message = ?,
         settled_at = ?,
         updated_at = ?
     WHERE run_id = ? AND status = 'running'`
  )
  const interrupted: PelagoModelSubrunRecord[] = []
  for (const entry of running) {
    const res = stmt.run(reason, reason, now, now, entry.runId)
    if (Number(res.changes ?? 0) > 0) {
      interrupted.push({
        ...entry,
        status: 'failed',
        summary: entry.summary ?? reason,
        errorMessage: reason,
        settledAt: now,
        updatedAt: now
      })
    }
  }
  return interrupted
}
