// One meaning of "in progress" for every page, card and count: handed out and being worked on, or about to be.
// What was handed in, got stuck or asks for help is not in progress: it waits for somebody.
import {
  PELAGO_ACTIVE_DELEGATION_STATUSES,
  type PelagoDelegationRecord
} from './pelago-delegation-contract'

const IN_PROGRESS: ReadonlySet<PelagoDelegationRecord['status']> = new Set(
  PELAGO_ACTIVE_DELEGATION_STATUSES
)

export function isDelegationInProgress(task: Pick<PelagoDelegationRecord, 'status'>): boolean {
  return IN_PROGRESS.has(task.status)
}

export function countDelegationsInProgress(
  tasks: readonly Pick<PelagoDelegationRecord, 'status'>[]
): number {
  return tasks.filter(isDelegationInProgress).length
}
