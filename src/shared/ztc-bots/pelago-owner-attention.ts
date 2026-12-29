// Which tasks wait for the owner. Whoever gave a task checks its report and deals with its trouble, so a
// task one employee gave another reaches the owner only when nobody has dealt with it for a while.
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
