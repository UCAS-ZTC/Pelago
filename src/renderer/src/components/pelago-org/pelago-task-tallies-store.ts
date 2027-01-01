// How many tasks each employee has in each state, added up by the host over all of them.
import { useMemo } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { isDelegationToResume } from '../../../../shared/ztc-bots/pelago-delegation-in-progress'
import {
  ORG_STATE_NEWEST_TASKS,
  type PelagoTaskTally
} from '../../../../shared/ztc-bots/pelago-owner-waiting-contract'
import { createHostSharedRead } from '../ztc-dashboard/pelago-host-shared-read'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

const store = createHostSharedRead<PelagoTaskTally[], { target: PelagoOrgRpcTarget }>({
  kinds: ['org', 'bot'],
  sameQuestion: () => true,
  read: async ({ target }) =>
    (await callRuntimeRpc<{ tallies: PelagoTaskTally[] }>(target, 'bots.delegation.tallies')).tallies
})

export const resetTaskTalliesForTests = store.resetForTests

export function talliesOfTasks(tasks: readonly PelagoDelegationRecord[]): PelagoTaskTally[] {
  return tasks
    .filter((task) => task.status !== 'canceled')
    .map((task) => {
      const timedMs =
        task.status === 'accepted' && task.settledAt !== null ? task.settledAt - task.createdAt : -1
      return {
        assigneeBotId: task.assigneeBotId,
        status: task.status,
        fromOwner: !task.issuerBotId,
        tasks: 1,
        toResume: isDelegationToResume(task) ? 1 : 0,
        reworks: task.revisionCount,
        timedTasks: timedMs >= 0 ? 1 : 0,
        timedMs: Math.max(0, timedMs)
      }
    })
}

/** `tallies` is null while the host counts, and when it cannot and the window knows only its newest tasks. */
export function useTaskTallies(
  hostId: ExecutionHostId,
  target: PelagoOrgRpcTarget,
  newest: readonly PelagoDelegationRecord[]
): { tallies: readonly PelagoTaskTally[] | null; loading: boolean } {
  const question = useMemo(() => ({ target }), [target])
  const { value, loading } = store.useRead(hostId, question, true)
  const tallies = useMemo(
    () => value ?? (newest.length < ORG_STATE_NEWEST_TASKS ? talliesOfTasks(newest) : null),
    [newest, value]
  )
  return { tallies, loading: tallies === null && loading }
}
