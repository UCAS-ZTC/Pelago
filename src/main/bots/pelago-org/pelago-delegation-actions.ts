// Delegation escalation, accept/reject/cancel, stall watchdog, and unavailable subordinate actions.
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoDelegationRecord,
  PelagoDelegationRevisionEntry,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { delegationReportVersion } from '../../../shared/ztc-bots/pelago-delegation-correction'
import { countedRevisions } from '../../../shared/ztc-bots/pelago-delegation-send-back'
import { matterStopMarkOf, type MatterStopResult, type OpenPartsChoice } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import { assertSawReport } from './pelago-delegation-accept-seen'
import { refreshSettledAncestorResults } from './pelago-delegation-ancestor-results'
import { applyAcceptanceToResultJson } from './pelago-deliverable-checks-flow'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { withdrawWakesAbout } from './pelago-delegation-stale-wakes'
import { deliverPelagoReworkTurn } from './pelago-delegation-turn-helpers'
import {
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete
} from './pelago-delegation-wake'
import { notifyMaxRevisionsEscalation } from './pelago-delegation-escalate'
import { closeAndWithdrawDelegationQuestions } from './pelago-delegation-question-lifecycle'
import { openPartsToStop } from './pelago-matter-open-parts'
import type { MatterLock } from './pelago-matter-stop'
import { matterStopPorts, stopMatter, withStopMark } from './pelago-matter-stop-runtime'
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
    /** The chat that answers, for the words of a refusal. */
    callerSessionId?: string
    delegationId: string
    action: 'accept' | 'reject' | 'cancel'
    feedback?: string
    note?: string
    allowedStatuses?: readonly PelagoDelegationStatus[]
    /** Which report the caller looked at; needed once it was corrected. */
    reportVersion?: number
    /** Accepting: what becomes of parts that are still open; needed when there are any. */
    openParts?: OpenPartsChoice
    lock?: MatterLock
    /** What a stop reached, and what it could not. */
    onStopped?: (result: MatterStopResult) => void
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

  const withdrawStaleWakes = (targetRecord: PelagoDelegationRecord): Promise<void> =>
    withdrawWakesAbout(deps, bots, departments, record, targetRecord)

  if (input.action === 'accept' || input.action === 'cancel') {
    const allowed =
      input.allowedStatuses ??
      (input.action === 'accept' ? ACCEPTABLE_STATUSES : CANCELABLE_STATUSES)
    const status = input.action === 'accept' ? 'accepted' : 'canceled'
    const stopsAgain = status === 'canceled' && record.status === 'canceled'
    if (status === 'accepted' && allowed.includes(record.status)) {
      assertSawReport(record, input.reportVersion, input.callerBot, input.callerSessionId)
    }
    const partsToStop =
      status === 'accepted' && allowed.includes(record.status)
        ? await openPartsToStop(deps, record, input.openParts, input.callerBot)
        : []
    const stopMark = { at: now, byBotId: input.callerBot?.id ?? null }
    const stopInput = { at: now, by: input.callerBot, reason: input.feedback, lock: input.lock }
    if (stopsAgain) {
      // Nothing to change in the record: whatever still goes on below it ends now.
      const again = await stopMatter(deps, { ...stopInput, at: matterStopMarkOf(record)?.at ?? now, root: record })
      input.onStopped?.(again)
      return (await store.getDelegation(record.delegationId)) ?? record
    }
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
    const settledJson = nextResultJson !== undefined ? nextResultJson : record.resultJson
    const acceptPatch =
      status === 'canceled'
        ? { resultJson: withStopMark(settledJson, stopMark) }
        : partsToStop.length > 0
          ? { resultJson: withStopMark(settledJson, { ...stopMark, belowOnly: true }) }
          : nextResultJson !== undefined
            ? { resultJson: nextResultJson }
            : {}
    const ownChat = status === 'canceled' ? record.assigneeSessionId : null
    const ports = matterStopPorts(deps)
    const closesChat = ownChat !== null && !ports.isSharedChat(ownChat)
    if (closesChat) {
      // First of all: whoever works in it hands out nothing new from here on.
      ports.closeChat(ownChat)
    }
    const settled = await store.updateDelegation(
      record.delegationId,
      { status, feedback: nextFeedback, ...acceptPatch, settledAt: now, lastActivityAt: now },
      now,
      allowed,
      // A correction that came in since the line above is not accepted with it.
      status === 'accepted' ? delegationReportVersion(record) : undefined
    )
    if (!settled) {
      if (closesChat) { ports.reopenChat(ownChat) }
      const latest = status === 'accepted' ? await store.getDelegation(record.delegationId) : null
      if (latest && allowed.includes(latest.status)) { assertSawReport(latest, input.reportVersion, input.callerBot, input.callerSessionId) }
      throw new Error(
        `Cannot ${input.action} delegation ${record.delegationId} from status "${record.status}".`
      )
    }
    if (status === 'canceled' || partsToStop.length > 0) {
      const belowOnly = status === 'accepted' ? { belowOnly: true } : {}
      const stopped = await stopMatter(deps, { ...stopInput, ...belowOnly, root: settled })
      input.onStopped?.(stopped)
      if (status === 'accepted') { await refreshSettledAncestorResults(deps, settled.delegationId, now) }
    }
    revokeMatterRequestGrantsForDelegation(settled.delegationId)
    const qStatus = status === 'canceled' ? 'canceled' : 'closed'
    const qReason = status === 'canceled' ? 'delegation_canceled' : 'delegation_accepted'
    await closeAndWithdrawDelegationQuestions(deps, settled.delegationId, qStatus, qReason, now)
    await withdrawStaleWakes(settled)
    if (settled.parentDelegationId) {
      await store.touchDelegationActivity(settled.parentDelegationId, now)
      await refreshSettledAncestorResults(deps, settled.parentDelegationId, now)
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
      await notifyBatchBarrierIfComplete(deps, settled, now)
    }
    return settled
  }

  if (!REJECTABLE_STATUSES.includes(record.status)) {
    throw new Error(
      `Cannot reject delegation ${record.delegationId} from status "${record.status}".`
    )
  }

  if (input.callerBot && !input.feedback?.trim()) {
    throw new Error(
      `Not sent back: say in \`feedback\` what is wrong with ${record.delegationId}, where, and what you compared it with. If nothing in it has to change, leave it as it is or accept it.`
    )
  }
  const nextRevision = record.revisionCount + 1
  if (countedRevisions(record) + 1 > record.maxRevisions) {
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
    REJECTABLE_STATUSES,
    // What goes into the history must be the report that stands.
    delegationReportVersion(record)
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
