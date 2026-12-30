// Reading lists of delegations: by employee, batch or parent, and one whole batch.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { delegationRowToRecord } from './pelago-org-rows'

export function listDelegationRows(
  db: SyncDatabase,
  filter: {
    botId?: string
    batchId?: string
    parentDelegationId?: string
    activeOnly?: boolean
    limit?: number
  } = {}
): PelagoDelegationRecord[] {
  const clauses: string[] = []
  const params: (string | number)[] = []
  if (filter.botId) {
    clauses.push('(assignee_bot_id = ? OR issuer_bot_id = ?)')
    params.push(filter.botId, filter.botId)
  }
  if (filter.batchId) {
    clauses.push('batch_id = ?')
    params.push(filter.batchId)
  }
  if (filter.parentDelegationId) {
    clauses.push('parent_delegation_id = ?')
    params.push(filter.parentDelegationId)
  }
  if (filter.activeOnly) {
    clauses.push(
      "status IN ('assigned', 'in_progress', 'rejected', 'submitted', 'escalated', 'stalled', 'failed')"
    )
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const cap = Math.max(1, Math.min(200, filter.limit ?? 80))
  return db
    .prepare(`SELECT * FROM pelago_delegations ${where} ORDER BY updated_at DESC LIMIT ?`)
    .all(...params, cap)
    .map(delegationRowToRecord)
}

/** Uncapped batch query scoped strictly to one issuer + parent delegation so large batches never truncate. */
export function listBatchDelegationsRow(
  db: SyncDatabase,
  scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null }
): PelagoDelegationRecord[] {
  return db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE batch_id = ? AND issuer_bot_id IS ? AND parent_delegation_id IS ?
       ORDER BY created_at ASC`
    )
    .all(scope.batchId, scope.issuerBotId, scope.parentDelegationId)
    .map(delegationRowToRecord)
}
