// Which tasks wait for the owner. Whoever gave a task checks its report and deals with its trouble, so a
// task one employee gave another reaches the owner only when nobody has dealt with it for a while.
import { isQuietHeartbeatText } from './pelago-attention-triage'
import type { PelagoDelegationRecord } from './pelago-delegation-contract'

const WAITING_STATUSES: ReadonlySet<PelagoDelegationRecord['status']> = new Set([
  'failed',
  'escalated',
  'stalled',
  'submitted'
])

/** Time for the employee who gave the task to look at it. */
export const EMPLOYEE_ANSWER_MS = 30 * 60_000

export function delegationNeedsOwner(
  task: Pick<PelagoDelegationRecord, 'status' | 'issuerBotId' | 'updatedAt'>,
  now: number
): boolean {
  return (
    WAITING_STATUSES.has(task.status) &&
    (!task.issuerBotId || now - task.updatedAt >= EMPLOYEE_ANSWER_MS)
  )
}

export type OwnerAttentionTask = Pick<PelagoDelegationRecord, 'status' | 'updatedAt'> &
  Partial<Pick<PelagoDelegationRecord, 'issuerBotId' | 'summary' | 'title'>>

/** As counted everywhere: a patrol that reports "nothing to do" asks nothing of the owner. */
export function delegationAsksOwner(task: OwnerAttentionTask, now: number): boolean {
  return (
    delegationNeedsOwner({ ...task, issuerBotId: task.issuerBotId ?? null }, now) &&
    !(task.status === 'submitted' && isQuietHeartbeatText(task.summary ?? task.title))
  )
}
