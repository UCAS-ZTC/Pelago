// Delegation escalation, accept/reject/cancel, stall watchdog, and unavailable subordinate actions.
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoDelegationRecord,
  PelagoDelegationRevisionEntry,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import { parseDelegationResultObject } from './pelago-delegation-deliverables'
import { applySubtreeDeliverableRollupToResult } from './pelago-delegation-rollup'
import { applyAcceptanceToResultJson } from './pelago-deliverable-checks-flow'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { deliverPelagoReworkTurn } from './pelago-delegation-turn-helpers'
import {
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  resolveSuperiorTargetForDelegation
} from './pelago-delegation-wake'
import { notifyMaxRevisionsEscalation } from './pelago-delegation-escalate'
import { closeAndWithdrawDelegationQuestions } from './pelago-delegation-question-lifecycle'
import { revokeMatterRequestGrantsForDelegation } from './pelago-matter-request-grants'
export { escalatePelagoDelegation } from './pelago-delegation-escalate'
export {
  handleUnavailableSubordinate,
  sweepStalledPelagoDelegations
} from './pelago-delegation-watchdog'

const ACCEPTABLE_STATUSES: readonly PelagoDelegationStatus[] = [
  'submitted',
  'in_progress',
  'escalated',
  'stalled'
]
const REJECTABLE_STATUSES: readonly PelagoDelegationStatus[] = [
  'submitted',
  'stalled',
  'escalated',
  'failed'
]
const CANCELABLE_STATUSES: readonly PelagoDelegationStatus[] = [
  'assigned',
  'in_progress',
  'rejected',
  'submitted',
  'stalled',
  'escalated',
  'failed'
]

export async function actOnPelagoDelegation(
  deps: PelagoSupervisorDeps,
  now: number,
  input: {
    callerBot: Bot | null
    delegationId: string
    action: 'accept' | 'reject' | 'cancel'
    feedback?: string
    note?: string
    allowedStatuses?: readonly PelagoDelegationStatus[]
  }
): Promise<PelagoDelegationRecord> {
  const store = deps.store()
  const record = await store.getDelegation(input.delegationId)
  if (!record) {
    throw new Error(`Delegation not found: ${input.delegationId}`)
  }
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  if (input.callerBot) {
    if (input.callerBot.paused) {
      throw new Error(`Paused bot "${input.callerBot.name}" cannot ${input.action} ${record.delegationId}.`)
    }
    const { policy } = await deps.readPolicy()
    if (!effectiveBotAuthority(input.callerBot, policy).manageSubordinates) {
      throw new Error(
        `${input.callerBot.name} does not hold subordinate supervision authority to ${input.action} ${record.delegationId}.`
      )
    }
    if (
      record.issuerBotId !== input.callerBot.id &&
      !isOrgAncestor(bots, input.callerBot.id, record.assigneeBotId, departments)
    ) {
      throw new Error(
        `Only the issuing superior or owner can ${input.action} ${record.delegationId}.`
      )
    }
  }

  const withdrawStaleWakes = async (targetRecord: PelagoDelegationRecord): Promise<void> => {
    const superiorTarget = resolveSuperiorTargetForDelegation(bots, targetRecord, departments)
    if (superiorTarget.bot) {
      await deps
        .withdrawQueuedDelegationWakes?.(
          superiorTarget.bot,
          superiorTarget.sessionId,
          targetRecord.delegationId
        )
        .catch(() => undefined)
    }
    const escalatedTargetId = record.reviewWatch?.currentTarget
    if (
      escalatedTargetId &&
      escalatedTargetId !== 'owner' &&
      escalatedTargetId !== superiorTarget.bot?.id
    ) {
      const escalatedBot = bots.find((entry) => entry.id === escalatedTargetId)
      if (escalatedBot) {
        await deps
          .withdrawQueuedDelegationWakes?.(escalatedBot, null, targetRecord.delegationId)
          .catch(() => undefined)
      }
    }
  }

  if (input.action === 'accept' || input.action === 'cancel') {
    const allowed =
      input.allowedStatuses ??
      (input.action === 'accept' ? ACCEPTABLE_STATUSES : CANCELABLE_STATUSES)
    const status = input.action === 'accept' ? 'accepted' : 'canceled'
    const nextFeedback =
      input.feedback !== undefined
        ? input.feedback
        : input.action === 'accept'
          ? record.feedback
          : null
    const nextResultJson =
      input.action === 'accept'
        ? await applyAcceptanceToResultJson({
            deps, record, callerBot: input.callerBot, acceptedAt: now, note: input.note ?? input.feedback
          })
        : undefined
    const acceptPatch = nextResultJson !== undefined ? { resultJson: nextResultJson } : {}
    const settled = await store.updateDelegation(
      record.delegationId,
      { status, feedback: nextFeedback, ...acceptPatch, settledAt: now, lastActivityAt: now },
      now,
      allowed
    )
    if (!settled) {
      throw new Error(
        `Cannot ${input.action} delegation ${record.delegationId} from status "${record.status}".`
      )
    }
    revokeMatterRequestGrantsForDelegation(settled.delegationId)
    const qStatus = status === 'canceled' ? 'canceled' : 'closed'
    const qReason = status === 'canceled' ? 'delegation_canceled' : 'delegation_accepted'
    await closeAndWithdrawDelegationQuestions(deps, settled.delegationId, qStatus, qReason, now)
    await withdrawStaleWakes(settled)
    if (settled.parentDelegationId) {
      await store.touchDelegationActivity(settled.parentDelegationId, now)
      // Walk ancestors up to max depth to re-sync already-settled resultJson in SQLite when a child settles/cancels.
      let ancestorId: string | null = settled.parentDelegationId
      const seenAncestors = new Set<string>()
      for (let hop = 0; hop < 8 && ancestorId && !seenAncestors.has(ancestorId); hop += 1) {
        seenAncestors.add(ancestorId)
        const ancestor = await store.getDelegation(ancestorId).catch(() => null)
        if (!ancestor) {
          break
        }
        if (ancestor.status === 'submitted' || ancestor.status === 'accepted') {
          const rolled = await applySubtreeDeliverableRollupToResult({
            store,
            delegationId: ancestor.delegationId,
            ownResult: ancestor.resultJson ? parseDelegationResultObject(ancestor.resultJson) : undefined,
            revisionStartedAt: ancestor.revisionCount > 0 ? (ancestor.revisionStartedAt ?? ancestor.updatedAt) : null,
            getArtifactSummaries: deps.getArtifactSummaries
          }).catch(() => undefined)
          if (rolled) {
            await store
              .updateDelegation(ancestor.delegationId, { resultJson: JSON.stringify(rolled) }, now)
              .catch(() => undefined)
          }
        }
        ancestorId = ancestor.parentDelegationId
      }
    }
    deps.notifyChanged()
    await deps.syncDelegationBriefingCard?.(settled).catch(() => undefined)
    await deps.emitEvent({
      type: `delegation.${status}`,
      source: input.callerBot ? `bot:${input.callerBot.id}` : 'owner',
      subject: settled.delegationId,
      actorBotId: input.callerBot?.id,
      payload: {
        delegationId: settled.delegationId,
        assigneeBotId: settled.assigneeBotId,
        ...(settled.batchId ? { batchId: settled.batchId } : {})
      },
      result: { ok: status === 'accepted', status }
    })
    if (status === 'canceled') {
      if (settled.assigneeSessionId) {
        deps.untrackSessionPullRequests?.(settled.assigneeSessionId)
      }
      if (settled.assigneeSessionId && deps.cancelSessionTurn) {
        await deps
          .cancelSessionTurn(settled.assigneeSessionId, settled.delegationId)
          .catch(() => undefined)
      }
      await notifyBatchBarrierIfComplete(deps, settled, now)
    }
    return settled
  }

  if (!REJECTABLE_STATUSES.includes(record.status)) {
    throw new Error(
      `Cannot reject delegation ${record.delegationId} from status "${record.status}".`
    )
  }

  const nextRevision = record.revisionCount + 1
  if (nextRevision > record.maxRevisions) {
    const reason = `Exceeded maximum rework revisions (${record.maxRevisions}).`
    const escalated = await store.updateDelegation(
      record.delegationId,
      { status: 'escalated', lastError: reason, feedback: input.feedback ?? null, settledAt: now, lastActivityAt: now },
      now,
      REJECTABLE_STATUSES
    )
    if (!escalated) { throw new Error(`Delegation ${record.delegationId} state changed concurrently.`) }
    revokeMatterRequestGrantsForDelegation(escalated.delegationId)
    await closeAndWithdrawDelegationQuestions(deps, escalated.delegationId, 'closed', 'max_revisions_exceeded', now)
    await withdrawStaleWakes(escalated)
    deps.notifyChanged()
    await deps.syncDelegationBriefingCard?.(escalated).catch(() => undefined)
    await deps.emitEvent({
      type: 'delegation.escalated',
      source: input.callerBot ? `bot:${input.callerBot.id}` : 'owner',
      subject: escalated.delegationId,
      actorBotId: input.callerBot?.id,
      payload: { delegationId: escalated.delegationId, reason: 'max_revisions_exceeded' },
      result: { ok: false, status: 'escalated', revisionCount: record.revisionCount }
    })
    await abortBatchSiblingsOnFailFast(deps, escalated, reason, now)
    const barrierStatus = await notifyBatchBarrierIfComplete(deps, escalated, now)
    await notifyMaxRevisionsEscalation({
      deps, escalated, callerBot: input.callerBot, bots, departments, reason, feedback: input.feedback, barrierStatus, now
    })
    return escalated
  }

  const assignee = bots.find((entry) => entry.id === record.assigneeBotId)
  if (!assignee || assignee.paused) {
    throw new Error(`Cannot request rework on ${record.delegationId}: assignee is currently paused or unavailable.`)
  }
  const rejectFeedback = input.feedback ?? 'Rework requested.'
  const priorHistory: PelagoDelegationRevisionEntry[] = [...(record.revisionHistory ?? [])]
  priorHistory.push({
    revision: record.revisionCount,
    status: record.status,
    summary: record.summary,
    ...(record.resultJson ? { resultJson: record.resultJson } : {}),
    autoCaptured: record.autoCaptured,
    feedback: rejectFeedback,
    ...(record.assigneeSessionId ? { sessionId: record.assigneeSessionId } : {}),
    settledAt: record.settledAt,
    rejectedAt: now
  })
  let rejected = await store.updateDelegation(
    record.delegationId,
    {
      status: 'in_progress', revisionCount: nextRevision, summary: null, resultJson: null,
      feedback: rejectFeedback, lastError: null, stallNotifiedAt: null,
      settledAt: null, lastActivityAt: now, revisionStartedAt: now,
      revisionHistoryJson: JSON.stringify(priorHistory), reviewWatchJson: null,
      interimNotifiedRevision: null
    },
    now,
    REJECTABLE_STATUSES
  )
  if (!rejected) { throw new Error(`Delegation ${record.delegationId} state changed concurrently.`) }
  await closeAndWithdrawDelegationQuestions(deps, rejected.delegationId, 'closed', 'delegation_reworked', now)
  await withdrawStaleWakes(rejected)
  const outcome = await deliverPelagoReworkTurn({
    deps,
    assignee,
    record,
    rejected,
    callerBot: input.callerBot,
    feedback: input.feedback,
    nextRevision,
    now
  })
  rejected = outcome.rejected
  const { deliveryError } = outcome
  deps.notifyChanged()
  await deps.syncDelegationBriefingCard?.(rejected).catch(() => undefined)
  await deps.emitEvent({
    type: deliveryError ? 'delegation.failed' : 'delegation.rejected',
    source: input.callerBot ? `bot:${input.callerBot.id}` : 'owner',
    subject: rejected.delegationId,
    actorBotId: input.callerBot?.id,
    payload: { delegationId: rejected.delegationId, revisionCount: nextRevision },
    result: { status: rejected.status, revisionCount: nextRevision }
  })
  if (deliveryError) { throw deliveryError }
  return rejected
}
