// What the company's database knows of one matter, settled records included: the topmost task, its sheets and questions.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { taskReader } from './pelago-delegation-dealt-with'
import { questionRowToRecord } from './pelago-delegation-question-schema'
import { proposalRowToRecord } from './pelago-org-rows'

/** The newest are kept when there are more; a matter with this many sheets has none of the old ones open. */
const MAX_MATTER_SHEETS = 1_000
const MAX_MATTER_QUESTIONS = 500

export type MatterRecordsQuery = {
  delegationIds: readonly string[]
  /** Runs of workflows, for their own gates and questions. */
  runIds: readonly string[]
  /** Chats whose sheets without a task belong to the matter, each from and until when. */
  chats: readonly { sessionId: string; from: number; until: number }[]
}

/** The topmost task above this one that still exists; itself when there is none above it. */
export function readMatterTopTaskRow(db: SyncDatabase, delegationId: string): PelagoDelegationRecord | null {
  const row = db
    .prepare(
      `WITH RECURSIVE up(id, hop) AS (
         SELECT ?1, 0
         UNION
         SELECT d.parent_delegation_id, up.hop + 1 FROM pelago_delegations d
         JOIN up ON d.delegation_id = up.id
         WHERE d.parent_delegation_id IS NOT NULL AND up.hop < 64
       )
       SELECT d.* FROM up JOIN pelago_delegations d ON d.delegation_id = up.id ORDER BY up.hop DESC LIMIT 1`
    )
    .get(delegationId)
  return row ? taskReader(db)(row) : null
}

/** The task this chat was working on then: the last one it was given before. */
export function readTaskOfChatAtRow(
  db: SyncDatabase,
  sessionIds: readonly string[],
  at: number
): PelagoDelegationRecord | null {
  const row = db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE assignee_session_id IN (SELECT value FROM json_each(?1)) AND created_at <= ?2
       ORDER BY created_at DESC, rowid DESC LIMIT 1`
    )
    .get(JSON.stringify(sessionIds), at)
  return row ? taskReader(db)(row) : null
}

/** Oldest first. */
export function listMatterSheetsOfAllTimeRows(
  db: SyncDatabase,
  { delegationIds, runIds, chats }: MatterRecordsQuery
): PelagoGovernanceProposalRecord[] {
  return db
    .prepare(
      `WITH chat AS (
         SELECT json_extract(value, '$.sessionId') AS id, json_extract(value, '$.from') AS start,
           json_extract(value, '$.until') AS stop FROM json_each(?3)
       )
       SELECT p.* FROM pelago_governance_proposals p
       WHERE p.delegation_id IN (SELECT value FROM json_each(?1))
         OR (p.action = 'pipeline.gate_approval' AND p.target_id IN (SELECT value FROM json_each(?2)))
         OR (p.delegation_id IS NULL AND p.action <> 'pipeline.gate_approval' AND json_valid(p.payload_json)
           AND EXISTS (SELECT 1 FROM chat WHERE p.created_at >= chat.start AND p.created_at < chat.stop
             AND chat.id IN (json_extract(p.payload_json, '$.sessionId'), json_extract(p.payload_json, '$.mainSessionId'))))
       ORDER BY p.created_at DESC, p.rowid DESC LIMIT ${MAX_MATTER_SHEETS}`
    )
    .all(JSON.stringify(delegationIds), JSON.stringify(runIds), JSON.stringify(chats))
    .map(proposalRowToRecord)
    .toReversed()
}

/** Oldest first. */
export function listMatterQuestionRows(
  db: SyncDatabase,
  { delegationIds, runIds }: Pick<MatterRecordsQuery, 'delegationIds' | 'runIds'>
): PelagoDelegationQuestionRecord[] {
  return db
    .prepare(
      `SELECT * FROM pelago_delegation_questions
       WHERE delegation_id IN (SELECT value FROM json_each(?1))
         OR pipeline_run_id IN (SELECT value FROM json_each(?2))
       ORDER BY created_at DESC, rowid DESC LIMIT ${MAX_MATTER_QUESTIONS}`
    )
    .all(JSON.stringify(delegationIds), JSON.stringify(runIds))
    .map(questionRowToRecord)
    .toReversed()
}

export type ChatFile = { path: string; at: number; botId: string | null }

/** Files that chats put where the owner looks for them, as they are now: not those deleted again or taken back, and not
 *  what an employee keeps in its own folder for its work. Oldest first. */
export function listFilesOfChatsRows(
  db: SyncDatabase,
  chats: MatterRecordsQuery['chats']
): ChatFile[] {
  const rows = db
    .prepare(
      `WITH chat AS (
         SELECT json_extract(value, '$.sessionId') AS id, json_extract(value, '$.from') AS start,
           json_extract(value, '$.until') AS stop FROM json_each(?)
       )
       SELECT a.action AS action, a.actor_bot_id AS bot_id, a.created_at AS at,
         json_extract(a.after_json, '$.path') AS path, json_extract(a.after_json, '$.zoneKind') AS zone
       FROM pelago_governance_audit a
       WHERE a.action IN ('exec.file_write', 'exec.file_delete') AND a.delegation_id IS NULL
         AND a.rolled_back_at IS NULL AND a.created_at >= (SELECT MIN(start) FROM chat) AND json_valid(a.after_json)
         AND json_extract(a.after_json, '$.isObserved') IS NULL
         AND EXISTS (SELECT 1 FROM chat WHERE chat.id = json_extract(a.after_json, '$.sessionId')
           AND a.created_at >= chat.start AND a.created_at < chat.stop)
       ORDER BY a.created_at ASC, a.rowid ASC`
    )
    .all(JSON.stringify(chats))
  const files = new Map<string, ChatFile>()
  for (const row of rows) {
    const path = typeof row.path === 'string' ? row.path : ''
    const key = path.replace(/\\/g, '/').toLowerCase()
    files.delete(key)
    const isHandedOver = row.zone !== 'bot_workspace' || key.includes('/deliverables/')
    if (path && row.action === 'exec.file_write' && isHandedOver) {
      files.set(key, { path, at: Number(row.at), botId: typeof row.bot_id === 'string' ? row.bot_id : null })
    }
  }
  return [...files.values()]
}
