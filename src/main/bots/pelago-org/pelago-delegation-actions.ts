// Delegation escalation, accept/reject/cancel, stall watchdog, and unavailable subordinate actions.
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import { isOrgAncestor, resolveEscalationTargetBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { parseDelegationResultObject } from './pelago-delegation-deliverables'
import { buildPelagoEscalationPrompt } from './pelago-delegation-prompts'
import { applySubtreeDeliverableRollupToResult } from './pelago-delegation-rollup'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { deliverPelagoReworkTurn } from './pelago-delegation-turn-helpers'
import {
  RECOVERABLE_DELEGATION_STATUSES,
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  resolveSuperiorTargetForDelegation,
  wakeDelegationSuperior
} from './pelago-delegation-wake'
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

export async function escalatePelagoDelegation(
  deps: PelagoSupervisorDeps,
  now: number,
  input: {
    callerBot: Bot
    callerSessionId?: string
    delegationId?: string
    reason: string
    severity?: 'warn' | 'blocker'
  }
): Promise<{ targetBot: Bot | null; delegation: PelagoDelegationRecord | null }> {
  const store = deps.store()
  const record = input.delegationId
    ? await store.getDelegation(input.delegationId)
    : input.callerSessionId
      ? await store.findActiveDelegationBySession(input.callerSessionId)
      : null
  if (input.delegationId && !record) {
    throw new Error(`Delegation not found: ${input.delegationId}`)
  }
  if (record && record.assigneeBotId !== input.callerBot.id) {
    throw new Error(`Delegation ${record.delegationId} is assigned to another bot.`)
  }
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const safeReason = scrubDirectToolText(input.reason, vaultSecrets)
  const severity = input.severity ?? 'blocker'
  let updated: PelagoDelegationRecord | null = record
  if (record) {
    if (severity === 'warn') {
      // Warning escalations notify the superior while keeping the delegation active for final harvest.
      updated =
        (await store.updateDelegation(
          record.delegationId,
          { lastError: safeReason, lastActivityAt: now },
          now,
          RECOVERABLE_DELEGATION_STATUSES
        )) ?? record
    } else {
      const transitioned = await store.updateDelegation(
        record.delegationId,
        { status: 'escalated', lastError: safeReason, settledAt: now, lastActivityAt: now },
        now,
        RECOVERABLE_DELEGATION_STATUSES
      )
      if (!transitioned) {
        throw new Error(
          `Delegation ${record.delegationId} is already in status "${record.status}" and cannot be escalated.`
        )
      }
      updated = transitioned
    }
    if (updated.parentDelegationId) {
      await store.touchDelegationActivity(updated.parentDelegationId, now)
    }
  }

  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const target = updated
    ? resolveSuperiorTargetForDelegation(bots, updated, departments)
    : { bot: resolveEscalationTargetBot(bots, input.callerBot.id, departments), sessionId: null }

  deps.notifyChanged()
  if (updated) {
    await deps.syncDelegationBriefingCard?.(updated).catch(() => undefined)
  }
  await deps.emitEvent({
    type: 'delegation.escalated',
    source: `bot:${input.callerBot.id}`,
    subject: updated?.delegationId ?? input.callerBot.id,
    actorBotId: input.callerBot.id,
    payload: {
      delegationId: updated?.delegationId ?? null,
      targetBotId: target.bot?.id ?? null,
      severity
    },
    result: { ok: false, status: severity === 'warn' ? 'warn' : 'escalated', reason: safeReason }
  })

  let suppressDirectWake = false
  if (updated && severity === 'blocker') {
    await abortBatchSiblingsOnFailFast(deps, updated, safeReason, now)
    const barrierStatus = await notifyBatchBarrierIfComplete(deps, updated, now)
    suppressDirectWake =
      barrierStatus === 'fired' ||
      (barrierStatus === 'already_notified' && updated.revisionCount === 0)
  }
  if (target.bot && !suppressDirectWake) {
    const prompt = buildPelagoEscalationPrompt(
      input.callerBot.name,
      severity,
      safeReason,
      updated?.delegationId ?? null
    )
    await deps.sendToBotSession(target.bot, target.sessionId, prompt)
  }
  return { targetBot: target.bot, delegation: updated }
}

export async function actOnPelagoDelegation(
  deps: PelagoSupervisorDeps,
  now: number,
  input: {
    callerBot: Bot | null
    delegationId: string
    action: 'accept' | 'reject' | 'cancel'
    feedback?: string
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

  if (input.action === 'accept' || input.action === 'cancel') {
    const allowed = input.action === 'accept' ? ACCEPTABLE_STATUSES : CANCELABLE_STATUSES
    const status = input.action === 'accept' ? 'accepted' : 'canceled'
    const settled = await store.updateDelegation(
      record.delegationId,
      { status, feedback: input.feedback ?? null, settledAt: now, lastActivityAt: now },
      now,
      allowed
    )
    if (!settled) {
      throw new Error(
        `Cannot ${input.action} delegation ${record.delegationId} from status "${record.status}".`
      )
    }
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
      payload: { delegationId: settled.delegationId, assigneeBotId: settled.assigneeBotId },
      result: { ok: status === 'accepted', status }
    })
    if (status === 'canceled') {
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
    if (barrierStatus !== 'fired' && !(barrierStatus === 'already_notified' && escalated.revisionCount === 0)) {
      await wakeDelegationSuperior(deps, escalated, 'escalated', reason)
    }
    return escalated
  }

  const assignee = bots.find((entry) => entry.id === record.assigneeBotId)
  if (!assignee || assignee.paused) {
    throw new Error(`Cannot request rework on ${record.delegationId}: assignee is currently paused or unavailable.`)
  }
  let rejected = await store.updateDelegation(
    record.delegationId,
    {
      status: 'in_progress', revisionCount: nextRevision, summary: null, resultJson: null,
      feedback: input.feedback ?? 'Rework requested.', lastError: null, stallNotifiedAt: null,
      settledAt: null, lastActivityAt: now, revisionStartedAt: now
    },
    now,
    REJECTABLE_STATUSES
  )
  if (!rejected) { throw new Error(`Delegation ${record.delegationId} state changed concurrently.`) }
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
