// The tallies of the task table, with how many of each wait to be resumed; by the same words as the card of each task.
import { isDelegationInProgress, isDelegationToResume } from '../../../shared/ztc-bots/pelago-delegation-in-progress'
import type { PelagoTaskTally } from '../../../shared/ztc-bots/pelago-owner-waiting-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { enrichDelegationsWithLiveProgress } from './pelago-delegation-live-progress'
import { readTasksToResume } from './pelago-tasks-to-resume'

export async function readTaskTallies(runtime: OrcaRuntimeService): Promise<PelagoTaskTally[]> {
  const [tallies, toResume] = await Promise.all([runtime.pelagoOrg.taskReads.tallies(), readTasksToResume(runtime)])
  if (toResume.size === 0) {
    return tallies
  }
  const waiting = (
    await enrichDelegationsWithLiveProgress(runtime, [...toResume.values()].map(({ task }) => task))
  ).filter(isDelegationToResume)
  return tallies.map((tally) => ({
    ...tally,
    toResume: waiting.filter(
      (task) =>
        task.assigneeBotId === tally.assigneeBotId &&
        task.status === tally.status &&
        !task.issuerBotId === tally.fromOwner
    ).length
  }))
}

export const countTalliesInProgress = (tallies: readonly PelagoTaskTally[]): number =>
  tallies
    .filter(isDelegationInProgress)
    .reduce((total, { tasks, toResume = 0 }) => total + Math.max(0, tasks - toResume), 0)
