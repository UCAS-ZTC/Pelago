// A task without progress: how it is written down, and who hears of it.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import {
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  wakeDelegationSuperior
} from './pelago-delegation-wake'

/** What a task is told by whose work the end of the app cut off and the owner did not want resumed. */
export const NOT_RESUMED_NOTE = 'Cut off when Pelago closed and not resumed.'

const silentMinutes = (task: PelagoDelegationRecord, now: number): number =>
  Math.max(1, Math.round((now - task.lastActivityAt - (task.waitingPausedMs ?? 0)) / 60_000))

export const stallNote = (task: PelagoDelegationRecord, now: number): string =>
  `No progress for ${silentMinutes(task, now)} minutes (timeout ${Math.round(task.timeoutMs / 60_000)}m).`

/** Null when it was settled meanwhile. `isSuperiorTold: false`: whoever gave it out stopped as well. */
export async function markDelegationStalled(
  deps: PelagoSupervisorDeps,
  task: PelagoDelegationRecord,
  reason: string,
  now: number,
  { isSuperiorTold = true }: { isSuperiorTold?: boolean } = {}
): Promise<PelagoDelegationRecord | null> {
  const elapsedMinutes = silentMinutes(task, now)
  const stalled = await deps.store().updateDelegation(
    task.delegationId,
    { status: 'stalled', stallNotifiedAt: now, lastError: reason },
    now,
    ['assigned', 'in_progress', 'rejected']
  )
  if (!stalled) {
    return null
  }
  await deps.syncDelegationBriefingCard?.(stalled).catch(() => undefined)
  await deps.emitEvent({
    type: 'delegation.stalled',
    source: `bot:${task.assigneeBotId}`,
    subject: task.delegationId,
    actorBotId: task.assigneeBotId,
    payload: { delegationId: task.delegationId, elapsedMinutes, reason },
    result: { ok: false, status: 'stalled', elapsedMinutes, reason }
  })
  if (!isSuperiorTold) {
    return stalled
  }
  await abortBatchSiblingsOnFailFast(deps, stalled, reason, now)
  const barrierStatus = await notifyBatchBarrierIfComplete(deps, stalled, now)
  if (
    barrierStatus !== 'fired' &&
    barrierStatus !== 'deferred' &&
    !(barrierStatus === 'already_notified' && stalled.revisionCount === 0)
  ) {
    await wakeDelegationSuperior(deps, stalled, 'stalled', reason)
  }
  return stalled
}
