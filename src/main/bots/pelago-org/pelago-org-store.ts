// SQLite store for Pelago Governance Audit, Approval Proposals, and Event-Driven Delegations.
import { randomUUID } from 'node:crypto'
import type {
  PelagoDelegationNotifyPolicy,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoGovernanceAction,
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord,
  PelagoProposalStatus
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoDelegationGrantScope } from '../../../shared/ztc-bots/pelago-org-schema'
import {
  hasTableColumn,
  openWalDatabase,
  runInWalTransaction,
  shrinkAndReclaimIdleWalDatabase
} from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  applyStartupGraceRow,
  claimBatchNotificationRow,
  createDelegationRow,
  findActiveDelegationBySessionRow,
  findDelegationsForArtifactRow,
  getDelegationRow,
  hasOpenChildDelegationsRow,
  hasSweepableDelegationsRow,
  listBatchDelegationsRow,
  listDelegationRows,
  listStallCandidateRows,
  touchDelegationActivityRow,
  updateDelegationRow
} from './pelago-delegation-queries'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import * as deptQ from './pelago-department-queries'
import { ensureDepartmentAndGroupMetaMigrations } from './pelago-group-meta-queries'
import {
  PELAGO_ORG_SCHEMA,
  auditRowToRecord,
  proposalRowToRecord,
  prunePelagoOrgRetentionRows,
  type PelagoOrgPruneResult
} from './pelago-org-rows'
import { computeScreenAskIdForProposal } from '../../../shared/approvals/screen-ask-id'

const ORG_PRUNE_EVERY_WRITES = 100
const ORG_PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1_000

export type PelagoAuditAppendInput = {
  actorKind: 'owner' | 'bot'
  actorBotId?: string | null
  actorBotName?: string | null
  authorizedByBotId?: string | null
  delegationId?: string | null
  action: PelagoGovernanceAction
  targetId: string
  summary: string
  reason?: string | null
  beforeJson?: string | null
  afterJson?: string | null
}

export type PelagoProposalCreateInput = {
  proposalId?: string
  actorBotId: string
  actorBotName: string
  authorizedByBotId?: string | null
  delegationId?: string | null
  action: PelagoGovernanceAction
  targetId: string
  summary: string
  reason?: string | null
  payloadJson: string
}

export type PelagoDelegationCreateInput = {
  batchId?: string | null
  expectedCount?: number | null
  parentDelegationId?: string | null
  issuerBotId?: string | null
  issuerSessionId?: string | null
  assigneeBotId: string
  assigneeSessionId?: string | null
  title: string
  body: string
  acceptanceCriteria?: string | null
  notifyPolicy?: PelagoDelegationNotifyPolicy
  grantScopes?: readonly PelagoDelegationGrantScope[]
  depth?: number
  maxRevisions?: number
  timeoutMs?: number
  routingJson?: string | null
}

export type PelagoDelegationUpdatePatch = Partial<{
  assigneeSessionId: string | null
  status: PelagoDelegationStatus
  autoCaptured: boolean
  revisionCount: number
  stallNotifiedAt: number | null
  summary: string | null
  resultJson: string | null
  lastError: string | null
  feedback: string | null
  routingJson: string | null
  revisionHistoryJson: string | null
  lastActivityAt: number
  settledAt: number | null
  revisionStartedAt: number | null
}>

export class PelagoOrgStore {
  private closed = false
  private writesSincePrune = 0
  private lastPrunedAt = 0

  private constructor(private readonly db: SyncDatabase) {}

  static open(path: string): PelagoOrgStore {
    const db = openWalDatabase({
      path,
      schemaVersion: 2,
      migrate: (conn) => {
        conn.exec(PELAGO_ORG_SCHEMA)
        conn.exec(deptQ.PELAGO_DEPARTMENTS_SCHEMA)
        const migrations: readonly [string, string][] = [
          ['batch_notified_at', 'ALTER TABLE pelago_delegations ADD COLUMN batch_notified_at INTEGER'],
          ['revision_started_at', 'ALTER TABLE pelago_delegations ADD COLUMN revision_started_at INTEGER'],
          ['expected_count', 'ALTER TABLE pelago_delegations ADD COLUMN expected_count INTEGER'],
          ['routing_json', 'ALTER TABLE pelago_delegations ADD COLUMN routing_json TEXT'],
          ['revision_history_json', 'ALTER TABLE pelago_delegations ADD COLUMN revision_history_json TEXT']
        ]
        for (const [col, sql] of migrations) {
          if (!hasTableColumn(conn, 'pelago_delegations', col)) {
            conn.exec(sql)
          }
        }
        ensureDepartmentAndGroupMetaMigrations(conn)
      }
    })
    return new PelagoOrgStore(db)
  }

  private maybePruneRetention(now: number): void {
    this.writesSincePrune += 1
    const intervalElapsed = this.lastPrunedAt > 0 && now - this.lastPrunedAt >= ORG_PRUNE_INTERVAL_MS
    if (this.writesSincePrune < ORG_PRUNE_EVERY_WRITES && !intervalElapsed) {
      return
    }
    this.pruneRetention(now)
  }

  pruneRetention(now = Date.now()): PelagoOrgPruneResult {
    this.writesSincePrune = 0
    this.lastPrunedAt = now
    return runInWalTransaction(this.db, () => prunePelagoOrgRetentionRows(this.db, now))
  }

  dispose(): void { if (!this.closed) { this.closed = true; this.db.close() } }
  shrinkMemory(): void { shrinkAndReclaimIdleWalDatabase(this.db) }

  appendAudit(input: PelagoAuditAppendInput, now = Date.now()): PelagoGovernanceAuditRecord {
    const auditId = `A-${randomUUID().replaceAll('-', '').slice(0, 16)}`
    this.db.prepare(
      'INSERT INTO pelago_governance_audit (audit_id, actor_kind, actor_bot_id, actor_bot_name, authorized_by_bot_id, delegation_id, action, target_id, summary, reason, before_json, after_json, rolled_back_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)'
    ).run(
      auditId, input.actorKind, input.actorBotId ?? null, input.actorBotName ?? null,
      input.authorizedByBotId ?? null, input.delegationId ?? null, input.action, input.targetId,
      input.summary, input.reason ?? null, input.beforeJson ?? null, input.afterJson ?? null, now
    )
    const created = this.getAudit(auditId)!
    this.maybePruneRetention(now)
    return created
  }

  getAudit(auditId: string): PelagoGovernanceAuditRecord | null {
    const row = this.db.prepare('SELECT * FROM pelago_governance_audit WHERE audit_id = ?').get(auditId)
    return row ? auditRowToRecord(row) : null
  }

  listAudits(limit = 50): PelagoGovernanceAuditRecord[] {
    return this.db.prepare('SELECT * FROM pelago_governance_audit ORDER BY created_at DESC LIMIT ?').all(Math.max(1, Math.min(200, limit))).map(auditRowToRecord)
  }

  markAuditRolledBack(auditId: string, now = Date.now()): PelagoGovernanceAuditRecord | null {
    const changed = this.db.prepare('UPDATE pelago_governance_audit SET rolled_back_at = ? WHERE audit_id = ? AND rolled_back_at IS NULL').run(now, auditId)
    return changed.changes > 0 ? this.getAudit(auditId) : null
  }

  createProposal(input: PelagoProposalCreateInput, now = Date.now()): PelagoGovernanceProposalRecord {
    const proposalId =
      typeof input.proposalId === 'string' && /^P-[a-zA-Z0-9_-]{6,32}$/.test(input.proposalId)
        ? input.proposalId
        : `P-${randomUUID().replaceAll('-', '').slice(0, 16)}`
    this.db.prepare(
      "INSERT INTO pelago_governance_proposals (proposal_id, actor_bot_id, actor_bot_name, authorized_by_bot_id, delegation_id, action, target_id, summary, reason, payload_json, status, decision_note, created_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)"
    ).run(
      proposalId, input.actorBotId, input.actorBotName, input.authorizedByBotId ?? null,
      input.delegationId ?? null, input.action, input.targetId, input.summary,
      input.reason ?? null, input.payloadJson, now
    )
    const created = this.getProposal(proposalId)!
    this.maybePruneRetention(now)
    return created
  }

  getProposal(proposalId: string): PelagoGovernanceProposalRecord | null {
    const row = this.db.prepare('SELECT * FROM pelago_governance_proposals WHERE proposal_id = ?').get(proposalId)
    return row ? proposalRowToRecord(row) : null
  }

  listPendingPipelineProposals(): PelagoGovernanceProposalRecord[] {
    const sql = "SELECT * FROM pelago_governance_proposals WHERE status = 'pending' AND action = 'pipeline.gate_approval'"
    return this.db.prepare(sql).all().map(proposalRowToRecord)
  }

  listProposals(status?: PelagoProposalStatus, limit = 50): PelagoGovernanceProposalRecord[] {
    const cap = Math.max(1, Math.min(200, limit))
    const rows = status
      ? this.db.prepare('SELECT * FROM pelago_governance_proposals WHERE status = ? ORDER BY created_at DESC LIMIT ?').all(status, cap)
      : this.db.prepare('SELECT * FROM pelago_governance_proposals ORDER BY created_at DESC LIMIT ?').all(cap)
    return rows.map(proposalRowToRecord)
  }

  decideProposal(
    proposalId: string, decision: 'approved' | 'rejected', note?: string | null, now = Date.now()
  ): PelagoGovernanceProposalRecord | null {
    const changed = this.db.prepare(
      `UPDATE pelago_governance_proposals SET status = ?, decision_note = ?, decided_at = ? WHERE proposal_id = ? AND status = 'pending'`
    ).run(decision, note ?? null, now, proposalId)
    if (changed.changes <= 0) { return null }
    const updated = this.getProposal(proposalId)
    this.maybePruneRetention(now)
    return updated
  }

  /** Atomically verifies status + optional ScreenAskID and commits the proposal decision inside one WAL transaction. */
  decideProposalWithScreenAskId(
    proposalId: string, decision: 'approved' | 'rejected', note?: string | null,
    expectedScreenAskId?: string, now = Date.now()
  ):
    | { ok: true; proposal: PelagoGovernanceProposalRecord }
    | { ok: false; code: 'not_found' | 'already_decided' | 'screen_ask_conflict'; existingStatus?: string; actualScreenAskId?: string | null } {
    return runInWalTransaction(this.db, () => {
      const existing = this.getProposal(proposalId)
      const expectHash = expectedScreenAskId !== undefined
      if (!existing) {
        return expectHash ? { ok: false, code: 'screen_ask_conflict', actualScreenAskId: null } : { ok: false, code: 'not_found' }
      }
      if (existing.status !== 'pending') {
        return expectHash
          ? { ok: false, code: 'screen_ask_conflict', existingStatus: existing.status, actualScreenAskId: null }
          : { ok: false, code: 'already_decided', existingStatus: existing.status }
      }
      if (expectHash) {
        const actualScreenAskId = computeScreenAskIdForProposal(existing)
        if (expectedScreenAskId.trim() !== actualScreenAskId) { return { ok: false, code: 'screen_ask_conflict', actualScreenAskId } }
      }
      const changed = this.db.prepare(
        `UPDATE pelago_governance_proposals SET status = ?, decision_note = ?, decided_at = ? WHERE proposal_id = ? AND status = 'pending'`
      ).run(decision, note ?? null, now, proposalId)
      if (changed.changes <= 0) {
        return expectHash ? { ok: false, code: 'screen_ask_conflict', actualScreenAskId: null } : { ok: false, code: 'already_decided' }
      }
      const updated = this.getProposal(proposalId)!
      this.maybePruneRetention(now)
      return { ok: true, proposal: updated }
    })
  }

  revertProposalToPending(proposalId: string): PelagoGovernanceProposalRecord | null {
    const changed = this.db.prepare(
      `UPDATE pelago_governance_proposals SET status = 'pending', decision_note = NULL, decided_at = NULL WHERE proposal_id = ? AND status = 'approved'`
    ).run(proposalId)
    return changed.changes > 0 ? this.getProposal(proposalId) : null
  }

  createDelegation = (i: PelagoDelegationCreateInput, now = Date.now()) => { const created = createDelegationRow(this.db, i, now); this.maybePruneRetention(now); return created }
  getDelegation = (id: string) => getDelegationRow(this.db, id)
  findActiveDelegationBySession = (id: string) => findActiveDelegationBySessionRow(this.db, id)
  findDelegationsForArtifact = (artifactId: string, sessionId?: string | null) => findDelegationsForArtifactRow(this.db, artifactId, sessionId)
  updateDelegation = (id: string, patch: PelagoDelegationUpdatePatch, now = Date.now(), expected?: readonly PelagoDelegationStatus[]) => {
    const updated = updateDelegationRow(this.db, id, patch, now, expected)
    if (updated && updated.settledAt !== null) { this.maybePruneRetention(now) }
    return updated
  }
  listDelegations = (filter: { botId?: string; batchId?: string; parentDelegationId?: string; activeOnly?: boolean; limit?: number } = {}) => listDelegationRows(this.db, filter)
  listBatchDelegations = (scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null }) => listBatchDelegationsRow(this.db, scope)
  claimBatchNotification = (scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null; now?: number }) => claimBatchNotificationRow(this.db, scope)
  hasOpenChildDelegations = (parentId: string) => hasOpenChildDelegationsRow(this.db, parentId)
  hasSweepableDelegations = () => hasSweepableDelegationsRow(this.db)
  touchDelegationActivity = (id: string, now = Date.now()) => touchDelegationActivityRow(this.db, id, now)
  applyStartupGrace = (now = Date.now()) => applyStartupGraceRow(this.db, now)
  listStallCandidates = (now = Date.now()) => listStallCandidateRows(this.db, now)
  listDepartments = (): PelagoDepartmentRecord[] => deptQ.listDepartmentRows(this.db)
  getDepartment = (id: string): PelagoDepartmentRecord | null => deptQ.getDepartmentRow(this.db, id)
  upsertDepartment = (input: deptQ.PelagoDepartmentUpsertRowInput, now = Date.now()) => deptQ.upsertDepartmentRow(this.db, input, now)
  deleteDepartment = (id: string, now = Date.now()) => deptQ.deleteDepartmentRow(this.db, id, now)
  clearDepartmentHeadBot = (id: string, now = Date.now()) => deptQ.clearDepartmentHeadBotRows(this.db, id, now)
  unlinkDepartmentGroup = (id: string, now = Date.now()) => deptQ.unlinkDepartmentGroupRows(this.db, id, now)
  listGroupMeta = (): PelagoGroupMetaRecord[] => deptQ.listGroupMetaRows(this.db)
  getGroupMeta = (id: string): PelagoGroupMetaRecord | null => deptQ.getGroupMetaRow(this.db, id)
  upsertGroupMeta = (input: deptQ.PelagoGroupMetaUpsertRowInput, now = Date.now()) => deptQ.upsertGroupMetaRow(this.db, input, now)
  upsertGroupMetaWithPurposePrecondition = (input: deptQ.PelagoGroupMetaUpsertRowInput, expectedPurposeSignature: string, now = Date.now()) =>
    deptQ.upsertGroupMetaWithPurposePreconditionRow(this.db, input, expectedPurposeSignature, now)
  deleteGroupMeta = (id: string): boolean => deptQ.deleteGroupMetaRow(this.db, id)
}
