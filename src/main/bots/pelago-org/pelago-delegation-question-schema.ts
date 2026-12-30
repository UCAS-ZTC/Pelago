// SQLite DDL, migrations, row decoder, and types for pelago_delegation_questions and progress columns.
import type {
  PelagoDelegationQuestionDirection,
  PelagoDelegationQuestionHop,
  PelagoDelegationQuestionRecord,
  PelagoDelegationQuestionSourceKind,
  PelagoDelegationQuestionStatus
} from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import { hasTableColumn } from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'

const DELEGATION_PROGRESS_COLUMNS: readonly [string, string][] = [
  ['progress_note', 'ALTER TABLE pelago_delegations ADD COLUMN progress_note TEXT'],
  ['progress_updated_at', 'ALTER TABLE pelago_delegations ADD COLUMN progress_updated_at INTEGER'],
  [
    'waiting_paused_ms',
    'ALTER TABLE pelago_delegations ADD COLUMN waiting_paused_ms INTEGER NOT NULL DEFAULT 0'
  ],
  ['waiting_started_at', 'ALTER TABLE pelago_delegations ADD COLUMN waiting_started_at INTEGER']
]

export const PELAGO_DELEGATION_QUESTIONS_SCHEMA = `
CREATE TABLE IF NOT EXISTS pelago_delegation_questions (
  question_id TEXT PRIMARY KEY,
  direction TEXT NOT NULL DEFAULT 'upward',
  source_kind TEXT NOT NULL DEFAULT 'delegation',
  delegation_id TEXT,
  pipeline_run_id TEXT,
  pipeline_step_id TEXT,
  task_title TEXT NOT NULL,
  asker_bot_id TEXT,
  asker_session_id TEXT,
  question_text TEXT NOT NULL,
  question_norm TEXT NOT NULL,
  options_json TEXT,
  read_external_content INTEGER NOT NULL DEFAULT 0,
  current_target_bot_id TEXT,
  current_target_session_id TEXT,
  current_delegation_id TEXT,
  origin_owner_session_id TEXT,
  hop_chain_json TEXT NOT NULL DEFAULT '[]',
  target_assigned_at INTEGER NOT NULL,
  owner_notified_at INTEGER,
  status TEXT NOT NULL DEFAULT 'open',
  answer_text TEXT,
  answered_by_bot_id TEXT,
  answered_at INTEGER,
  answer_delivered_at INTEGER,
  answer_read_external_content INTEGER NOT NULL DEFAULT 0,
  close_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pelago_del_q_del ON pelago_delegation_questions (delegation_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_pelago_del_q_target ON pelago_delegation_questions (status, current_target_bot_id, target_assigned_at);
CREATE INDEX IF NOT EXISTS idx_pelago_del_q_session ON pelago_delegation_questions (asker_session_id, status);
CREATE INDEX IF NOT EXISTS idx_pelago_del_q_pipe ON pelago_delegation_questions (pipeline_run_id, status);
`

export function ensureDelegationQuestionMigrations(conn: SyncDatabase): void {
  for (const [col, sql] of DELEGATION_PROGRESS_COLUMNS) {
    if (!hasTableColumn(conn, 'pelago_delegations', col)) {
      conn.exec(sql)
    }
  }
  conn.exec(PELAGO_DELEGATION_QUESTIONS_SCHEMA)
  if (!hasTableColumn(conn, 'pelago_delegation_questions', 'answer_delivered_at')) {
    conn.exec('ALTER TABLE pelago_delegation_questions ADD COLUMN answer_delivered_at INTEGER')
    // Treat answers persisted prior to v10 as already delivered so upgrading never replays old replies.
    conn.exec(
      "UPDATE pelago_delegation_questions SET answer_delivered_at = COALESCE(answered_at, updated_at) WHERE status = 'answered' AND answer_delivered_at IS NULL"
    )
  }
}

export type PelagoDelegationQuestionCreateInput = {
  questionId?: string
  direction: PelagoDelegationQuestionDirection
  sourceKind: PelagoDelegationQuestionSourceKind
  delegationId?: string | null
  pipelineRunId?: string | null
  pipelineStepId?: string | null
  taskTitle: string
  askerBotId?: string | null
  askerSessionId?: string | null
  questionText: string
  questionNorm: string
  options?: readonly string[]
  readExternalContent?: boolean
  currentTargetBotId?: string | null
  currentTargetSessionId?: string | null
  currentDelegationId?: string | null
  originOwnerSessionId?: string | null
  hopChain: readonly PelagoDelegationQuestionHop[]
  targetAssignedAt?: number
  ownerNotifiedAt?: number | null
}

export type PelagoDelegationQuestionUpdatePatch = Partial<{
  askerSessionId: string | null
  currentTargetBotId: string | null
  currentTargetSessionId: string | null
  currentDelegationId: string | null
  originOwnerSessionId: string | null
  hopChain: readonly PelagoDelegationQuestionHop[]
  targetAssignedAt: number
  ownerNotifiedAt: number | null
  readExternalContent: boolean
  status: PelagoDelegationQuestionStatus
  answerText: string | null
  answeredByBotId: string | null
  answeredAt: number | null
  answerDeliveredAt: number | null
  answerReadExternalContent: boolean
  closeReason: string | null
}>

function optStr(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function optNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function parseStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
      : []
  } catch {
    return []
  }
}

function parseHopChain(raw: unknown): PelagoDelegationQuestionHop[] {
  if (typeof raw !== 'string' || !raw.trim()) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    const out: PelagoDelegationQuestionHop[] = []
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        continue
      }
      const obj = entry as Record<string, unknown>
      if (typeof obj.askedAt !== 'number' || !Number.isFinite(obj.askedAt)) {
        continue
      }
      out.push({
        botId: optStr(obj.botId),
        sessionId: optStr(obj.sessionId),
        delegationId: optStr(obj.delegationId),
        askedAt: obj.askedAt,
        ...(optStr(obj.escalatedReason) ? { escalatedReason: optStr(obj.escalatedReason) } : {}),
        ...(optStr(obj.note) ? { note: optStr(obj.note) } : {})
      })
    }
    return out
  } catch {
    return []
  }
}

export function questionRowToRecord(row: Record<string, unknown>): PelagoDelegationQuestionRecord {
  return {
    questionId: String(row.question_id),
    direction: row.direction === 'downward' ? 'downward' : 'upward',
    sourceKind: row.source_kind === 'pipeline_step' ? 'pipeline_step' : 'delegation',
    delegationId: optStr(row.delegation_id),
    pipelineRunId: optStr(row.pipeline_run_id),
    pipelineStepId: optStr(row.pipeline_step_id),
    taskTitle: String(row.task_title ?? ''),
    askerBotId: optStr(row.asker_bot_id),
    askerSessionId: optStr(row.asker_session_id),
    questionText: String(row.question_text ?? ''),
    questionNorm: String(row.question_norm ?? ''),
    options: parseStringArray(row.options_json),
    readExternalContent: Number(row.read_external_content) === 1,
    currentTargetBotId: optStr(row.current_target_bot_id),
    currentTargetSessionId: optStr(row.current_target_session_id),
    currentDelegationId: optStr(row.current_delegation_id),
    originOwnerSessionId: optStr(row.origin_owner_session_id),
    hopChain: parseHopChain(row.hop_chain_json),
    targetAssignedAt: Number(row.target_assigned_at ?? row.created_at),
    ownerNotifiedAt: optNum(row.owner_notified_at),
    status:
      row.status === 'answered' || row.status === 'canceled' || row.status === 'closed'
        ? row.status
        : 'open',
    answerText: optStr(row.answer_text),
    answeredByBotId: optStr(row.answered_by_bot_id),
    answeredAt: optNum(row.answered_at),
    answerDeliveredAt: optNum(row.answer_delivered_at),
    answerReadExternalContent: Number(row.answer_read_external_content) === 1,
    closeReason: optStr(row.close_reason),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  }
}
