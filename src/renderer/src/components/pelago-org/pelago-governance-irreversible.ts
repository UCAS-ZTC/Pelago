// Irreversibility classifiers for governance proposals and audit entries.
import { pelagoApprovalRequestKind } from '../../../../shared/ztc-bots/pelago-approval-request-kind'
import {
  isPelagoExecutionGovernanceAction,
  isPelagoIrreversibleGovernanceAction,
  type PelagoGovernanceAuditRecord,
  type PelagoGovernanceProposalRecord
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import { parseGovernanceJsonObject } from './pelago-governance-detail-format'

export function isGovernanceProposalIrreversible(
  proposal: Pick<PelagoGovernanceProposalRecord, 'action' | 'payloadJson'>
): boolean {
  if (!isPelagoExecutionGovernanceAction(proposal.action)) {
    return false
  }
  const kind = pelagoApprovalRequestKind(proposal)
  if (kind === 'external_read' || kind === 'external_write') {
    return false
  }
  if (isPelagoIrreversibleGovernanceAction(proposal.action)) {
    return true
  }
  const payload = parseGovernanceJsonObject(proposal.payloadJson)
  return payload?.irreversible === true
}

export function isAuditEntryIrreversible(entry: PelagoGovernanceAuditRecord): boolean {
  if (isPelagoIrreversibleGovernanceAction(entry.action)) {
    return true
  }
  const before = parseGovernanceJsonObject(entry.beforeJson)
  if (before?.irreversible === true) {
    return true
  }
  const after = parseGovernanceJsonObject(entry.afterJson)
  return (
    entry.beforeJson === null &&
    (after?.irreversible === true || isPelagoExecutionGovernanceAction(entry.action))
  )
}
