// Fan-Out / Fan-In batch barrier, fail-fast circuit-breaker, and busy-superior batch deferral.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { moveWaitingTasks } from './pelago-delegation-after'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { buildBatchCompleteWakeMessageId } from './pelago-delegation-batch-incomplete'
import {
  persistOverflowSummaries,
  resolveHasSuperiorForDelegation,
  runBatchScopeLocked
} from './pelago-delegation-batch-interim'
import { answersAbout, noteAnswersTold } from './pelago-change-answers'
import { partsAsked } from './pelago-change-message'
import { sinceChangeLines } from './pelago-change-prompts'
import { askedForLines } from './pelago-order-original'
import { buildPelagoBatchCompletePrompt } from './pelago-delegation-prompts'
import { recordInitialFallbackReviewWatch } from './pelago-delegation-review-watchdog'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { stopMatter, withStopMark } from './pelago-matter-stop-runtime'
import { resolveLiveHashesForBatchWake } from './pelago-deliverable-checks-flow'
import { sendDelegationWakeWithExternalTaint } from './pelago-delegation-wake-guard'
import {
  ACTIVE_DELEGATION_STATUS_SET,
  isBatchDelegationPolicy,
  RECOVERABLE_DELEGATION_STATUSES,
  resolveSuperiorTargetForDelegation
} from './pelago-delegation-wake'

export type PelagoBatchBarrierStatus =
  | 'fired'
  | 'already_notified'
  | 'pending'
  | 'deferred'
  | 'not_batch'

/**
 * True zero-token batch circuit-breaker: when a `fail_fast_cancel` delegation fails or escalates,
 * cancels all still-active siblings in the same issuer/parent batch scope and interrupts their live turns.
 */
export async function abortBatchSiblingsOnFailFast(
  deps: PelagoSupervisorDeps,
  trigger: PelagoDelegationRecord,
  reason: string,
  now = Date.now()
): Promise<number> {
  if (trigger.notifyPolicy !== 'fail_fast_cancel' || !trigger.batchId) {
    return 0
  }
  const store = deps.store()
  const siblings = await store.listBatchDelegations({
    batchId: trigger.batchId,
    issuerBotId: trigger.issuerBotId,
    parentDelegationId: trigger.parentDelegationId
  })
  const cancelNote = `Batch fail-fast circuit-breaker triggered by ${trigger.delegationId}: ${reason.slice(0, 200)}`
  let canceledCount = 0
  for (const sib of siblings) {
    if (
      sib.delegationId === trigger.delegationId ||
      !RECOVERABLE_DELEGATION_STATUSES.includes(sib.status)
    ) {
      continue
    }
    const canceled = await store.updateDelegation(
      sib.delegationId,
      { status: 'canceled', feedback: cancelNote, settledAt: now, lastActivityAt: now, resultJson: withStopMark(sib.resultJson, { at: now, byBotId: null }) },
      now,
      RECOVERABLE_DELEGATION_STATUSES
    )
    if (!canceled) {
      continue
    }
    canceledCount += 1
    await stopMatter(deps, { at: now, by: null, root: canceled, reason: cancelNote }).catch((error: unknown) =>
      console.warn(`[pelago-org] could not stop all of ${canceled.delegationId}:`, error)
    )
    await deps.syncDelegationBriefingCard?.(canceled).catch(() => undefined)
    await deps.emitEvent({
      type: 'delegation.canceled',
      source: `batch:${trigger.batchId}`,
      subject: canceled.delegationId,
      actorBotId: trigger.assigneeBotId,
      payload: {
        delegationId: canceled.delegationId,
        batchId: trigger.batchId,
        assigneeBotId: canceled.assigneeBotId,
        failFastBy: trigger.delegationId
      },
      result: { ok: false, status: 'canceled', reason: cancelNote }
    })
  }
  if (canceledCount > 0) {
    deps.notifyChanged()
  }
  return canceledCount
}

/** Unlocked batch barrier helper; callers MUST already hold `runBatchScopeLocked(scope)`. */
export async function notifyBatchBarrierIfCompleteUnlocked(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  now = Date.now(),
  options?: { allowIncompleteTimeout?: boolean }
): Promise<PelagoBatchBarrierStatus> {
  if (!isBatchDelegationPolicy(delegation.notifyPolicy) || !delegation.batchId) {
    return 'not_batch'
  }
  const scope = {
    batchId: delegation.batchId,
    issuerBotId: delegation.issuerBotId,
    parentDelegationId: delegation.parentDelegationId
  }
  const store = deps.store()
  const parent = scope.parentDelegationId ? await store.getDelegation(scope.parentDelegationId) : null
  if (parent?.status === 'canceled') {
    // The task they were parts of was stopped: nobody waits for them any more.
    return 'already_notified'
  }
  const siblings = await store.listBatchDelegations(scope)
  if (siblings.length === 0) {
    return 'pending'
  }
  if (siblings.some((item) => item.batchNotifiedAt !== null)) {
    return 'already_notified'
  }
  const expectedCount = siblings.reduce(
    (max, item) =>
      typeof item.expectedCount === 'number' && item.expectedCount > max ? item.expectedCount : max,
    0
  )
  const failFastTriggered =
    siblings.some((item) => item.notifyPolicy === 'fail_fast_cancel') &&
    siblings.some((item) => item.status === 'failed' || item.status === 'escalated')
  const missingExpectedCount =
    expectedCount > siblings.length ? expectedCount - siblings.length : 0
  if (
    (missingExpectedCount > 0 && !failFastTriggered && !options?.allowIncompleteTimeout) ||
    siblings.some((item) => ACTIVE_DELEGATION_STATUS_SET.has(item.status))
  ) {
    return 'pending'
  }
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const target = resolveSuperiorTargetForDelegation(bots, delegation, departments)
  if (
    target.bot &&
    !failFastTriggered &&
    !options?.allowIncompleteTimeout &&
    siblings.some((item) => item.notifyPolicy === 'batch_all') &&
    Boolean(await deps.isSuperiorBusyWithDelegation?.(target.bot, target.sessionId, delegation))
  ) {
    // Defer Batch Complete while the superior is mid-turn (e.g. reviewing an interim item) so accept/reject settles first.
    deps.armWatchdog?.()
    return 'deferred'
  }
  const asked = await partsAsked(store)
  if (siblings.some(({ delegationId }) => asked.has(delegationId)) && !failFastTriggered && !options?.allowIncompleteTimeout) {
    // Something changed after a part came in, and its maker looks at it again: the last answer fires this.
    deps.armWatchdog?.()
    return 'deferred'
  }
  const claimed = await store.claimBatchNotification({
    ...scope,
    now,
    delegationIds: siblings.map((item) => item.delegationId)
  })
  if (!claimed) {
    return 'already_notified'
  }
  if (target.bot) {
    const botsById = new Map(bots.map((bot) => [bot.id, bot.name]))
    const enrichedSiblings = await persistOverflowSummaries(deps, siblings, bots, departments, now)
    await deps
      .withdrawQueuedBatchInterimWakes?.(target.bot, target.sessionId, delegation.batchId)
      .catch(() => undefined)
    const hasSuperior = await resolveHasSuperiorForDelegation(
      deps,
      bots,
      target.bot,
      departments,
      delegation.parentDelegationId
    )
    const liveHashesByDelegationId = await resolveLiveHashesForBatchWake(enrichedSiblings)
    const messageId = buildBatchCompleteWakeMessageId(scope, enrichedSiblings, now)
    const answers = await answersAbout(store, enrichedSiblings)
    const usesTools = callsPelagoTools(target.bot.agent, target.sessionId ?? target.bot.chatSessionId)
    try {
      await sendDelegationWakeWithExternalTaint(
        deps,
        target.bot,
        target.sessionId,
        buildPelagoBatchCompletePrompt(delegation.batchId, enrichedSiblings, botsById, {
          useNativeCollabTools: usesTools,
          liveHashesByDelegationId,
          askedFor: [...sinceChangeLines(answers), ...(await askedForLines(store, delegation))],
          hasSuperior,
          ...(options?.allowIncompleteTimeout && missingExpectedCount > 0
            ? { missingExpectedCount }
            : {})
        }),
        { messageId },
        enrichedSiblings
      )
      await noteAnswersTold(store, answers, now)
    } catch (error) {
      await Promise.resolve(store.unclaimBatchNotification({ ...scope, claimedAt: now })).catch(
        () => 0
      )
      throw error
    }
  }
  if (!target.bot || target.bot.id !== delegation.issuerBotId) {
    for (const sib of siblings) {
      if (sib.status === 'submitted' && sib.issuerBotId !== null) {
        await recordInitialFallbackReviewWatch(deps, sib, target.bot, bots, now)
      }
    }
  }
  await deps.emitEvent({
    type: 'delegation.batch.completed',
    source: `batch:${delegation.batchId}`,
    subject: delegation.batchId,
    actorBotId: delegation.assigneeBotId,
    payload: {
      batchId: delegation.batchId,
      total: siblings.length,
      delegationIds: siblings.map((item) => item.delegationId)
    },
    result: {
      ok: siblings.every((item) => item.status === 'submitted' || item.status === 'accepted'),
      total: siblings.length
    }
  })
  return 'fired'
}

/** Atomically checks & fires the batch barrier once all scoped siblings have settled. */
export async function notifyBatchBarrierIfComplete(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  now = Date.now(),
  options?: { allowIncompleteTimeout?: boolean }
): Promise<PelagoBatchBarrierStatus> {
  // What waited for this one begins, or is given up, before anybody counts who is still at work.
  await moveWaitingTasks(deps, now)
  if (!isBatchDelegationPolicy(delegation.notifyPolicy) || !delegation.batchId) {
    return 'not_batch'
  }
  const scope = {
    batchId: delegation.batchId,
    issuerBotId: delegation.issuerBotId,
    parentDelegationId: delegation.parentDelegationId
  }
  return runBatchScopeLocked(scope, () =>
    notifyBatchBarrierIfCompleteUnlocked(deps, delegation, now, options)
  )
}
