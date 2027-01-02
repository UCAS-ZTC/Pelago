// Counts and pages the tasks that wait for the owner, and reads single tasks by id.
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  delegationAsksOwner,
  delegationNeedsOwner,
  EMPLOYEE_ANSWER_MS,
  isTaskInTrouble,
  isTroubleOpen
} from '../../../shared/ztc-bots/pelago-owner-attention'
import {
  DELEGATION_STATES_MAX_IDS,
  type PelagoDelegationState,
  type PelagoOwnerWaiting,
  type PelagoTaskTally
} from '../../../shared/ztc-bots/pelago-owner-waiting-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { taskReader } from './pelago-delegation-dealt-with'
import { delegationWorkMs, wasClosedWhileBlocked } from './pelago-delegation-work-time'

export type OwnerWaitingFilter = {
  now: number
  stuckLimit: number
  resultLimit: number
  settledIds?: readonly string[]
  snoozed?: readonly { id: string; until: number }[]
}

const MAX_QUIET_ROWS = 50
/** SQLite takes a limited number of values in one statement. */
const IDS_PER_READ = 200

type WaitingRow = {
  delegationId: string
  status: PelagoDelegationStatus
  issuerBotId: string | null
  updatedAt: number
  summary: string | null
  title: string
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function readWaitingRows(db: SyncDatabase): WaitingRow[] {
  return db
    .prepare(
      `SELECT delegation_id, status, issuer_bot_id, updated_at, title,
              CASE WHEN status = 'submitted' THEN summary END AS summary
       FROM pelago_delegations
       WHERE status IN ('failed', 'escalated', 'stalled', 'submitted')
       ORDER BY updated_at ASC, delegation_id ASC`
    )
    .all()
    .map((row) => ({
      delegationId: String(row.delegation_id),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored from validated PelagoDelegationStatus.
      status: String(row.status) as PelagoDelegationStatus,
      issuerBotId: text(row.issuer_bot_id),
      updatedAt: Number(row.updated_at),
      summary: text(row.summary),
      title: String(row.title)
    }))
}

function readRecords(db: SyncDatabase, ids: readonly string[]): PelagoDelegationRecord[] {
  const byId = new Map<string, PelagoDelegationRecord>()
  const read = taskReader(db)
  for (let start = 0; start < ids.length; start += IDS_PER_READ) {
    const part = ids.slice(start, start + IDS_PER_READ)
    for (const row of db
      .prepare(
        `SELECT * FROM pelago_delegations WHERE delegation_id IN (${part.map(() => '?').join(', ')})`
      )
      .all(...part)) {
      const record = read(row)
      byId.set(record.delegationId, record)
    }
  }
  return ids.flatMap((id) => byId.get(id) ?? [])
}

export function readOwnerWaitingRow(
  db: SyncDatabase,
  filter: OwnerWaitingFilter
): PelagoOwnerWaiting {
  const { now } = filter
  const settled = new Set(filter.settledIds)
  const snoozedUntil = new Map(filter.snoozed?.map(({ id, until }) => [id, until]))
  const stuck: string[] = []
  const results: string[] = []
  const quiet: string[] = []
  let nextAt: number | null = null
  const changesAt = (at: number): void => {
    nextAt = nextAt === null ? at : Math.min(nextAt, at)
  }
  const waiting = readWaitingRows(db)
  const inTrouble = waiting.filter((row) => row.issuerBotId && isTaskInTrouble(row))
  const dealtWith = new Set(
    readRecords(db, inTrouble.map((row) => row.delegationId)).flatMap((task) =>
      isTroubleOpen(task) ? [] : [task.delegationId]
    )
  )
  for (const row of waiting) {
    if (dealtWith.has(row.delegationId)) {
      continue
    }
    if (!delegationNeedsOwner(row, now)) {
      changesAt(row.updatedAt + EMPLOYEE_ANSWER_MS)
      continue
    }
    const putOffUntil = snoozedUntil.get(row.delegationId) ?? 0
    if (putOffUntil > now) {
      changesAt(putOffUntil)
      continue
    }
    if (!delegationAsksOwner(row, now)) {
      quiet.push(row.delegationId)
    } else if (row.status !== 'submitted') {
      stuck.push(row.delegationId)
    } else if (!settled.has(row.delegationId)) {
      results.push(row.delegationId)
    }
  }
  results.reverse()
  quiet.reverse()
  return {
    stuck: readRecords(db, stuck.slice(0, filter.stuckLimit)),
    stuckCount: stuck.length,
    results: readRecords(db, results.slice(0, filter.resultLimit)),
    resultCount: results.length,
    quiet: readRecords(db, quiet.slice(0, MAX_QUIET_ROWS)),
    nextAt
  }
}

/** How many tasks each employee has in which state. Work time and outcome are told as in the run history. */
export function readTaskTallyRows(db: SyncDatabase, now: number = Date.now()): PelagoTaskTally[] {
  const tallies = new Map<string, PelagoTaskTally>()
  const tallyOf = (key: Pick<PelagoTaskTally, 'assigneeBotId' | 'status' | 'fromOwner'>): PelagoTaskTally => {
    const id = JSON.stringify([key.assigneeBotId, key.status, key.fromOwner])
    const tally = tallies.get(id) ?? { ...key, tasks: 0, reworks: 0, timedTasks: 0, timedMs: 0 }
    tallies.set(id, tally)
    return tally
  }
  for (const row of db
    .prepare(
      `SELECT assignee_bot_id, status, COALESCE(issuer_bot_id, '') = '' AS from_owner,
              COUNT(*) AS tasks, SUM(revision_count) AS reworks
       FROM pelago_delegations
       WHERE status NOT IN ('canceled', 'accepted')
       GROUP BY assignee_bot_id, status, from_owner`
    )
    .all()) {
    const tally = tallyOf({
      assigneeBotId: String(row.assignee_bot_id),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored from validated PelagoDelegationStatus.
      status: String(row.status) as PelagoDelegationStatus,
      fromOwner: Number(row.from_owner) === 1
    })
    tally.tasks += Number(row.tasks)
    tally.reworks += Number(row.reworks)
  }
  const read = taskReader(db)
  for (const row of db.prepare("SELECT * FROM pelago_delegations WHERE status = 'accepted'").all()) {
    const task = read(row)
    const tally = tallyOf({
      assigneeBotId: task.assigneeBotId,
      status: wasClosedWhileBlocked(task) ? 'failed' : 'accepted',
      fromOwner: !task.issuerBotId
    })
    const workMs = tally.status === 'accepted' ? delegationWorkMs(task, now) : null
    tally.tasks += 1
    tally.reworks += task.revisionCount
    tally.timedTasks += workMs === null ? 0 : 1
    tally.timedMs += workMs ?? 0
  }
  return [...tallies.values()]
}

/** Ids nobody knows (another host's, or long removed) are left out. */
export function readDelegationStateRows(
  db: SyncDatabase,
  ids: readonly string[]
): PelagoDelegationState[] {
  const wanted = [...new Set(ids)].slice(0, DELEGATION_STATES_MAX_IDS)
  return wanted.length === 0
    ? []
    : db
        .prepare(
          `SELECT delegation_id, status FROM pelago_delegations
           WHERE delegation_id IN (${wanted.map(() => '?').join(', ')})`
        )
        .all(...wanted)
        .map((row) => ({
          delegationId: String(row.delegation_id),
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored from validated PelagoDelegationStatus.
          status: String(row.status) as PelagoDelegationStatus
        }))
}
