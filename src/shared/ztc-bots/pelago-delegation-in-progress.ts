// One meaning of "in progress" for every page, card and count: handed out and being worked on, or about to be.
// What was handed in, got stuck, asks for help or waits to be resumed is not in progress: it waits for somebody.
import {
  PELAGO_ACTIVE_DELEGATION_STATUSES,
  type PelagoDelegationRecord
} from './pelago-delegation-contract'

const IN_PROGRESS: ReadonlySet<PelagoDelegationRecord['status']> = new Set(
  PELAGO_ACTIVE_DELEGATION_STATUSES
)

/** `liveProgress` is found when a task is read; without it only the stored state counts. */
type TaskState = Pick<PelagoDelegationRecord, 'status'> & Partial<Pick<PelagoDelegationRecord, 'liveProgress'>>

/** Handed out and not handed in, whether or not anybody works on it at the moment. */
export function isDelegationOpen(task: Pick<PelagoDelegationRecord, 'status'>): boolean {
  return IN_PROGRESS.has(task.status)
}

/** Cut off by the end of the app; nobody works on it until the owner has it resumed. */
export function isDelegationToResume(task: TaskState): boolean {
  return isDelegationOpen(task) && task.liveProgress?.waitingOnKind === 'resume'
}

export function isDelegationInProgress(task: TaskState): boolean {
  return isDelegationOpen(task) && !isDelegationToResume(task)
}

export function countDelegationsInProgress(tasks: readonly TaskState[]): number {
  return tasks.filter(isDelegationInProgress).length
}
