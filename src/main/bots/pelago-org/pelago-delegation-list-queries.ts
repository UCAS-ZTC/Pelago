// Reading lists of delegations: by employee, batch or parent, and one whole batch.
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { delegationRowToRecord } from './pelago-org-rows'

export type DelegationListFilter = {
  botId?: string
  batchId?: string
  parentDelegationId?: string
  /** Everything not finished, also what was handed in or got stuck. */
  activeOnly?: boolean
  /** Only these; such a list may be longer than others, so that it is complete. */
  statuses?: readonly PelagoDelegationStatus[]
  limit?: number
}

const MAX_ROWS = 200
const MAX_ROWS_BY_STATUS = 1_000

export function listDelegationRows(
  db: SyncDatabase,
  filter: DelegationListFilter = {}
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
  if (filter.statuses) {
    clauses.push(`status IN (${filter.statuses.map(() => '?').join(', ')})`)
    params.push(...filter.statuses)
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const most = filter.statuses ? MAX_ROWS_BY_STATUS : MAX_ROWS
  const cap = Math.max(1, Math.min(most, filter.limit ?? 80))
  // One batch reads in the order it was handed out, also when its tasks were made within one millisecond.
  const order = filter.batchId ? 'created_at ASC, rowid ASC' : 'updated_at DESC'
  return db
    .prepare(`SELECT * FROM pelago_delegations ${where} ORDER BY ${order} LIMIT ?`)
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
       ORDER BY created_at ASC, rowid ASC`
    )
    .all(scope.batchId, scope.issuerBotId, scope.parentDelegationId)
    .map(delegationRowToRecord)
}
