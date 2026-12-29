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
import {
  findLatestDelegationBySessionRow,
  readBotDelegationChatStatesRow,
  type BotDelegationChatStates
} from './pelago-delegation-chat-states'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import * as deptQ from './pelago-department-queries'
import { ensureDepartmentAndGroupMetaMigrations } from './pelago-group-meta-queries'
import {
  PELAGO_ORG_SCHEMA,
  auditRowToRecord,
  delegationRowToRecord,
  prunePelagoOrgRetentionRows,
  type PelagoOrgPruneResult
} from './pelago-org-rows'
import {
  listSubmittedReviewCandidateRows,
  silenceOldSubmittedReviews
} from './pelago-delegation-review-queries'
import * as proposalQ from './pelago-proposal-queries'
import * as standingQ from './pelago-standing-permission-queries'

export const PELAGO_ORG_SCHEMA_VERSION = 5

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
  /** The manager who is asked; absent means the owner. */
  approverBotId?: string | null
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
  reviewWatchJson: string | null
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
      schemaVersion: PELAGO_ORG_SCHEMA_VERSION,
      migrate: (conn) => {
        conn.exec(PELAGO_ORG_SCHEMA)
        conn.exec(deptQ.PELAGO_DEPARTMENTS_SCHEMA)
        const migrations: readonly [string, string][] = [
          ['batch_notified_at', 'ALTER TABLE pelago_delegations ADD COLUMN batch_notified_at INTEGER'],
          ['revision_started_at', 'ALTER TABLE pelago_delegations ADD COLUMN revision_started_at INTEGER'],
          ['expected_count', 'ALTER TABLE pelago_delegations ADD COLUMN expected_count INTEGER'],
          ['routing_json', 'ALTER TABLE pelago_delegations ADD COLUMN routing_json TEXT'],
          ['revision_history_json', 'ALTER TABLE pelago_delegations ADD COLUMN revision_history_json TEXT'],
          ['review_watch_json', 'ALTER TABLE pelago_delegations ADD COLUMN review_watch_json TEXT']
        ]
        const knewReviewReminders = hasTableColumn(conn, 'pelago_delegations', 'review_watch_json')
        for (const [col, sql] of migrations) {
          if (!hasTableColumn(conn, 'pelago_delegations', col)) {
            conn.exec(sql)
          }
        }
        if (!knewReviewReminders) {
          silenceOldSubmittedReviews(conn)
        }
        proposalQ.ensureProposalMigrations(conn)
        ensureDepartmentAndGroupMetaMigrations(conn)
        standingQ.ensureStandingPermissionMigrations(conn)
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

  /** The latest file changes one employee made, newest first. */
  listFileAuditsBy(botId: string, limit = 50): PelagoGovernanceAuditRecord[] {
    return this.db.prepare("SELECT * FROM pelago_governance_audit WHERE actor_bot_id = ? AND after_json LIKE '{\"kind\":\"exec_file_after\"%' ORDER BY created_at DESC LIMIT ?").all(botId, Math.max(1, Math.min(200, limit))).map(auditRowToRecord)
  }

  markAuditRolledBack(auditId: string, now = Date.now()): PelagoGovernanceAuditRecord | null {
    const changed = this.db.prepare('UPDATE pelago_governance_audit SET rolled_back_at = ? WHERE audit_id = ? AND rolled_back_at IS NULL').run(now, auditId)
    return changed.changes > 0 ? this.getAudit(auditId) : null
  }

  createProposal(input: PelagoProposalCreateInput, now = Date.now()): PelagoGovernanceProposalRecord {
    const created = proposalQ.createProposalRow(this.db, input, now)
    this.maybePruneRetention(now)
    return created
  }
  getProposal = (proposalId: string) => proposalQ.getProposalRow(this.db, proposalId)
  listPendingPipelineProposals = () => proposalQ.listPendingPipelineProposalRows(this.db)
  listProposals = (status?: PelagoProposalStatus, limit = 50) => proposalQ.listProposalRows(this.db, status, limit)
  listMemoryProposals = (since: number) => proposalQ.listMemoryProposalRows(this.db, since)
  listOwnerProposals = (limit = 50) => proposalQ.listOwnerProposalRows(this.db, limit)
  listManagerProposals = () => proposalQ.listManagerProposalRows(this.db)
  passProposalOn = (input: { proposalId: string; from: string; to: string | null; note: string | null }) =>
    proposalQ.passProposalOnRow(this.db, input)

  decideProposal(
    proposalId: string, decision: proposalQ.ProposalDecision, note?: string | null, now = Date.now(),
    extra?: proposalQ.ProposalDecisionExtra
  ): PelagoGovernanceProposalRecord | null {
    const updated = proposalQ.decideProposalRow(this.db, proposalId, decision, note ?? null, now, extra)
    if (updated) { this.maybePruneRetention(now) }
    return updated
  }

  /** Atomically verifies status + optional ScreenAskID and commits the proposal decision inside one WAL transaction. */
  decideProposalWithScreenAskId(
    proposalId: string, decision: proposalQ.ProposalDecision, note?: string | null,
    expectedScreenAskId?: string, now = Date.now(), extra?: proposalQ.ProposalDecisionExtra
  ): proposalQ.ProposalScreenDecision {
    return runInWalTransaction(this.db, () => {
      const res = proposalQ.decideProposalWithScreenAskIdRow(this.db, proposalId, decision, note ?? null, expectedScreenAskId, now, extra)
      if (res.ok) { this.maybePruneRetention(now) }
      return res
    })
  }

  revertProposalToPending = (proposalId: string, before?: proposalQ.ProposalDecisionExtra) =>
    proposalQ.revertProposalToPendingRow(this.db, proposalId, before)

  createDelegation = (i: PelagoDelegationCreateInput, now = Date.now()) => { const created = createDelegationRow(this.db, i, now); this.maybePruneRetention(now); return created }
  getDelegation = (id: string) => getDelegationRow(this.db, id)
  findActiveDelegationBySession = (id: string) => findActiveDelegationBySessionRow(this.db, id)
  findLatestDelegationBySession = (id: string) => findLatestDelegationBySessionRow(this.db, id)
  findDelegationsForArtifact = (artifactId: string, sessionId?: string | null) => findDelegationsForArtifactRow(this.db, artifactId, sessionId)
  updateDelegation = (id: string, patch: PelagoDelegationUpdatePatch, now = Date.now(), expected?: readonly PelagoDelegationStatus[]) => {
    const updated = updateDelegationRow(this.db, id, patch, now, expected)
    if (updated && updated.settledAt !== null) { this.maybePruneRetention(now) }
    return updated
  }
  listDelegations = (filter: { botId?: string; batchId?: string; parentDelegationId?: string; activeOnly?: boolean; limit?: number } = {}) => listDelegationRows(this.db, filter)
  readBotDelegationChatStates = (botId: string): BotDelegationChatStates => readBotDelegationChatStatesRow(this.db, botId)
  listBatchDelegations = (scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null }) => listBatchDelegationsRow(this.db, scope)
  claimBatchNotification = (scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null; now?: number }) => claimBatchNotificationRow(this.db, scope)
  hasOpenChildDelegations = (parentId: string) => hasOpenChildDelegationsRow(this.db, parentId)
  hasSweepableDelegations = () => hasSweepableDelegationsRow(this.db)
  touchDelegationActivity = (id: string, now = Date.now()) => touchDelegationActivityRow(this.db, id, now)
  applyStartupGrace = (now = Date.now()) => applyStartupGraceRow(this.db, now)
  listStallCandidates = (now = Date.now()) => listStallCandidateRows(this.db, now)
  listSubmittedReviewCandidates = () => listSubmittedReviewCandidateRows(this.db, delegationRowToRecord)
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
  listStandingPermissions = () => standingQ.listStandingPermissionRows(this.db)
  getStandingPermission = (id: string) => standingQ.getStandingPermissionRow(this.db, id)
  upsertStandingPermission = (input: standingQ.StandingPermissionUpsertInput, now = Date.now()) =>
    standingQ.upsertStandingPermissionRow(this.db, input, now)
  deleteStandingPermission = (id: string): boolean => standingQ.deleteStandingPermissionRow(this.db, id)
  deleteStandingPermissionsForBot = (botId: string): number => standingQ.deleteStandingPermissionsForBotRows(this.db, botId)
  deleteStandingPermissionsForServer = (serverId: string): number => standingQ.deleteStandingPermissionsForServerRows(this.db, serverId)
  recordStandingPermissionUsesBatch = (updates: readonly standingQ.StandingPermissionUseDelta[]): number =>
    standingQ.recordStandingPermissionUsesBatch(this.db, updates)
}
