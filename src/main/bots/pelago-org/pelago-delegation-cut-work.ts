// What the tasks of chats become whose cut work the owner did not want resumed: they stand without progress, and whoever
// gave them out hears of it and decides.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isDelegationOpen } from '../../../shared/ztc-bots/pelago-delegation-in-progress'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { markDelegationStalled, NOT_RESUMED_NOTE } from './pelago-delegation-stalled'
import type { MatterLock } from './pelago-matter-stop'

/** It waits for an answer, for tasks below it or for its helpers, or works after all. */
async function goesOn(deps: PelagoSupervisorDeps, task: PelagoDelegationRecord): Promise<boolean> {
  const sessionId = task.assigneeSessionId
  return (
    (sessionId !== null && (deps.isTurnRunning?.(sessionId) === true || deps.hasActiveWorkersForSession(sessionId))) ||
    (await deps.store().hasOpenQuestionForDelegation(task.delegationId, 'upward')) ||
    (await deps.store().hasOpenChildDelegations(task.delegationId))
  )
}

export async function giveUpCutWork(
  deps: PelagoSupervisorDeps,
  sessionIds: readonly string[],
  lock: MatterLock,
  now: number
): Promise<void> {
  const found = await Promise.all(sessionIds.map((id) => deps.store().findActiveDelegationBySession(id)))
  const tasks = new Map(found.flatMap((task) => (task && isDelegationOpen(task) ? [[task.delegationId, task] as const] : [])))
  let hasChanged = false
  // A task is given out after the one above it, so the lowest come first and the one above no longer waits for them.
  for (const { delegationId, parentDelegationId } of [...tasks.values()].toSorted((a, b) => b.createdAt - a.createdAt)) {
    await lock(delegationId, async () => {
      const task = await deps.store().getDelegation(delegationId)
      if (!task || !isDelegationOpen(task) || (await goesOn(deps, task))) {
        return
      }
      // Whoever gave it out was not to be resumed either, so this starts nobody.
      const isSuperiorTold = !(parentDelegationId && tasks.has(parentDelegationId))
      hasChanged = (await markDelegationStalled(deps, task, NOT_RESUMED_NOTE, now, { isSuperiorTold })) !== null || hasChanged
    })
  }
  if (hasChanged) {
    deps.notifyChanged()
  }
}

/** These tasks begin to wait for their resumption, or wait no longer: their time without progress is counted from here,
 *  and the cards on Home, which are stored, are written anew. */
export async function followResumeWaits(
  deps: PelagoSupervisorDeps,
  delegationIds: readonly string[],
  now: number
): Promise<void> {
  for (const id of delegationIds) {
    await deps.store().touchDelegationActivity(id, now)
    const task = await deps.store().getDelegation(id)
    if (task) {
      await deps.syncDelegationBriefingCard?.(task)
    }
  }
}
