// Superior wake routing and Fan-Out / Fan-In batch barrier notifications for Pelago delegations.
import type { Bot } from '../../../shared/bot-types'
import {
  PELAGO_TERMINAL_DELEGATION_STATUSES,
  type PelagoDelegationRecord,
  type PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { resolveEscalationTargetBot } from '../../../shared/ztc-bots/pelago-org-tree'
import {
  DELEGATION_BATCH_INLINE_SUMMARY_CHARS,
  mergeDelegationResultJson,
  parseDelegationDeliverables,
  persistFullDelegationReport
} from './pelago-delegation-deliverables'
import {
  buildPelagoBatchCompletePrompt,
  buildPelagoSuperiorWakePrompt,
  type PelagoSuperiorWakeKind
} from './pelago-delegation-prompts'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { recordInitialFallbackReviewWatch } from './pelago-delegation-review-watchdog'
import { buildDelegationWakeMessageId } from './pelago-delegation-wake-guard'
import {
  resolveLiveHashesForBatchWake,
  resolveLiveHashesForDelegationWake
} from './pelago-deliverable-checks-flow'

export const ACTIVE_DELEGATION_STATUS_SET = new Set<PelagoDelegationStatus>([
  'assigned',
  'in_progress',
  'rejected'
])

export const RECOVERABLE_DELEGATION_STATUSES: readonly PelagoDelegationStatus[] = [
  'assigned',
  'in_progress',
  'rejected',
  'stalled'
]

/** A failed run can still be finished later, when a subordinate's result wakes the employee again. */
export const REPORTABLE_DELEGATION_STATUSES: readonly PelagoDelegationStatus[] = [
  ...RECOVERABLE_DELEGATION_STATUSES,
  'failed'
]

/** Resolves the live superior bot AND safe target sessionId (never forwards a deleted/paused issuer's sessionId). */
export function resolveSuperiorTargetForDelegation(
  bots: readonly Bot[],
  delegation: PelagoDelegationRecord,
  departments?: readonly PelagoDepartmentRecord[]
): { bot: Bot | null; sessionId: string | null } {
  // Human Owner dispatched directly: UI & event stream notify the owner, never reroute to a subordinate bot.
  if (!delegation.issuerBotId) {
    return { bot: null, sessionId: null }
  }
  const issuer = bots.find((entry) => entry.id === delegation.issuerBotId)
  if (issuer && !issuer.paused) {
    return { bot: issuer, sessionId: delegation.issuerSessionId }
  }
  // Issuer was paused or deleted: escalate upward without passing the dead issuer's sessionId.
  const fallback =
    (issuer ? resolveEscalationTargetBot(bots, issuer.id, departments) : null) ??
    resolveEscalationTargetBot(bots, delegation.assigneeBotId, departments)
  return { bot: fallback, sessionId: null }
}

export async function wakeDelegationSuperior(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  kind: PelagoSuperiorWakeKind,
  detail: string
): Promise<void> {
  // Guard against stale/out-of-order wakes if the delegation already settled or moved to a newer revision.
  const latest = await Promise.resolve(deps.store().getDelegation(delegation.delegationId)).catch(
    () => null
  )
  if (
    latest &&
    (PELAGO_TERMINAL_DELEGATION_STATUSES.includes(latest.status) ||
      latest.revisionCount > delegation.revisionCount)
  ) {
    return
  }
  const effectiveDelegation = latest ?? delegation
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const target = resolveSuperiorTargetForDelegation(bots, effectiveDelegation, departments)
  const wakeNow = deps.now ? deps.now() : Date.now()
  const isSubmittedWake =
    effectiveDelegation.status === 'submitted' &&
    effectiveDelegation.issuerBotId !== null &&
    (kind === 'reported' || kind === 'auto_captured' || kind === 'late_recovery')
  if (!target.bot) {
    if (isSubmittedWake) {
      await recordInitialFallbackReviewWatch(deps, effectiveDelegation, null, bots, wakeNow)
    }
    return
  }
  const messageId = buildDelegationWakeMessageId(effectiveDelegation, kind, wakeNow)
  await deps
    .withdrawQueuedDelegationWakes?.(target.bot, target.sessionId, effectiveDelegation.delegationId, {
      keepMessageId: messageId
    })
    .catch(() => undefined)
  const assignee = bots.find((entry) => entry.id === effectiveDelegation.assigneeBotId)
  const liveHashes = await resolveLiveHashesForDelegationWake(effectiveDelegation)
  const prompt = buildPelagoSuperiorWakePrompt(
    effectiveDelegation,
    assignee?.name ?? effectiveDelegation.assigneeBotId,
    kind,
    detail,
    { useNativeCollabTools: target.bot.agent === 'pelago-direct', liveHashes }
  )
  await deps.sendToBotSession(target.bot, target.sessionId, prompt, { messageId })
  if (isSubmittedWake && target.bot.id !== effectiveDelegation.issuerBotId) {
    await recordInitialFallbackReviewWatch(deps, effectiveDelegation, target.bot, bots, wakeNow)
  }
}

export function isBatchDelegationPolicy(policy: PelagoDelegationRecord['notifyPolicy']): boolean {
  return policy === 'batch_all' || policy === 'fail_fast_cancel'
}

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
      { status: 'canceled', feedback: cancelNote, settledAt: now, lastActivityAt: now },
      now,
      RECOVERABLE_DELEGATION_STATUSES
    )
    if (!canceled) {
      continue
    }
    canceledCount += 1
    if (canceled.assigneeSessionId && deps.cancelSessionTurn) {
      await deps
        .cancelSessionTurn(canceled.assigneeSessionId, canceled.delegationId)
        .catch(() => undefined)
    }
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

export type PelagoBatchBarrierStatus = 'fired' | 'already_notified' | 'pending' | 'not_batch'

/** Atomically checks & fires the batch barrier once all scoped siblings have settled. */
export async function notifyBatchBarrierIfComplete(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  now = Date.now()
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
  const siblings = await store.listBatchDelegations(scope)
  const expectedCount = siblings.reduce(
    (max, item) =>
      typeof item.expectedCount === 'number' && item.expectedCount > max ? item.expectedCount : max,
    0
  )
  const failFastTriggered =
    siblings.some((item) => item.notifyPolicy === 'fail_fast_cancel') &&
    siblings.some((item) => item.status === 'failed' || item.status === 'escalated')
  if (
    siblings.length === 0 ||
    (expectedCount > 0 && siblings.length < expectedCount && !failFastTriggered) ||
    siblings.some((item) => ACTIVE_DELEGATION_STATUS_SET.has(item.status))
  ) {
    return 'pending'
  }
  const claimed = await store.claimBatchNotification({ ...scope, now })
  if (!claimed) {
    return 'already_notified'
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
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const target = resolveSuperiorTargetForDelegation(bots, delegation, departments)
  if (!target.bot) {
    return 'fired'
  }
  const botsById = new Map(bots.map((bot) => [bot.id, bot.name]))
  const botObjById = new Map(bots.map((bot) => [bot.id, bot]))
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const enrichedSiblings = await Promise.all(
    siblings.map(async (item) => {
      const text = item.summary?.trim() ?? ''
      if (
        text.length <= DELEGATION_BATCH_INLINE_SUMMARY_CHARS ||
        parseDelegationDeliverables(item.resultJson).fullReportPath
      ) {
        return item
      }
      const persistedPath = await persistFullDelegationReport({
        delegation: item,
        assigneeBot: botObjById.get(item.assigneeBotId) ?? null,
        issuerBot: item.issuerBotId ? (botObjById.get(item.issuerBotId) ?? null) : null,
        departments,
        fullText: text,
        botsRoot: deps.botsRoot,
        vaultSecrets
      })
      if (!persistedPath) {
        return item
      }
      const nextResultJson = mergeDelegationResultJson(item.resultJson, {
        fullReportPath: persistedPath
      })
      await store.updateDelegation(item.delegationId, { resultJson: nextResultJson }, now).catch(() => null)
      return { ...item, resultJson: nextResultJson }
    })
  )
  const liveHashesByDelegationId = await resolveLiveHashesForBatchWake(enrichedSiblings)
  await deps.sendToBotSession(
    target.bot,
    target.sessionId,
    buildPelagoBatchCompletePrompt(delegation.batchId, enrichedSiblings, botsById, {
      useNativeCollabTools: target.bot.agent === 'pelago-direct',
      liveHashesByDelegationId
    })
  )
  return 'fired'
}

export async function notifySuperiorOnDelegationSettlement(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  now = Date.now(),
  _options?: { previousStatus?: PelagoDelegationStatus }
): Promise<void> {
  if (delegation.status === 'submitted' && delegation.issuerBotId !== null) {
    deps.armWatchdog?.()
  }
  if (isBatchDelegationPolicy(delegation.notifyPolicy) && delegation.batchId) {
    const barrierStatus = await notifyBatchBarrierIfComplete(deps, delegation, now)
    // When a stalled or reworked sibling submits a real deliverable AFTER the batch barrier already fired,
    // send a late-recovery supplement wake instead of silently swallowing the deliverable.
    if (barrierStatus === 'already_notified' && delegation.status === 'submitted') {
      await wakeDelegationSuperior(
        deps,
        delegation,
        'late_recovery',
        delegation.summary ?? '(no summary)'
      )
    }
    return
  }
  await wakeDelegationSuperior(
    deps,
    delegation,
    delegation.autoCaptured ? 'auto_captured' : 'reported',
    delegation.summary ?? '(no summary)'
  )
}
