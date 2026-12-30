// Handles failed subordinate turn settlement, fail-fast sibling cancellation, and superior wake.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import {
  hasTurnReadExternalContent,
  markDelegationReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { retryFailedSubordinateTurn } from './pelago-delegation-turn-helpers'
import {
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  RECOVERABLE_DELEGATION_STATUSES,
  wakeDelegationSuperior
} from './pelago-delegation-wake'
import { revokeMatterRequestGrantsForDelegation } from './pelago-matter-request-grants'

export async function settleFailedSubordinateTurn(args: {
  deps: PelagoSupervisorDeps
  record: PelagoDelegationRecord
  outcome: string
  assistantText?: string
  vaultSecrets: readonly string[]
  now: number
}): Promise<PelagoDelegationRecord | null> {
  const { deps, record, outcome, assistantText, vaultSecrets, now } = args
  const store = deps.store()
  const errorText =
    scrubDirectToolText(assistantText?.trim() ?? '', vaultSecrets).slice(0, 600) ||
    `Subordinate turn ended with outcome "${outcome}".`
  if (record.assigneeSessionId && hasTurnReadExternalContent(record.assigneeSessionId)) {
    markDelegationReadExternalContent(record.delegationId)
  }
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
  revokeMatterRequestGrantsForDelegation(failed.delegationId)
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
