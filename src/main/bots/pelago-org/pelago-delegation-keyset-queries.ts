// Keyset-paginated delegation query sorted by (created_at DESC, delegation_id DESC) for unified run history.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { delegationRowToRecord } from './pelago-org-rows'

export type PelagoDelegationsKeysetFilter = {
  sinceMs?: number
  untilMs?: number
  beforeTime?: number
  beforeId?: string
  botId?: string
  limit?: number
}

export function listDelegationsKeysetRows(
  db: SyncDatabase,
  filter: PelagoDelegationsKeysetFilter = {}
): PelagoDelegationRecord[] {
  const clauses: string[] = []
  const params: (string | number)[] = []
  if (typeof filter.sinceMs === 'number') {
    clauses.push('created_at >= ?')
    params.push(filter.sinceMs)
  }
  if (typeof filter.untilMs === 'number') {
    clauses.push('created_at <= ?')
    params.push(filter.untilMs)
  }
  if (filter.botId) {
    clauses.push('(assignee_bot_id = ? OR issuer_bot_id = ?)')
    params.push(filter.botId, filter.botId)
  }
  if (typeof filter.beforeTime === 'number' && typeof filter.beforeId === 'string') {
    clauses.push('(created_at < ? OR (created_at = ? AND delegation_id < ?))')
    params.push(filter.beforeTime, filter.beforeTime, filter.beforeId)
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const limit = Math.max(1, Math.min(500, filter.limit ?? 100))
  return db
    .prepare(
      `SELECT * FROM pelago_delegations ${where}
       ORDER BY created_at DESC, delegation_id DESC
       LIMIT ?`
    )
    .all(...params, limit)
    .map(delegationRowToRecord)
}
