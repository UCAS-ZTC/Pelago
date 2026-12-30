// Additional SQLite queries for step-scoped pipeline question closure and pending-resume delivery.
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { questionRowToRecord } from './pelago-delegation-question-schema'

/** Closes open questions belonging ONLY to one pipeline step without touching sibling parallel branches. */
export function closeOpenQuestionsForPipelineStepRow(
  db: SyncDatabase,
  pipelineRunId: string,
  pipelineStepId: string,
  status: 'canceled' | 'closed',
  closeReason: string,
  now = Date.now()
): PelagoDelegationQuestionRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM pelago_delegation_questions
       WHERE pipeline_run_id = ? AND pipeline_step_id = ? AND status = 'open'`
    )
    .all(pipelineRunId, pipelineStepId)
  if (rows.length === 0) {
    return []
  }
  db.prepare(
    `UPDATE pelago_delegation_questions
     SET status = ?, close_reason = ?, updated_at = ?
     WHERE pipeline_run_id = ? AND pipeline_step_id = ? AND status = 'open'`
  ).run(status, closeReason, now, pipelineRunId, pipelineStepId)
  return rows.map((row) => ({
    ...questionRowToRecord(row),
    status,
    closeReason,
    updatedAt: now
  }))
}

/** Lists answered questions whose answer could not be delivered yet (e.g. received while the employee was paused). */
export function listUndeliveredAnsweredQuestionsRow(
  db: SyncDatabase,
  botId?: string
): PelagoDelegationQuestionRecord[] {
  const rows = botId
    ? db
        .prepare(
          `SELECT * FROM pelago_delegation_questions
           WHERE status = 'answered' AND answer_delivered_at IS NULL AND asker_bot_id = ?
           ORDER BY answered_at ASC LIMIT 50`
        )
        .all(botId)
    : db
        .prepare(
          `SELECT * FROM pelago_delegation_questions
           WHERE status = 'answered' AND answer_delivered_at IS NULL AND asker_bot_id IS NOT NULL
           ORDER BY answered_at ASC LIMIT 100`
        )
        .all()
  return rows.map(questionRowToRecord)
}
