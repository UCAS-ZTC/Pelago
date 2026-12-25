// SQLite store for Pelago Governance Audit, Approval Proposals, and Event-Driven Delegations.
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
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
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import SyncDatabase from '../../sqlite/sync-database'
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
import { PELAGO_ORG_SCHEMA, auditRowToRecord, proposalRowToRecord } from './pelago-org-rows'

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
  lastActivityAt: number
  settledAt: number | null
  revisionStartedAt: number | null
}>

export class PelagoOrgStore {
  private closed = false

  private constructor(private readonly db: SyncDatabase) {}

  static open(path: string): PelagoOrgStore {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true })
    }
    const db = new SyncDatabase(path)
    try {
      db.pragma('busy_timeout = 5000')
      db.pragma('journal_mode = WAL')
      db.exec(PELAGO_ORG_SCHEMA)
      db.exec(deptQ.PELAGO_DEPARTMENTS_SCHEMA)
      // Idempotent column migration for existing pelago-org.sqlite databases.
      const cols = db.prepare('PRAGMA table_info(pelago_delegations)').all() as { name?: string }[]
      if (!cols.some((col) => col.name === 'batch_notified_at')) {
        db.exec('ALTER TABLE pelago_delegations ADD COLUMN batch_notified_at INTEGER')
      }
      if (!cols.some((col) => col.name === 'revision_started_at')) {
        db.exec('ALTER TABLE pelago_delegations ADD COLUMN revision_started_at INTEGER')
      }
      if (!cols.some((col) => col.name === 'expected_count')) {
        db.exec('ALTER TABLE pelago_delegations ADD COLUMN expected_count INTEGER')
      }
      if (!cols.some((col) => col.name === 'routing_json')) {
        db.exec('ALTER TABLE pelago_delegations ADD COLUMN routing_json TEXT')
      }
      ensureDepartmentAndGroupMetaMigrations(db)
      if (path !== ':memory:') {
        hardenSqliteDatabaseFiles(path)
      }
      return new PelagoOrgStore(db)
    } catch (err) {
      try {
        db.close()
      } catch {
        // Ignore secondary close failure.
      }
      throw err
    }
  }

  dispose(): void {
    if (!this.closed) {
      this.closed = true
      this.db.close()
    }
  }

  shrinkMemory(): void {
    if (!this.db.isTransaction) {
      try {
        this.db.pragma('shrink_memory')
      } catch {
        // Best-effort release.
      }
    }
  }

  appendAudit(input: PelagoAuditAppendInput, now = Date.now()): PelagoGovernanceAuditRecord {
    const auditId = `A-${randomUUID().slice(0, 8)}`
    this.db
      .prepare(
        `INSERT INTO pelago_governance_audit (
           audit_id, actor_kind, actor_bot_id, actor_bot_name, authorized_by_bot_id, delegation_id,
           action, target_id, summary, reason, before_json, after_json, rolled_back_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(
        auditId,
        input.actorKind,
        input.actorBotId ?? null,
        input.actorBotName ?? null,
        input.authorizedByBotId ?? null,
        input.delegationId ?? null,
        input.action,
        input.targetId,
        input.summary,
        input.reason ?? null,
        input.beforeJson ?? null,
        input.afterJson ?? null,
        now
      )
    return this.getAudit(auditId)!
  }

  getAudit(auditId: string): PelagoGovernanceAuditRecord | null {
    const row = this.db
      .prepare('SELECT * FROM pelago_governance_audit WHERE audit_id = ?')
      .get(auditId)
    return row ? auditRowToRecord(row) : null
  }

  listAudits(limit = 50): PelagoGovernanceAuditRecord[] {
    return this.db
      .prepare('SELECT * FROM pelago_governance_audit ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(200, limit)))
      .map(auditRowToRecord)
  }

  markAuditRolledBack(auditId: string, now = Date.now()): PelagoGovernanceAuditRecord | null {
    const changed = this.db
      .prepare(
        'UPDATE pelago_governance_audit SET rolled_back_at = ? WHERE audit_id = ? AND rolled_back_at IS NULL'
      )
      .run(now, auditId)
    return changed.changes > 0 ? this.getAudit(auditId) : null
  }

  createProposal(
    input: PelagoProposalCreateInput,
    now = Date.now()
  ): PelagoGovernanceProposalRecord {
    const proposalId =
      typeof input.proposalId === 'string' && /^P-[a-zA-Z0-9_-]{6,32}$/.test(input.proposalId)
        ? input.proposalId
        : `P-${randomUUID().slice(0, 8)}`
    this.db
      .prepare(
        `INSERT INTO pelago_governance_proposals (
           proposal_id, actor_bot_id, actor_bot_name, authorized_by_bot_id, delegation_id,
           action, target_id, summary, reason, payload_json, status, decision_note, created_at, decided_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)`
      )
      .run(
        proposalId,
        input.actorBotId,
        input.actorBotName,
        input.authorizedByBotId ?? null,
        input.delegationId ?? null,
        input.action,
        input.targetId,
        input.summary,
        input.reason ?? null,
        input.payloadJson,
        now
      )
    return this.getProposal(proposalId)!
  }

  getProposal(proposalId: string): PelagoGovernanceProposalRecord | null {
    const row = this.db
      .prepare('SELECT * FROM pelago_governance_proposals WHERE proposal_id = ?')
      .get(proposalId)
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
    return changed.changes > 0 ? this.getProposal(proposalId) : null
  }

  revertProposalToPending(proposalId: string): PelagoGovernanceProposalRecord | null {
    const changed = this.db.prepare(
      `UPDATE pelago_governance_proposals SET status = 'pending', decision_note = NULL, decided_at = NULL WHERE proposal_id = ? AND status = 'approved'`
    ).run(proposalId)
    return changed.changes > 0 ? this.getProposal(proposalId) : null
  }

  createDelegation = (i: PelagoDelegationCreateInput, now = Date.now()) =>
    createDelegationRow(this.db, i, now)
  getDelegation = (id: string) => getDelegationRow(this.db, id)
  findActiveDelegationBySession = (id: string) => findActiveDelegationBySessionRow(this.db, id)
  findDelegationsForArtifact = (artifactId: string, sessionId?: string | null) =>
    findDelegationsForArtifactRow(this.db, artifactId, sessionId)
  updateDelegation = (
    id: string, patch: PelagoDelegationUpdatePatch, now = Date.now(), expected?: readonly PelagoDelegationStatus[]
  ) => updateDelegationRow(this.db, id, patch, now, expected)
  listDelegations = (
    filter: { botId?: string; batchId?: string; parentDelegationId?: string; activeOnly?: boolean; limit?: number } = {}
  ) => listDelegationRows(this.db, filter)
  listBatchDelegations = (scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null }) =>
    listBatchDelegationsRow(this.db, scope)
  claimBatchNotification = (scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null; now?: number }) =>
    claimBatchNotificationRow(this.db, scope)
  hasOpenChildDelegations = (parentId: string) => hasOpenChildDelegationsRow(this.db, parentId)
  hasSweepableDelegations = () => hasSweepableDelegationsRow(this.db)
  touchDelegationActivity = (id: string, now = Date.now()) =>
    touchDelegationActivityRow(this.db, id, now)
  applyStartupGrace = (now = Date.now()) => applyStartupGraceRow(this.db, now)
  listStallCandidates = (now = Date.now()) => listStallCandidateRows(this.db, now)
  listDepartments = (): PelagoDepartmentRecord[] => deptQ.listDepartmentRows(this.db)
  getDepartment = (id: string): PelagoDepartmentRecord | null => deptQ.getDepartmentRow(this.db, id)
  upsertDepartment = (input: deptQ.PelagoDepartmentUpsertRowInput, now = Date.now()) =>
    deptQ.upsertDepartmentRow(this.db, input, now)
  deleteDepartment = (id: string, now = Date.now()) => deptQ.deleteDepartmentRow(this.db, id, now)
  clearDepartmentHeadBot = (id: string, now = Date.now()) =>
    deptQ.clearDepartmentHeadBotRows(this.db, id, now)
  unlinkDepartmentGroup = (id: string, now = Date.now()) =>
    deptQ.unlinkDepartmentGroupRows(this.db, id, now)
  listGroupMeta = (): PelagoGroupMetaRecord[] => deptQ.listGroupMetaRows(this.db)
  getGroupMeta = (id: string): PelagoGroupMetaRecord | null => deptQ.getGroupMetaRow(this.db, id)
  upsertGroupMeta = (input: deptQ.PelagoGroupMetaUpsertRowInput, now = Date.now()) =>
    deptQ.upsertGroupMetaRow(this.db, input, now)
  upsertGroupMetaWithPurposePrecondition = (
    input: deptQ.PelagoGroupMetaUpsertRowInput, expectedPurposeSignature: string, now = Date.now()
  ) => deptQ.upsertGroupMetaWithPurposePreconditionRow(this.db, input, expectedPurposeSignature, now)
  deleteGroupMeta = (id: string): boolean => deptQ.deleteGroupMetaRow(this.db, id)
}
