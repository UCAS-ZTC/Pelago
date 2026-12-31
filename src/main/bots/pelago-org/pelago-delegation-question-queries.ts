// SQLite CRUD and lookup queries for pelago_delegation_questions.
import { randomUUID } from 'node:crypto'
import type {
  PelagoDelegationQuestionDirection,
  PelagoDelegationQuestionRecord,
  PelagoDelegationQuestionStatus
} from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  ensureDelegationQuestionMigrations,
  questionRowToRecord,
  type PelagoDelegationQuestionCreateInput,
  type PelagoDelegationQuestionUpdatePatch
} from './pelago-delegation-question-schema'

export {
  closeOpenQuestionsForPipelineStepRow,
  listUndeliveredAnsweredQuestionsRow
} from './pelago-delegation-question-queries-extra'
export {
  ensureDelegationQuestionMigrations,
  type PelagoDelegationQuestionCreateInput,
  type PelagoDelegationQuestionUpdatePatch
}

export type PelagoDelegationQuestionListFilter = {
  delegationId?: string
  pipelineRunId?: string
  askerSessionId?: string
  targetBotId?: string | null
  direction?: PelagoDelegationQuestionDirection
  status?: PelagoDelegationQuestionStatus
  openOnly?: boolean
  ownerOnly?: boolean
  limit?: number
}

export function createDelegationQuestionRow(
  db: SyncDatabase,
  input: PelagoDelegationQuestionCreateInput,
  now = Date.now()
): PelagoDelegationQuestionRecord {
  const questionId = input.questionId ?? `Q-${randomUUID().replaceAll('-', '').slice(0, 16)}`
  db.prepare(
    `INSERT INTO pelago_delegation_questions (
       question_id, direction, source_kind, delegation_id, pipeline_run_id, pipeline_step_id,
       task_title, asker_bot_id, asker_session_id, question_text, question_norm, options_json,
       read_external_content, current_target_bot_id, current_target_session_id, current_delegation_id,
       origin_owner_session_id, hop_chain_json, target_assigned_at, owner_notified_at, status,
       answer_text, answered_by_bot_id, answered_at, answer_read_external_content, close_reason,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, NULL, NULL, 0, NULL, ?, ?)`
  ).run(
    questionId,
    input.direction,
    input.sourceKind,
    input.delegationId ?? null,
    input.pipelineRunId ?? null,
    input.pipelineStepId ?? null,
    input.taskTitle,
    input.askerBotId ?? null,
    input.askerSessionId ?? null,
    input.questionText,
    input.questionNorm,
    input.options && input.options.length > 0 ? JSON.stringify([...input.options]) : null,
    input.readExternalContent ? 1 : 0,
    input.currentTargetBotId ?? null,
    input.currentTargetSessionId ?? null,
    input.currentDelegationId ?? null,
    input.originOwnerSessionId ?? null,
    JSON.stringify(input.hopChain),
    input.targetAssignedAt ?? now,
    input.ownerNotifiedAt ?? null,
    now,
    now
  )
  return getDelegationQuestionRow(db, questionId)!
}

export function getDelegationQuestionRow(
  db: SyncDatabase,
  questionId: string
): PelagoDelegationQuestionRecord | null {
  const row = db
    .prepare('SELECT * FROM pelago_delegation_questions WHERE question_id = ?')
    .get(questionId)
  return row ? questionRowToRecord(row) : null
}

export function updateDelegationQuestionRow(
  db: SyncDatabase,
  questionId: string,
  patch: PelagoDelegationQuestionUpdatePatch,
  now = Date.now(),
  expectedStatuses?: readonly PelagoDelegationQuestionStatus[]
): PelagoDelegationQuestionRecord | null {
  const current = getDelegationQuestionRow(db, questionId)
  if (!current || (expectedStatuses && !expectedStatuses.includes(current.status))) {
    return null
  }
  const casClause =
    expectedStatuses && expectedStatuses.length > 0
      ? ` AND status IN (${expectedStatuses.map(() => '?').join(', ')})`
      : ''
  const res = db
    .prepare(
      `UPDATE pelago_delegation_questions SET
         asker_session_id = ?, current_target_bot_id = ?, current_target_session_id = ?, current_delegation_id = ?,
         origin_owner_session_id = ?, hop_chain_json = ?, target_assigned_at = ?,
         owner_notified_at = ?, read_external_content = ?, status = ?, answer_text = ?,
         answered_by_bot_id = ?, answered_at = ?, answer_delivered_at = ?, answer_read_external_content = ?,
         close_reason = ?, updated_at = ?
       WHERE question_id = ?${casClause}`
    )
    .run(
      patch.askerSessionId !== undefined ? patch.askerSessionId : current.askerSessionId,
      patch.currentTargetBotId !== undefined ? patch.currentTargetBotId : current.currentTargetBotId,
      patch.currentTargetSessionId !== undefined
        ? patch.currentTargetSessionId
        : current.currentTargetSessionId,
      patch.currentDelegationId !== undefined
        ? patch.currentDelegationId
        : current.currentDelegationId,
      patch.originOwnerSessionId !== undefined
        ? patch.originOwnerSessionId
        : current.originOwnerSessionId,
      patch.hopChain !== undefined ? JSON.stringify(patch.hopChain) : JSON.stringify(current.hopChain),
      patch.targetAssignedAt ?? current.targetAssignedAt,
      patch.ownerNotifiedAt !== undefined ? patch.ownerNotifiedAt : current.ownerNotifiedAt,
      (patch.readExternalContent !== undefined
        ? patch.readExternalContent
        : current.readExternalContent)
        ? 1
        : 0,
      patch.status ?? current.status,
      patch.answerText !== undefined ? patch.answerText : current.answerText,
      patch.answeredByBotId !== undefined ? patch.answeredByBotId : current.answeredByBotId,
      patch.answeredAt !== undefined ? patch.answeredAt : current.answeredAt,
      patch.answerDeliveredAt !== undefined
        ? patch.answerDeliveredAt
        : (current.answerDeliveredAt ?? null),
      (patch.answerReadExternalContent !== undefined
        ? patch.answerReadExternalContent
        : current.answerReadExternalContent)
        ? 1
        : 0,
      patch.closeReason !== undefined ? patch.closeReason : current.closeReason,
      now,
      questionId,
      ...(expectedStatuses ?? [])
    )
  return res.changes > 0 ? getDelegationQuestionRow(db, questionId) : null
}

export function listDelegationQuestionsRow(
  db: SyncDatabase,
  filter: PelagoDelegationQuestionListFilter = {}
): PelagoDelegationQuestionRecord[] {
  const clauses: string[] = []
  const params: (string | number)[] = []
  if (filter.delegationId) {
    clauses.push('delegation_id = ?')
    params.push(filter.delegationId)
  }
  if (filter.pipelineRunId) {
    clauses.push('pipeline_run_id = ?')
    params.push(filter.pipelineRunId)
  }
  if (filter.askerSessionId) {
    clauses.push('asker_session_id = ?')
    params.push(filter.askerSessionId)
  }
  if (filter.direction) {
    clauses.push('direction = ?')
    params.push(filter.direction)
  }
  if (filter.status) {
    clauses.push('status = ?')
    params.push(filter.status)
  } else if (filter.openOnly) {
    clauses.push("status = 'open'")
  }
  if (filter.ownerOnly) {
    clauses.push("direction = 'upward' AND current_target_bot_id IS NULL")
  } else if (filter.targetBotId !== undefined) {
    if (filter.targetBotId === null) {
      clauses.push('current_target_bot_id IS NULL')
    } else {
      clauses.push('current_target_bot_id = ?')
      params.push(filter.targetBotId)
    }
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const cap = Math.max(1, Math.min(1_000, filter.limit ?? 100))
  return db
    .prepare(`SELECT * FROM pelago_delegation_questions ${where} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, cap)
    .map(questionRowToRecord)
}

export function hasOpenEmployeeTargetedQuestionsRow(db: SyncDatabase): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS hit FROM pelago_delegation_questions
       WHERE status = 'open' AND direction = 'upward' AND current_target_bot_id IS NOT NULL
       LIMIT 1`
    )
    .get()
  return Boolean(row)
}

export function hasOpenQuestionForDelegationRow(
  db: SyncDatabase,
  delegationId: string,
  direction?: PelagoDelegationQuestionDirection
): boolean {
  const sql = direction
    ? "SELECT 1 AS hit FROM pelago_delegation_questions WHERE delegation_id = ? AND status = 'open' AND direction = ? LIMIT 1"
    : "SELECT 1 AS hit FROM pelago_delegation_questions WHERE delegation_id = ? AND status = 'open' LIMIT 1"
  const row = direction ? db.prepare(sql).get(delegationId, direction) : db.prepare(sql).get(delegationId)
  return Boolean(row)
}

export function hasOpenQuestionForSessionRow(
  db: SyncDatabase,
  sessionId: string,
  direction?: PelagoDelegationQuestionDirection
): boolean {
  const sql = direction
    ? "SELECT 1 AS hit FROM pelago_delegation_questions WHERE (asker_session_id = ? OR current_target_session_id = ?) AND status = 'open' AND direction = ? LIMIT 1"
    : "SELECT 1 AS hit FROM pelago_delegation_questions WHERE (asker_session_id = ? OR current_target_session_id = ?) AND status = 'open' LIMIT 1"
  const row = direction
    ? db.prepare(sql).get(sessionId, sessionId, direction)
    : db.prepare(sql).get(sessionId, sessionId)
  return Boolean(row)
}

export function closeOpenQuestionsForDelegationRow(
  db: SyncDatabase,
  delegationId: string,
  status: 'canceled' | 'closed',
  closeReason: string,
  now = Date.now()
): PelagoDelegationQuestionRecord[] {
  const open = listDelegationQuestionsRow(db, { delegationId, openOnly: true, limit: 100 })
  if (open.length === 0) {
    return []
  }
  db.prepare(
    `UPDATE pelago_delegation_questions
     SET status = ?, close_reason = ?, updated_at = ?
     WHERE delegation_id = ? AND status = 'open'`
  ).run(status, closeReason, now, delegationId)
  return open.map((entry) => ({ ...entry, status, closeReason, updatedAt: now }))
}

export function closeOpenQuestionsForPipelineRunRow(
  db: SyncDatabase,
  pipelineRunId: string,
  status: 'canceled' | 'closed',
  closeReason: string,
  now = Date.now()
): PelagoDelegationQuestionRecord[] {
  const open = listDelegationQuestionsRow(db, { pipelineRunId, openOnly: true, limit: 100 })
  if (open.length === 0) {
    return []
  }
  db.prepare(
    `UPDATE pelago_delegation_questions
     SET status = ?, close_reason = ?, updated_at = ?
     WHERE pipeline_run_id = ? AND status = 'open'`
  ).run(status, closeReason, now, pipelineRunId)
  return open.map((entry) => ({ ...entry, status, closeReason, updatedAt: now }))
}

export function pruneDelegationQuestionRetentionRows(db: SyncDatabase, cutoff: number): number {
  const settledWhere = "status IN ('answered', 'canceled', 'closed')"
  let deleted = Number(
    db.prepare(`DELETE FROM pelago_delegation_questions WHERE ${settledWhere} AND updated_at < ?`).run(cutoff)
      .changes
  )
  const excess =
    Number(db.prepare(`SELECT COUNT(*) AS cnt FROM pelago_delegation_questions WHERE ${settledWhere}`).get()?.cnt ?? 0) -
    2_000
  if (excess > 0) {
    deleted += Number(
      db
        .prepare(
          `DELETE FROM pelago_delegation_questions
           WHERE question_id IN (
             SELECT question_id FROM pelago_delegation_questions
             WHERE ${settledWhere} ORDER BY updated_at ASC LIMIT ?
           )`
        )
        .run(excess).changes
    )
  }
  return deleted
}
