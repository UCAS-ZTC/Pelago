// Writing one governance audit record.
import { randomUUID } from 'node:crypto'
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { auditRowToRecord } from './pelago-org-rows'
import type { PelagoAuditAppendInput } from './pelago-org-store-types'

export function appendAuditRow(
  db: SyncDatabase,
  input: PelagoAuditAppendInput,
  now: number
): PelagoGovernanceAuditRecord {
  const auditId = `A-${randomUUID().replaceAll('-', '').slice(0, 16)}`
  db.prepare(
    'INSERT INTO pelago_governance_audit (audit_id, actor_kind, actor_bot_id, actor_bot_name, authorized_by_bot_id, delegation_id, action, target_id, summary, reason, before_json, after_json, rolled_back_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)'
  ).run(
    auditId, input.actorKind, input.actorBotId ?? null, input.actorBotName ?? null,
    input.authorizedByBotId ?? null, input.delegationId ?? null, input.action, input.targetId,
    input.summary, input.reason ?? null, input.beforeJson ?? null, input.afterJson ?? null, now
  )
  return auditRowToRecord(
    db.prepare('SELECT * FROM pelago_governance_audit WHERE audit_id = ?').get(auditId)!
  )
}
