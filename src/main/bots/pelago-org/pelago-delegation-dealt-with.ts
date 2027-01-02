// Whether the trouble of a task was dealt with, from the records alone: whoever gave it out gave the work out again, or
// the task above it was handed in, passed up or settled since. What nobody dealt with stays as it is.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { EMPLOYEE_ANSWER_MS, isTaskInTrouble } from '../../../shared/ztc-bots/pelago-owner-attention'
import type SyncDatabase from '../../sqlite/sync-database'
import { delegationRowToRecord } from './pelago-org-rows'

const MAX_LEVELS = 16

const inTroubleSince = (task: PelagoDelegationRecord): number =>
  (task.status === 'stalled' ? task.stallNotifiedAt : task.settledAt) ?? task.updatedAt

/** Given out by the same employee after the trouble began: under the same task, or naming this one, or the very same
 *  work out of the same chat while it was still that employee's to answer. What belongs to the same batch was planned
 *  before, so it answers nothing unless it is the same work. */
function givenOutAgainAt(db: SyncDatabase, task: PelagoDelegationRecord, since: number): number | null {
  const row = db
    .prepare(
      `SELECT MIN(created_at) AS at FROM pelago_delegations
       WHERE issuer_bot_id = ?1 AND created_at > ?2 AND delegation_id <> ?3
         AND (instr(body, ?3) > 0
           OR (parent_delegation_id = ?4 AND (?5 IS NULL OR batch_id IS NOT ?5 OR trim(title) = trim(?6)))
           OR (issuer_session_id = ?7 AND created_at <= ?8 AND trim(title) = trim(?6)))`
    )
    .get(
      task.issuerBotId,
      since,
      task.delegationId,
      task.parentDelegationId,
      task.batchId,
      task.title,
      task.issuerSessionId,
      since + EMPLOYEE_ANSWER_MS
    )
  return typeof row?.at === 'number' ? row.at : null
}

/** Handing in, passing up or ending the task above settles what went wrong below it: it is told and judged there. */
function settledAboveAt(db: SyncDatabase, task: PelagoDelegationRecord, since: number, level: number): number | null {
  if (!task.parentDelegationId) {
    return null
  }
  const row = db
    .prepare('SELECT * FROM pelago_delegations WHERE delegation_id = ?')
    .get(task.parentDelegationId)
  if (!row) {
    // Only what was settled long ago is ever removed.
    return since
  }
  const above = delegationRowToRecord(row)
  const ends = [
    ...(above.status === 'submitted' || above.status === 'accepted' || above.status === 'escalated' || above.status === 'canceled'
      ? [above.settledAt]
      : []),
    // Handed in, and sent back since.
    ...(above.revisionHistory ?? []).map((entry) => (entry.status === 'submitted' ? entry.settledAt : null)),
    level < MAX_LEVELS ? dealtWithAt(db, above, level + 1) : null
  ].flatMap((at) => (typeof at === 'number' && at > since ? [at] : []))
  return ends.length > 0 ? Math.min(...ends) : null
}

function dealtWithAt(db: SyncDatabase, task: PelagoDelegationRecord, level = 0): number | null {
  if (!task.issuerBotId || !isTaskInTrouble(task)) {
    return null
  }
  const since = inTroubleSince(task)
  return givenOutAgainAt(db, task, since) ?? settledAboveAt(db, task, since, level)
}

/** A stored task as every reader gets it. */
export const taskReader =
  (db: SyncDatabase) =>
  (row: Record<string, unknown>): PelagoDelegationRecord => {
    const task = delegationRowToRecord(row)
    const at = dealtWithAt(db, task)
    return at === null ? task : { ...task, dealtWithAt: at }
  }
