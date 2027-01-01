// What belongs to a task, read from the company's database: everything handed on from it at every depth, its sheets and
// its audit records.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { taskReader } from './pelago-delegation-dealt-with'
import { auditRowToRecord, proposalRowToRecord } from './pelago-org-rows'

const MAX_MATTER_AUDITS = 2_000

/** All tasks below these, at every depth, the ones nearest to the top first. */
export function listTasksBelowRows(
  db: SyncDatabase,
  delegationIds: readonly string[]
): PelagoDelegationRecord[] {
  return db
    .prepare(
      `WITH RECURSIVE below(id, level) AS (
         SELECT value, 0 FROM json_each(?1)
         UNION
         SELECT d.delegation_id, below.level + 1 FROM pelago_delegations d
         JOIN below ON d.parent_delegation_id = below.id WHERE below.level < 64
       )
       SELECT d.*, MIN(below.level) AS level FROM below
       JOIN pelago_delegations d ON d.delegation_id = below.id
       WHERE below.level > 0 AND d.delegation_id NOT IN (SELECT value FROM json_each(?1))
       GROUP BY d.delegation_id ORDER BY level ASC, d.created_at ASC, d.rowid ASC`
    )
    .all(JSON.stringify(delegationIds))
    .map(taskReader(db))
}

/** Tasks handed out from these chats that hang below no task: a workflow step's, or one handed out after a report. */
export function listLooseTasksOfChatsRows(
  db: SyncDatabase,
  sessionIds: readonly string[],
  since: number
): PelagoDelegationRecord[] {
  return db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE parent_delegation_id IS NULL AND created_at >= ?2
         AND issuer_session_id IN (SELECT value FROM json_each(?1))
       ORDER BY created_at ASC, rowid ASC`
    )
    .all(JSON.stringify(sessionIds), since)
    .map(taskReader(db))
}

/** Stops that began and were not through when the app ended. */
export function listUnfinishedMatterStopRows(db: SyncDatabase): PelagoDelegationRecord[] {
  return db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE status IN ('canceled', 'accepted') AND result_json LIKE '%"matterStop"%"done":false%'
       ORDER BY settled_at ASC`
    )
    .all()
    .map(taskReader(db))
}

/** Chats of tasks that were stopped: nothing automatic starts there again, also after a restart. */
export function listStoppedTaskChatRows(
  db: SyncDatabase,
  since: number
): { sessionId: string; stoppedAt: number }[] {
  return db
    .prepare(
      `SELECT assignee_session_id AS id, MAX(settled_at) AS at FROM pelago_delegations d
       WHERE status = 'canceled' AND assignee_session_id IS NOT NULL AND settled_at >= ?
         AND NOT EXISTS (SELECT 1 FROM pelago_delegations n WHERE n.assignee_session_id = d.assignee_session_id
           AND n.status <> 'canceled')
       GROUP BY assignee_session_id`
    )
    .all(since)
    .map((row) => ({ sessionId: String(row.id), stoppedAt: Number(row.at) }))
}

export function listMatterAuditRows(
  db: SyncDatabase,
  delegationIds: readonly string[]
): PelagoGovernanceAuditRecord[] {
  return db
    .prepare(
      `SELECT * FROM pelago_governance_audit
       WHERE delegation_id IN (SELECT value FROM json_each(?1)) AND rolled_back_at IS NULL
         AND action IN ('exec.shell', 'exec.git_commit', 'exec.server', 'exec.browser_action', 'exec.mcp_tool',
           'exec.vault_proxy', 'exec.a2a_invoke')
       ORDER BY created_at ASC, rowid ASC LIMIT ${MAX_MATTER_AUDITS}`
    )
    .all(JSON.stringify(delegationIds))
    .map(auditRowToRecord)
}

/** Open sheets of these tasks, or asked from these chats. A workflow's own gates end with its run. */
export function listMatterSheetRows(
  db: SyncDatabase,
  delegationIds: readonly string[],
  sessionIds: readonly string[]
): PelagoGovernanceProposalRecord[] {
  return db
    .prepare(
      `SELECT * FROM pelago_governance_proposals
       WHERE status = 'pending' AND action <> 'pipeline.gate_approval'
         AND (delegation_id IN (SELECT value FROM json_each(?1))
           OR ((action LIKE 'exec.%' OR action = 'approval.matter_request') AND json_valid(payload_json)
             AND (json_extract(payload_json, '$.sessionId') IN (SELECT value FROM json_each(?2))
               OR json_extract(payload_json, '$.mainSessionId') IN (SELECT value FROM json_each(?2)))))
       ORDER BY created_at ASC`
    )
    .all(JSON.stringify(delegationIds), JSON.stringify(sessionIds))
    .map(proposalRowToRecord)
}
