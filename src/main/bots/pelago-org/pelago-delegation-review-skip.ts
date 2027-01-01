// Settles a delegation directly to `accepted` when an approved `delegation_review` skip grant exists for this matter.
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { notifyBatchBarrierIfComplete } from './pelago-delegation-wake'
import { listOpenParts } from './pelago-matter-open-parts'
import {
  findMatterRequestGrant,
  revokeMatterRequestGrantsForDelegation
} from './pelago-matter-request-grants'

export async function maybeAcceptDelegationWithReviewSkipGrant(args: {
  deps: PelagoSupervisorDeps
  record: PelagoDelegationRecord
  summary: string
  resultPayload: Record<string, unknown> | undefined
  autoCaptured: boolean
  deliverySessionId: string | null
  allowedStatuses: readonly PelagoDelegationStatus[]
  now: number
}): Promise<PelagoDelegationRecord | null> {
  const { deps, record, summary, resultPayload, autoCaptured, deliverySessionId, allowedStatuses, now } =
    args
  const grant = findMatterRequestGrant({
    actorBotId: record.assigneeBotId,
    delegationId: record.delegationId,
    sessionId: deliverySessionId ?? undefined,
    boundary: 'skip_step',
    targetKind: 'delegation_review',
    canonicalTarget: record.delegationId
  })
  if (!grant) {
    return null
  }
  if ((await listOpenParts(deps, record.delegationId)).length > 0) {
    // Somebody has to say what becomes of them, so this report is looked at after all.
    return null
  }
  const mergedResult = {
    ...resultPayload,
    reviewSkippedByApprovalId: grant.proposalId
  }
  const store = deps.store()
  const accepted = await store.updateDelegation(
    record.delegationId,
    {
      status: 'accepted',
      autoCaptured,
      summary,
      resultJson: JSON.stringify(mergedResult),
      ...(record.status === 'failed' ? { lastError: null } : {}),
      settledAt: now,
      lastActivityAt: now,
      reviewWatchJson: null
    },
    now,
    allowedStatuses
  )
  if (!accepted) {
    return null
  }
  revokeMatterRequestGrantsForDelegation(record.delegationId)
  if (accepted.parentDelegationId) {
    await store.touchDelegationActivity(accepted.parentDelegationId, now)
  }
  deps.notifyChanged()
  await deps.syncDelegationBriefingCard?.(accepted).catch(() => undefined)
  await deps.emitEvent({
    type: 'delegation.accepted',
    source: `bot:${record.assigneeBotId}`,
    subject: record.delegationId,
    actorBotId: record.assigneeBotId,
    payload: {
      delegationId: record.delegationId,
      batchId: record.batchId,
      issuerBotId: record.issuerBotId,
      reviewSkippedByApprovalId: grant.proposalId
    },
    result: { ...mergedResult, ok: true, status: 'accepted', summary }
  })
  await notifyBatchBarrierIfComplete(deps, accepted, now)
  return accepted
}
