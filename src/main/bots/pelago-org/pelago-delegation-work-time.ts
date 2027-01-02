// What an ended task really was: whether its employee ever handed anything in, and how long they worked on it. The end
// of a task overwrites its times, so both are read from what is noted beside them; what is not noted stays unknown.
import type {
  PelagoDelegationRecord,
  PelagoDelegationRevisionEntry
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { stoodBeforeOf } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import { parseDelegationDeliverables, parseDelegationResultObject } from './pelago-delegation-deliverables'
import { parseDeliverableChecksLedger } from './pelago-deliverable-checks-types'

function hasDelivery(task: Pick<PelagoDelegationRecord, 'summary' | 'resultJson'>): boolean {
  if (task.summary?.trim()) {
    return true
  }
  const made = parseDelegationDeliverables(task.resultJson)
  return (
    made.artifactIds.length > 0 ||
    made.deliverablePaths.length > 0 ||
    made.fullReportPath !== null ||
    made.codeDelivery !== null
  )
}

/** The employee reported that they were blocked, handed in nothing afterwards, and somebody closed the task. */
export function wasClosedWhileBlocked(
  task: Pick<PelagoDelegationRecord, 'status' | 'lastError' | 'summary' | 'resultJson' | 'stallNotifiedAt'>
): boolean {
  if (task.status !== 'accepted' || !task.lastError?.trim() || hasDelivery(task)) {
    return false
  }
  const before = stoodBeforeOf(task)
  // Tasks closed by older versions do not say how they stood; the note of a standstill is no report of the employee.
  return before ? before.status === 'escalated' : task.stallNotifiedAt === null
}

/** The first report of a round that the employee replaced later. A correction does not make the work longer. */
function firstReportReplaced(
  task: PelagoDelegationRecord,
  revision: number
): PelagoDelegationRevisionEntry | undefined {
  return task.revisionHistory?.find(
    (entry) =>
      entry.revision === revision &&
      entry.correctedAt !== undefined &&
      entry.isTooLate !== true &&
      entry.autoCaptured !== true
  )
}

/** When the employee was through with the round that stands now; null when nothing says so. */
function endOfCurrentRound(task: PelagoDelegationRecord, startedAt: number, now: number): number | null {
  const replaced = firstReportReplaced(task, task.revisionCount)
  if (replaced) {
    return replaced.settledAt ?? null
  }
  switch (task.status) {
    case 'assigned':
      // Kept until the task it builds on is there.
      return task.waitingStartedAt ? null : now
    case 'in_progress':
      return now
    case 'rejected':
      return task.settledAt ?? now
    case 'stalled':
      return null
    case 'submitted':
    case 'failed':
    case 'escalated':
      return task.settledAt
    case 'accepted':
    case 'canceled':
      break
  }
  const before = stoodBeforeOf(task)
  if (before) {
    // A standstill is noticed long after the work stopped.
    return before.status === 'stalled' ? null : before.at
  }
  if (task.status === 'canceled') {
    return task.summary?.trim() || task.lastError || task.waitingStartedAt ? null : task.settledAt
  }
  if (typeof parseDelegationResultObject(task.resultJson).reviewSkippedByApprovalId === 'string') {
    // Accepted in the moment it was handed in.
    return task.settledAt
  }
  const noted = (parseDeliverableChecksLedger(task.resultJson)?.reportChecks ?? [])
    .filter((entry) => entry.delegationId === task.delegationId && entry.recordedAt >= startedAt)
    .map((entry) => entry.recordedAt)
  return noted.length > 0 ? Math.min(...noted) : null
}

/**
 * How long the employee worked on a task: every round from its beginning until the report, without the time somebody
 * took to look at it. Null when one of these moments is not known.
 */
export function delegationWorkMs(task: PelagoDelegationRecord, now: number): number | null {
  const sentBack = (task.revisionHistory ?? []).filter((entry) => entry.rejectedAt !== undefined)
  if (sentBack.length !== task.revisionCount) {
    return null
  }
  let total = 0
  let roundBegan = task.createdAt
  for (const round of sentBack) {
    const startedAt = round.startedAt ?? roundBegan
    const replaced = firstReportReplaced(task, round.revision)
    const endedAt = replaced ? replaced.settledAt : round.status === 'stalled' ? null : round.settledAt
    if (typeof endedAt !== 'number') {
      return null
    }
    total += Math.max(0, endedAt - startedAt)
    roundBegan = round.rejectedAt!
  }
  const startedAt = task.revisionStartedAt ?? roundBegan
  const endedAt = endOfCurrentRound(task, startedAt, now)
  return endedAt === null ? null : total + Math.max(0, endedAt - startedAt)
}
