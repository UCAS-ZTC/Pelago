// Messages about a task that wait for its superior and are out of date once somebody decided about it.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { resolveSuperiorTargetForDelegation } from './pelago-delegation-wake'

/** `record` is the task as it was before the decision: it knows who was reminded of it last. */
export async function withdrawWakesAbout(
  deps: PelagoSupervisorDeps,
  bots: readonly Bot[],
  departments: readonly PelagoDepartmentRecord[] | undefined,
  record: PelagoDelegationRecord,
  decided: PelagoDelegationRecord
): Promise<void> {
  const superior = resolveSuperiorTargetForDelegation(bots, decided, departments)
  if (superior.bot) {
    await deps
      .withdrawQueuedDelegationWakes?.(superior.bot, superior.sessionId, decided.delegationId)
      .catch(() => undefined)
  }
  const remindedId = record.reviewWatch?.currentTarget
  if (remindedId && remindedId !== 'owner' && remindedId !== superior.bot?.id) {
    const reminded = bots.find((entry) => entry.id === remindedId)
    if (reminded) {
      await deps
        .withdrawQueuedDelegationWakes?.(reminded, null, decided.delegationId)
        .catch(() => undefined)
    }
  }
}
