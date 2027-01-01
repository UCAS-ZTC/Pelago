// Batch SQL read of one employee's delegation session states and pending approval targets.
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { delegationRowToRecord } from './pelago-org-rows'

export type BotDelegationSessionRow = {
  delegationId: string
  assigneeSessionId: string
  status: PelagoDelegationStatus
  settledAt: number | null
  updatedAt: number
}

export type BotDelegationChatStates = {
  delegations: BotDelegationSessionRow[]
  pendingDelegationIds: string[]
  pendingSessionIds: string[]
  /** Chats that handed a task out and still wait for it. */
  waitingSessionIds?: string[]
}

export const EMPTY_BOT_DELEGATION_CHAT_STATES: BotDelegationChatStates = {
  delegations: [],
  pendingDelegationIds: [],
  pendingSessionIds: []
}

function optStr(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function optNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function extractPayloadSessionId(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.includes('SessionId') && !raw.includes('sessionId')) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const obj = parsed as Record<string, unknown>
    return optStr(obj.sessionId) ?? optStr(obj.callerSessionId) ?? optStr(obj.assigneeSessionId)
  } catch {
    return null
  }
}

/** Reads every delegation session for `botId` (uncapped) plus all pending governance approval targets in two indexed SQL queries. */
export function readBotDelegationChatStatesRow(
  db: SyncDatabase,
  botId: string
): BotDelegationChatStates {
  const delegationRows = db
    .prepare(
      `SELECT delegation_id, assignee_session_id, status, settled_at, updated_at
       FROM pelago_delegations
       WHERE assignee_bot_id = ? AND assignee_session_id IS NOT NULL
       ORDER BY updated_at DESC`
    )
    .all(botId)
  const delegations: BotDelegationSessionRow[] = []
  for (const row of delegationRows) {
    const assigneeSessionId = optStr(row.assignee_session_id)
    if (!assigneeSessionId) {
      continue
    }
    delegations.push({
      delegationId: String(row.delegation_id),
      assigneeSessionId,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored from validated PelagoDelegationStatus.
      status: String(row.status) as PelagoDelegationStatus,
      settledAt: optNum(row.settled_at),
      updatedAt: Number(row.updated_at)
    })
  }
  const proposalRows = db
    .prepare("SELECT delegation_id, payload_json FROM pelago_governance_proposals WHERE status = 'pending'")
    .all()
  const pendingDelegationIds = new Set<string>()
  const pendingSessionIds = new Set<string>()
  for (const row of proposalRows) {
    const delegationId = optStr(row.delegation_id)
    if (delegationId) {
      pendingDelegationIds.add(delegationId)
    }
    const sessionId = extractPayloadSessionId(row.payload_json)
    if (sessionId) {
      pendingSessionIds.add(sessionId)
    }
  }
  const waiting = db
    .prepare(
      `SELECT DISTINCT issuer_session_id AS id FROM pelago_delegations
       WHERE issuer_bot_id = ? AND issuer_session_id IS NOT NULL
         AND (status IN ('assigned', 'in_progress', 'stalled', 'escalated')
           OR (status = 'rejected' AND settled_at IS NULL))`
    )
    .all(botId)
  return {
    delegations,
    pendingDelegationIds: [...pendingDelegationIds],
    pendingSessionIds: [...pendingSessionIds],
    waitingSessionIds: waiting.flatMap((row) => optStr(row.id) ?? [])
  }
}

/** Latest delegation bound to `sessionId` across all statuses so settled/canceled tasks are never mistaken for absent. */
export function findLatestDelegationBySessionRow(
  db: SyncDatabase,
  sessionId: string
): PelagoDelegationRecord | null {
  const row = db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE assignee_session_id = ?
       ORDER BY updated_at DESC LIMIT 1`
    )
    .get(sessionId)
  return row ? delegationRowToRecord(row) : null
}
