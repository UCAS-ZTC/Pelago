// Failure settlement helper for subordinate delegation turns (retries or marks failed and wakes superior).
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { retryFailedSubordinateTurn } from './pelago-delegation-turn-helpers'
import {
  RECOVERABLE_DELEGATION_STATUSES,
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  wakeDelegationSuperior
} from './pelago-delegation-wake'

export async function failSubordinateDelegationTurn(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  errorText: string,
  outcome: string,
  now: number
): Promise<PelagoDelegationRecord | null> {
  const store = deps.store()
  const retried = await retryFailedSubordinateTurn(deps, record, errorText, now)
  if (retried.handled) {
    return retried.record
  }
  const failed = await store.updateDelegation(
    record.delegationId,
    { status: 'failed', lastError: errorText, settledAt: now, lastActivityAt: now },
    now,
    RECOVERABLE_DELEGATION_STATUSES
  )
  if (!failed) {
    return null
  }
  if (failed.parentDelegationId) {
    await store.touchDelegationActivity(failed.parentDelegationId, now)
  }
  deps.notifyChanged()
  await deps.syncDelegationBriefingCard?.(failed).catch(() => undefined)
  await deps.emitEvent({
    type: 'delegation.failed',
    source: `bot:${record.assigneeBotId}`,
    subject: record.delegationId,
    actorBotId: record.assigneeBotId,
    payload: {
      delegationId: record.delegationId,
      batchId: record.batchId,
      issuerBotId: record.issuerBotId,
      outcome
    },
    result: { ok: false, status: 'failed', error: errorText }
  })
  await abortBatchSiblingsOnFailFast(deps, failed, errorText, now)
  const barrierStatus = await notifyBatchBarrierIfComplete(deps, failed, now)
  if (
    barrierStatus !== 'fired' &&
    barrierStatus !== 'deferred' &&
    !(barrierStatus === 'already_notified' && failed.revisionCount === 0)
  ) {
    await wakeDelegationSuperior(deps, failed, 'failed', errorText)
  }
  return failed
}
