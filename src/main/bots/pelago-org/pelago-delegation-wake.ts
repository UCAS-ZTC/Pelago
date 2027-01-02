// Superior wake routing and delegation settlement notifications (re-exporting batch barrier helpers).
import { askedForLines } from './pelago-order-original'
import { tellWhoeverGoesOn } from './pelago-delegation-after'
import { moveChangeChecks, noteHandedIn } from './pelago-change-check'
import type { Bot } from '../../../shared/bot-types'
import {
  PELAGO_TERMINAL_DELEGATION_STATUSES,
  type PelagoDelegationRecord,
  type PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { delegationReportReplacement } from '../../../shared/ztc-bots/pelago-delegation-correction'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { resolveEscalationTargetBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import {
  buildPelagoSuperiorWakePrompt,
  type PelagoSuperiorWakeKind
} from './pelago-delegation-prompts'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { refreshOpenPartsAbove } from './pelago-matter-open-parts'
import { recordInitialFallbackReviewWatch } from './pelago-delegation-review-watchdog'
import {
  buildDelegationWakeMessageId,
  sendDelegationWakeWithExternalTaint
} from './pelago-delegation-wake-guard'
import { resolveLiveHashesForDelegationWake } from './pelago-deliverable-checks-flow'
import {
  notifyOrQueueBatchInterimReview,
  resolveHasSuperiorForDelegation
} from './pelago-delegation-batch-interim'
import {
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  notifyBatchBarrierIfCompleteUnlocked,
  type PelagoBatchBarrierStatus
} from './pelago-delegation-batch-barrier'

export {
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  notifyBatchBarrierIfCompleteUnlocked,
  type PelagoBatchBarrierStatus
}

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

export function isBatchDelegationPolicy(policy: PelagoDelegationRecord['notifyPolicy']): boolean {
  return policy === 'batch_all' || policy === 'fail_fast_cancel'
}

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
    (kind === 'reported' ||
      kind === 'corrected_report' ||
      kind === 'auto_captured' ||
      kind === 'late_recovery')
  if (!target.bot) {
    if (isSubmittedWake && !effectiveDelegation.reviewWatch) {
      await recordInitialFallbackReviewWatch(deps, effectiveDelegation, null, bots, wakeNow)
    }
    return
  }
  const standing =
    kind === 'corrected_report' || kind === 'reported' ? delegationReportReplacement(effectiveDelegation) : null
  const messageId = buildDelegationWakeMessageId(
    effectiveDelegation,
    kind,
    wakeNow,
    standing ? `v${standing.version}` : undefined
  )
  await deps
    .withdrawQueuedDelegationWakes?.(target.bot, target.sessionId, effectiveDelegation.delegationId, {
      keepMessageId: messageId
    })
    .catch(() => undefined)
  const assignee = bots.find((entry) => entry.id === effectiveDelegation.assigneeBotId)
  const liveHashes = await resolveLiveHashesForDelegationWake(effectiveDelegation)
  const hasSuperior = await resolveHasSuperiorForDelegation(
    deps,
    bots,
    target.bot,
    departments,
    effectiveDelegation.parentDelegationId
  )
  const prompt = buildPelagoSuperiorWakePrompt(
    effectiveDelegation,
    assignee?.name ?? effectiveDelegation.assigneeBotId,
    kind,
    detail,
    {
      useNativeCollabTools: callsPelagoTools(target.bot.agent, target.sessionId ?? target.bot.chatSessionId),
      liveHashes,
      hasSuperior,
      ...(isSubmittedWake ? { askedFor: await askedForLines(deps.store(), effectiveDelegation) } : {})
    }
  )
  await sendDelegationWakeWithExternalTaint(
    deps,
    target.bot,
    target.sessionId,
    prompt,
    { messageId },
    [effectiveDelegation]
  )
  if (
    isSubmittedWake &&
    target.bot.id !== effectiveDelegation.issuerBotId &&
    // A correction passes nobody over a second time.
    !effectiveDelegation.reviewWatch
  ) {
    await recordInitialFallbackReviewWatch(deps, effectiveDelegation, target.bot, bots, wakeNow)
  }
}

export async function notifySuperiorOnDelegationSettlement(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  now = Date.now(),
  options?: {
    previousStatus?: PelagoDelegationStatus
    replacesEarlierReport?: boolean
    wasBatchNotifiedBefore?: boolean
  }
): Promise<void> {
  if (delegation.status === 'submitted' && delegation.issuerBotId !== null) {
    deps.armWatchdog?.()
  }
  if (delegation.status === 'submitted' && (delegation.revisionCount > 0 || options?.replacesEarlierReport)) {
    await tellWhoeverGoesOn(deps, delegation, now).catch((error: unknown) => {
      console.warn('[pelago-org] could not tell who goes on with a task that it was done again', error)
    })
  }
  await refreshOpenPartsAbove(deps, delegation, now).catch(() => undefined)
  const isToldWithOthers = delegation.status === 'submitted' && (await noteHandedIn(deps, delegation, now).catch(() => false))
  await moveChangeChecks(deps, now)
  if (isToldWithOthers) {
    // The answer to a change: whoever gave the task out gets it together with the others.
    return
  }
  if (isBatchDelegationPolicy(delegation.notifyPolicy) && delegation.batchId) {
    const barrierStatus = await notifyBatchBarrierIfComplete(deps, delegation, now)
    if (barrierStatus === 'deferred') {
      return
    }
    if (
      barrierStatus === 'pending' &&
      delegation.notifyPolicy === 'batch_all' &&
      delegation.status === 'submitted'
    ) {
      await notifyOrQueueBatchInterimReview(
        deps,
        delegation,
        now,
        options?.replacesEarlierReport
          ? { correctedIds: new Set([delegation.delegationId]) }
          : undefined
      )
    } else if (barrierStatus === 'already_notified' && delegation.status === 'submitted') {
      const fresh = await Promise.resolve(deps.store().getDelegation(delegation.delegationId)).catch(
        () => null
      )
      // Skip spurious late_recovery when a concurrent same-ms sibling already included this row in Batch Complete.
      const includedInConcurrentBatch =
        !options?.replacesEarlierReport &&
        options?.wasBatchNotifiedBefore === false &&
        fresh?.batchNotifiedAt !== null
      if (includedInConcurrentBatch) {
        return
      }
      await wakeDelegationSuperior(
        deps,
        delegation,
        options?.replacesEarlierReport ? 'corrected_report' : 'late_recovery',
        delegation.summary ?? '(no summary)'
      )
    }
    return
  }
  await wakeDelegationSuperior(
    deps,
    delegation,
    delegation.autoCaptured
      ? 'auto_captured'
      : options?.replacesEarlierReport
        ? 'corrected_report'
        : 'reported',
    delegation.summary ?? '(no summary)'
  )
}
