// Row queries of the approval requests in PelagoOrgStore.
import { randomUUID } from 'node:crypto'
import { computeScreenAskIdForProposal } from '../../../shared/approvals/screen-ask-id'
import type {
  PelagoGovernanceProposalRecord,
  PelagoProposalStatus
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { MAX_OWNER_PROPOSALS } from '../../../shared/ztc-bots/pelago-owner-waiting-contract'
import { hasTableColumn } from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'
import { proposalRowToRecord } from './pelago-org-rows'
import type { PelagoProposalCreateInput } from './pelago-org-store'

export type ProposalDecision = 'approved' | 'rejected'

/** What an answer writes besides itself. */
export type ProposalDecisionExtra = {
  /** The manager who answered; absent means the owner did. */
  approverBotId?: string | null
  /** The request as it was approved, when some of it was taken out. */
  payloadJson?: string
}

export type ProposalScreenDecision =
  | { ok: true; proposal: PelagoGovernanceProposalRecord }
  | {
      ok: false
      code: 'not_found' | 'already_decided' | 'screen_ask_conflict'
      existingStatus?: string
      actualScreenAskId?: string | null
    }

/** v3: `approver_bot_id`. */
export function ensureProposalMigrations(db: SyncDatabase): void {
  if (!hasTableColumn(db, 'pelago_governance_proposals', 'approver_bot_id')) {
    db.exec('ALTER TABLE pelago_governance_proposals ADD COLUMN approver_bot_id TEXT')
  }
}

export function getProposalRow(
  db: SyncDatabase,
  proposalId: string
): PelagoGovernanceProposalRecord | null {
  const row = db
    .prepare('SELECT * FROM pelago_governance_proposals WHERE proposal_id = ?')
    .get(proposalId)
  return row ? proposalRowToRecord(row) : null
}

export function createProposalRow(
  db: SyncDatabase,
  input: PelagoProposalCreateInput,
  now: number
): PelagoGovernanceProposalRecord {
  const proposalId =
    typeof input.proposalId === 'string' && /^P-[a-zA-Z0-9_-]{6,32}$/.test(input.proposalId)
      ? input.proposalId
      : `P-${randomUUID().replaceAll('-', '').slice(0, 16)}`
  db.prepare(
    "INSERT INTO pelago_governance_proposals (proposal_id, actor_bot_id, actor_bot_name, authorized_by_bot_id, delegation_id, action, target_id, summary, reason, payload_json, status, decision_note, created_at, decided_at, approver_bot_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL, ?)"
  ).run(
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
    now,
    input.approverBotId ?? null
  )
  return getProposalRow(db, proposalId)!
}

export function listPendingPipelineProposalRows(
  db: SyncDatabase
): PelagoGovernanceProposalRecord[] {
  return db
    .prepare(
      "SELECT * FROM pelago_governance_proposals WHERE status = 'pending' AND action = 'pipeline.gate_approval'"
    )
    .all()
    .map(proposalRowToRecord)
}

export function listProposalRows(
  db: SyncDatabase,
  status: PelagoProposalStatus | undefined,
  limit: number
): PelagoGovernanceProposalRecord[] {
  const cap = Math.max(1, Math.min(200, limit))
  const rows = status
    ? db
        .prepare(
          'SELECT * FROM pelago_governance_proposals WHERE status = ? ORDER BY created_at DESC LIMIT ?'
        )
        .all(status, cap)
    : db
        .prepare('SELECT * FROM pelago_governance_proposals ORDER BY created_at DESC LIMIT ?')
        .all(cap)
  return rows.map(proposalRowToRecord)
}

/** Memory requests that still wait or were answered after `since`; other requests never crowd them out. */
export function listMemoryProposalRows(
  db: SyncDatabase,
  since: number
): PelagoGovernanceProposalRecord[] {
  return db
    .prepare(
      "SELECT * FROM pelago_governance_proposals WHERE action IN ('shared_memory.edit', 'department.memory.set') AND (status = 'pending' OR COALESCE(decided_at, created_at) >= ?) ORDER BY created_at DESC LIMIT 1000"
    )
    .all(since)
    .map(proposalRowToRecord)
}

/** The requests that wait for the owner; a manager's are left out before the limit counts. */
export function listOwnerProposalRows(
  db: SyncDatabase,
  limit: number
): PelagoGovernanceProposalRecord[] {
  return db
    .prepare(
      "SELECT * FROM pelago_governance_proposals WHERE status = 'pending' AND approver_bot_id IS NULL ORDER BY created_at DESC LIMIT ?"
    )
    .all(Math.max(1, Math.min(MAX_OWNER_PROPOSALS, limit)))
    .map(proposalRowToRecord)
}

export function listManagerProposalRows(db: SyncDatabase): PelagoGovernanceProposalRecord[] {
  return db
    .prepare(
      "SELECT * FROM pelago_governance_proposals WHERE status = 'pending' AND approver_bot_id IS NOT NULL ORDER BY created_at DESC LIMIT 200"
    )
    .all()
    .map(proposalRowToRecord)
}

/** Approved external-read proposals for one chat session (persisted across restarts without a new table). */
export function listApprovedExternalReadProposalRows(
  db: SyncDatabase,
  sessionId: string
): PelagoGovernanceProposalRecord[] {
  const escaped = sessionId.replace(/[\\%_]/g, '\\$&')
  const sessionPattern = `%"${escaped}"%`
  return db
    .prepare(
      `SELECT * FROM pelago_governance_proposals
       WHERE status = 'approved'
         AND payload_json LIKE '%"externalReadGrant"%'
         AND payload_json LIKE ? ESCAPE '\\'
       ORDER BY COALESCE(decided_at, created_at) DESC
       LIMIT 100`
    )
    .all(sessionPattern)
    .map(proposalRowToRecord)
}

/** Approved external-write proposals for one chat session (persisted across restarts without a new table). */
export function listApprovedExternalWriteProposalRows(
  db: SyncDatabase,
  sessionId: string
): PelagoGovernanceProposalRecord[] {
  const escaped = sessionId.replace(/[\\%_]/g, '\\$&')
  const sessionPattern = `%"${escaped}"%`
  return db
    .prepare(
      `SELECT * FROM pelago_governance_proposals
       WHERE status = 'approved'
         AND payload_json LIKE '%"externalWriteGrant"%'
         AND payload_json LIKE ? ESCAPE '\\'
       ORDER BY COALESCE(decided_at, created_at) DESC
       LIMIT 100`
    )
    .all(sessionPattern)
    .map(proposalRowToRecord)
}

/** Passes a waiting request on; null when it was answered or passed on meanwhile. An earlier comment stays when
 *  none is added. */
export function passProposalOnRow(
  db: SyncDatabase,
  input: { proposalId: string; from: string; to: string | null; note: string | null }
): PelagoGovernanceProposalRecord | null {
  const changed = db
    .prepare(
      "UPDATE pelago_governance_proposals SET approver_bot_id = ?, decision_note = COALESCE(?, decision_note) WHERE proposal_id = ? AND status = 'pending' AND approver_bot_id = ?"
    )
    .run(input.to, input.note, input.proposalId, input.from)
  return changed.changes > 0 ? getProposalRow(db, input.proposalId) : null
}

export function decideProposalRow(
  db: SyncDatabase,
  proposalId: string,
  decision: ProposalDecision,
  note: string | null,
  now: number,
  extra: ProposalDecisionExtra = {}
): PelagoGovernanceProposalRecord | null {
  const changed = db
    .prepare(
      "UPDATE pelago_governance_proposals SET status = ?, decision_note = ?, decided_at = ?, approver_bot_id = ?, payload_json = COALESCE(?, payload_json) WHERE proposal_id = ? AND status = 'pending'"
    )
    .run(decision, note, now, extra.approverBotId ?? null, extra.payloadJson ?? null, proposalId)
  return changed.changes > 0 ? getProposalRow(db, proposalId) : null
}

/** Checks the request and its ScreenAskID, then answers it. Run inside one write transaction. */
export function decideProposalWithScreenAskIdRow(
  db: SyncDatabase,
  proposalId: string,
  decision: ProposalDecision,
  note: string | null,
  expectedScreenAskId: string | undefined,
  now: number,
  extra: ProposalDecisionExtra = {}
): ProposalScreenDecision {
  const existing = getProposalRow(db, proposalId)
  const expectHash = expectedScreenAskId !== undefined
  if (!existing) {
    return expectHash
      ? { ok: false, code: 'screen_ask_conflict', actualScreenAskId: null }
      : { ok: false, code: 'not_found' }
  }
  if (existing.status !== 'pending') {
    return expectHash
      ? {
          ok: false,
          code: 'screen_ask_conflict',
          existingStatus: existing.status,
          actualScreenAskId: null
        }
      : { ok: false, code: 'already_decided', existingStatus: existing.status }
  }
  if (expectHash) {
    const actualScreenAskId = computeScreenAskIdForProposal(existing)
    if (expectedScreenAskId.trim() !== actualScreenAskId) {
      return { ok: false, code: 'screen_ask_conflict', actualScreenAskId }
    }
  }
  const updated = decideProposalRow(db, proposalId, decision, note, now, extra)
  if (!updated) {
    return expectHash
      ? { ok: false, code: 'screen_ask_conflict', actualScreenAskId: null }
      : { ok: false, code: 'already_decided' }
  }
  return { ok: true, proposal: updated }
}

/** Puts an approval that could not be carried out back in front of whoever it waited for. */
export function revertProposalToPendingRow(
  db: SyncDatabase,
  proposalId: string,
  before: ProposalDecisionExtra = {}
): PelagoGovernanceProposalRecord | null {
  const changed = db
    .prepare(
      "UPDATE pelago_governance_proposals SET status = 'pending', decision_note = NULL, decided_at = NULL, approver_bot_id = ?, payload_json = COALESCE(?, payload_json) WHERE proposal_id = ? AND status = 'approved'"
    )
    .run(before.approverBotId ?? null, before.payloadJson ?? null, proposalId)
  return changed.changes > 0 ? getProposalRow(db, proposalId) : null
}
