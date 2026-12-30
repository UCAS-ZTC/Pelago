// SQLite DDL and row decoders for Pelago Governance Audit, Approval Proposals, and Delegations.
import type {
  PelagoDelegationNotifyPolicy,
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  parseDelegationReviewWatch,
  parseDelegationRevisionHistory
} from './pelago-delegation-review-queries'
import { parseDelegationExtraRowFields } from './pelago-delegation-shared-files-queries'
import type {
  PelagoGovernanceAction,
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord,
  PelagoProposalStatus
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoDelegationGrantScope } from '../../../shared/ztc-bots/pelago-org-schema'
import type SyncDatabase from '../../sqlite/sync-database'

const ORG_RETENTION_WINDOW_MS = 90 * 24 * 60 * 60 * 1_000
const MAX_RETAINED_AUDITS = 5_000
const PROTECTED_UNROLLED_AUDITS = 200
const MAX_RETAINED_SETTLED_PROPOSALS = 2_000
const MAX_RETAINED_SETTLED_DELEGATIONS = 2_000

export const PELAGO_ORG_SCHEMA = `
CREATE TABLE IF NOT EXISTS pelago_governance_audit (
  audit_id TEXT PRIMARY KEY,
  actor_kind TEXT NOT NULL,
  actor_bot_id TEXT,
  actor_bot_name TEXT,
  authorized_by_bot_id TEXT,
  delegation_id TEXT,
  action TEXT NOT NULL,
  target_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  reason TEXT,
  before_json TEXT,
  after_json TEXT,
  rolled_back_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pelago_audit_created ON pelago_governance_audit (created_at DESC);

CREATE TABLE IF NOT EXISTS pelago_governance_proposals (
  proposal_id TEXT PRIMARY KEY,
  actor_bot_id TEXT NOT NULL,
  actor_bot_name TEXT NOT NULL,
  authorized_by_bot_id TEXT,
  delegation_id TEXT,
  action TEXT NOT NULL,
  target_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  reason TEXT,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  decision_note TEXT,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  approver_bot_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_pelago_proposals_status ON pelago_governance_proposals (status, created_at DESC);

CREATE TABLE IF NOT EXISTS pelago_delegations (
  delegation_id TEXT PRIMARY KEY,
  batch_id TEXT,
  parent_delegation_id TEXT,
  issuer_bot_id TEXT,
  issuer_session_id TEXT,
  assignee_bot_id TEXT NOT NULL,
  assignee_session_id TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  acceptance_criteria TEXT,
  notify_policy TEXT NOT NULL DEFAULT 'each',
  grant_scopes_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'assigned',
  auto_captured INTEGER NOT NULL DEFAULT 0,
  depth INTEGER NOT NULL DEFAULT 1,
  revision_count INTEGER NOT NULL DEFAULT 0,
  max_revisions INTEGER NOT NULL DEFAULT 3,
  timeout_ms INTEGER NOT NULL DEFAULT 1800000,
  stall_notified_at INTEGER,
  summary TEXT,
  result_json TEXT,
  last_error TEXT,
  feedback TEXT,
  last_activity_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  settled_at INTEGER,
  batch_notified_at INTEGER,
  expected_count INTEGER,
  routing_json TEXT,
  revision_started_at INTEGER,
  revision_history_json TEXT,
  review_watch_json TEXT,
  shared_files_json TEXT,
  shared_files_cleaned_at INTEGER,
  interim_notified_revision INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pelago_del_session ON pelago_delegations (assignee_session_id, status);
CREATE INDEX IF NOT EXISTS idx_pelago_del_assignee ON pelago_delegations (assignee_bot_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_pelago_del_issuer ON pelago_delegations (issuer_bot_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_pelago_del_batch ON pelago_delegations (batch_id, status);
CREATE INDEX IF NOT EXISTS idx_pelago_del_parent ON pelago_delegations (parent_delegation_id, status);
CREATE INDEX IF NOT EXISTS idx_pelago_del_stall ON pelago_delegations (status, stall_notified_at, last_activity_at);
`

function optStr(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function optNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function parseScopes(raw: unknown): PelagoDelegationGrantScope[] {
  if (typeof raw !== 'string') { return [] }
  try {
    const parsed = JSON.parse(raw)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: written by PelagoOrgStore from validated scopes.
    return Array.isArray(parsed) ? (parsed as PelagoDelegationGrantScope[]) : []
  } catch { return [] }
}

export function auditRowToRecord(row: Record<string, unknown>): PelagoGovernanceAuditRecord {
  return {
    auditId: String(row.audit_id),
    actorKind: row.actor_kind === 'bot' ? 'bot' : 'owner',
    actorBotId: optStr(row.actor_bot_id),
    actorBotName: optStr(row.actor_bot_name),
    authorizedByBotId: optStr(row.authorized_by_bot_id),
    delegationId: optStr(row.delegation_id),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored from validated PelagoGovernanceAction.
    action: String(row.action) as PelagoGovernanceAction,
    targetId: String(row.target_id),
    summary: String(row.summary),
    reason: optStr(row.reason),
    beforeJson: optStr(row.before_json),
    afterJson: optStr(row.after_json),
    rolledBackAt: optNum(row.rolled_back_at),
    createdAt: Number(row.created_at)
  }
}

export function proposalRowToRecord(row: Record<string, unknown>): PelagoGovernanceProposalRecord {
  return {
    proposalId: String(row.proposal_id),
    actorBotId: String(row.actor_bot_id),
    actorBotName: String(row.actor_bot_name),
    authorizedByBotId: optStr(row.authorized_by_bot_id),
    delegationId: optStr(row.delegation_id),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored from validated PelagoGovernanceAction.
    action: String(row.action) as PelagoGovernanceAction,
    targetId: String(row.target_id),
    summary: String(row.summary),
    reason: optStr(row.reason),
    payloadJson: String(row.payload_json),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored from validated PelagoProposalStatus.
    status: String(row.status) as PelagoProposalStatus,
    approverBotId: optStr(row.approver_bot_id),
    decisionNote: optStr(row.decision_note),
    createdAt: Number(row.created_at),
    decidedAt: optNum(row.decided_at)
  }
}

function isRoutableTierVal(v: unknown): v is 'economy' | 'balanced' | 'frontier' {
  return v === 'economy' || v === 'balanced' || v === 'frontier'
}

const VALID_SPECIALTIES = new Set([
  'general', 'coding', 'debugging', 'reasoning', 'vision', 'long_context', 'writing', 'speed'
])

function parseRouting(raw: unknown): PelagoDelegationRecord['routing'] {
  if (typeof raw !== 'string' || !raw.trim()) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const obj = parsed as Record<string, unknown>
    if (
      (obj.taskKind !== 'delegation_code' && obj.taskKind !== 'delegation_general') ||
      typeof obj.agent !== 'string' ||
      !obj.agent.trim() ||
      typeof obj.routingSource !== 'string' ||
      !obj.routingSource.trim()
    ) {
      return null
    }
    const escalationCount =
      typeof obj.escalationCount === 'number' &&
      Number.isInteger(obj.escalationCount) &&
      obj.escalationCount >= 0
        ? Math.min(obj.escalationCount, 10)
        : undefined
    return {
      taskKind: obj.taskKind,
      ...(isRoutableTierVal(obj.requestedTier) ? { requestedTier: obj.requestedTier } : {}),
      ...(typeof obj.requestedSpecialty === 'string' && VALID_SPECIALTIES.has(obj.requestedSpecialty)
        ? { requestedSpecialty: obj.requestedSpecialty as never }
        : {}),
      ...(isRoutableTierVal(obj.tier) ? { tier: obj.tier } : {}),
      agent: obj.agent.slice(0, 64),
      ...(typeof obj.providerId === 'string' && obj.providerId.trim()
        ? { providerId: obj.providerId.slice(0, 128) }
        : {}),
      ...(typeof obj.model === 'string' && obj.model.trim()
        ? { model: obj.model.slice(0, 256) }
        : {}),
      routingSource: obj.routingSource.slice(0, 48),
      ...(typeof obj.routingReason === 'string' && obj.routingReason.trim()
        ? { routingReason: obj.routingReason.slice(0, 240) }
        : {}),
      ...(isRoutableTierVal(obj.escalatedFromTier)
        ? { escalatedFromTier: obj.escalatedFromTier }
        : {}),
      ...(escalationCount !== undefined ? { escalationCount } : {})
    }
  } catch {
    return null
  }
}

export function delegationRowToRecord(row: Record<string, unknown>): PelagoDelegationRecord {
  const revisionHistory = parseDelegationRevisionHistory(row.revision_history_json)
  const reviewWatch = parseDelegationReviewWatch(row.review_watch_json)
  return {
    delegationId: String(row.delegation_id),
    batchId: optStr(row.batch_id),
    expectedCount: optNum(row.expected_count),
    parentDelegationId: optStr(row.parent_delegation_id),
    issuerBotId: optStr(row.issuer_bot_id),
    issuerSessionId: optStr(row.issuer_session_id),
    assigneeBotId: String(row.assignee_bot_id),
    assigneeSessionId: optStr(row.assignee_session_id),
    title: String(row.title),
    body: String(row.body),
    acceptanceCriteria: optStr(row.acceptance_criteria),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored from validated notify policy.
    notifyPolicy: (row.notify_policy === 'fail_fast_cancel'
      ? 'fail_fast_cancel'
      : row.notify_policy === 'batch_all'
        ? 'batch_all'
        : 'each') as PelagoDelegationNotifyPolicy,
    grantScopes: parseScopes(row.grant_scopes_json),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored from validated PelagoDelegationStatus.
    status: String(row.status) as PelagoDelegationStatus,
    autoCaptured: Number(row.auto_captured) === 1,
    depth: Number(row.depth ?? 1),
    revisionCount: Number(row.revision_count ?? 0),
    maxRevisions: Number(row.max_revisions ?? 3),
    timeoutMs: Number(row.timeout_ms ?? 1_800_000),
    stallNotifiedAt: optNum(row.stall_notified_at),
    summary: optStr(row.summary),
    resultJson: optStr(row.result_json),
    lastError: optStr(row.last_error),
    feedback: optStr(row.feedback),
    routing: parseRouting(row.routing_json),
    ...(revisionHistory ? { revisionHistory } : {}),
    lastActivityAt: Number(row.last_activity_at),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    settledAt: optNum(row.settled_at),
    batchNotifiedAt: optNum(row.batch_notified_at),
    revisionStartedAt: optNum(row.revision_started_at),
    ...(reviewWatch ? { reviewWatch } : {}),
    ...parseDelegationExtraRowFields(row)
  }
}

export type PelagoOrgPruneResult = {
  auditsDeleted: number
  proposalsDeleted: number
  delegationsDeleted: number
}

/** Prunes old/excess governance audits, settled proposals, and settled delegations while protecting active & recent unrolled records. */
export function prunePelagoOrgRetentionRows(db: SyncDatabase, now = Date.now()): PelagoOrgPruneResult {
  const cutoff = now - ORG_RETENTION_WINDOW_MS
  const protectedAudits = `SELECT audit_id FROM pelago_governance_audit WHERE rolled_back_at IS NULL ORDER BY created_at DESC LIMIT ${PROTECTED_UNROLLED_AUDITS}`
  let auditsDeleted = Number(
    db.prepare(`DELETE FROM pelago_governance_audit WHERE created_at < ? AND audit_id NOT IN (${protectedAudits})`).run(cutoff).changes
  )
  const auditExcess = Number(db.prepare('SELECT COUNT(*) AS cnt FROM pelago_governance_audit').get()?.cnt ?? 0) - MAX_RETAINED_AUDITS
  if (auditExcess > 0) {
    auditsDeleted += Number(
      db.prepare(`DELETE FROM pelago_governance_audit WHERE audit_id IN (SELECT audit_id FROM pelago_governance_audit WHERE audit_id NOT IN (${protectedAudits}) ORDER BY created_at ASC LIMIT ?)`).run(auditExcess).changes
    )
  }

  let proposalsDeleted = Number(
    db.prepare("DELETE FROM pelago_governance_proposals WHERE status IN ('approved', 'rejected') AND COALESCE(decided_at, created_at) < ?").run(cutoff).changes
  )
  const proposalExcess =
    Number(db.prepare("SELECT COUNT(*) AS cnt FROM pelago_governance_proposals WHERE status IN ('approved', 'rejected')").get()?.cnt ?? 0) -
    MAX_RETAINED_SETTLED_PROPOSALS
  if (proposalExcess > 0) {
    proposalsDeleted += Number(
      db.prepare("DELETE FROM pelago_governance_proposals WHERE proposal_id IN (SELECT proposal_id FROM pelago_governance_proposals WHERE status IN ('approved', 'rejected') ORDER BY COALESCE(decided_at, created_at) ASC LIMIT ?)").run(proposalExcess).changes
    )
  }

  const openChildGuard =
    "NOT EXISTS (SELECT 1 FROM pelago_delegations c WHERE c.parent_delegation_id = pelago_delegations.delegation_id AND (c.settled_at IS NULL OR c.status NOT IN ('accepted', 'rejected', 'canceled', 'failed')))"
  let delegationsDeleted = Number(
    db.prepare(`DELETE FROM pelago_delegations WHERE status IN ('accepted', 'rejected', 'canceled', 'failed') AND settled_at IS NOT NULL AND settled_at < ? AND ${openChildGuard}`).run(cutoff).changes
  )
  const delExcess =
    Number(db.prepare("SELECT COUNT(*) AS cnt FROM pelago_delegations WHERE status IN ('accepted', 'rejected', 'canceled', 'failed') AND settled_at IS NOT NULL").get()?.cnt ?? 0) -
    MAX_RETAINED_SETTLED_DELEGATIONS
  if (delExcess > 0) {
    delegationsDeleted += Number(
      db.prepare(`DELETE FROM pelago_delegations WHERE delegation_id IN (SELECT delegation_id FROM pelago_delegations WHERE status IN ('accepted', 'rejected', 'canceled', 'failed') AND settled_at IS NOT NULL AND ${openChildGuard} ORDER BY settled_at ASC LIMIT ?)`).run(delExcess).changes
    )
  }
  return { auditsDeleted, proposalsDeleted, delegationsDeleted }
}
