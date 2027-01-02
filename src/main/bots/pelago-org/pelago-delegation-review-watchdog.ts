// Submitted-delegation review reminder & upward escalation watchdog (runs inside the existing delegation watchdog).
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoDelegationRecord,
  PelagoDelegationReviewWatchState
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { buildPelagoSuperiorWakePrompt } from './pelago-delegation-prompts'
import { lastAnswerFor } from './pelago-delegation-review-pause'
import { targetReportsToSuperiorBot } from './pelago-delegation-batch-interim-prompt'
import { escalateReviewToSuperiorOrOwner } from './pelago-delegation-review-escalation'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import {
  buildDelegationWakeMessageId,
  sendDelegationWakeWithExternalTaint
} from './pelago-delegation-wake-guard'
import { resolveLiveHashesForDelegationWake } from './pelago-deliverable-checks-flow'

/** Wait before reminding an idle superior who has not accepted or rejected a submitted delegation. */
export const SUBMITTED_REVIEW_REMIND_MS = 10 * 60_000
/** Wait after reminding (or escalating to) a superior before escalating one level upward. */
export const SUBMITTED_REVIEW_ESCALATE_MS = 30 * 60_000

/** Records initial fallback escalation when a direct superior was already paused/deleted at submission time. */
export async function recordInitialFallbackReviewWatch(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  targetBot: Bot | null,
  bots: readonly Bot[],
  now: number
): Promise<void> {
  if (delegation.status !== 'submitted' || !delegation.issuerBotId) {
    return
  }
  const store = deps.store()
  if (targetBot && targetBot.id !== delegation.issuerBotId) {
    const watch: PelagoDelegationReviewWatchState = {
      currentTarget: targetBot.id,
      lastNotifiedAt: now,
      stage: 'escalated',
      notifiedTargets: [delegation.issuerBotId, targetBot.id]
    }
    await store
      .updateDelegation(
        delegation.delegationId,
        { reviewWatchJson: JSON.stringify(watch), lastActivityAt: delegation.lastActivityAt },
        now,
        ['submitted']
      )
      .catch(() => null)
    return
  }
  if (!targetBot) {
    const issuer = bots.find((entry) => entry.id === delegation.issuerBotId) ?? null
    const assignee = bots.find((entry) => entry.id === delegation.assigneeBotId) ?? null
    await escalateReviewToSuperiorOrOwner({
      deps,
      fresh: delegation,
      now,
      bots,
      departments: deps.listDepartments ? await deps.listDepartments() : undefined,
      currentTargetId: delegation.issuerBotId,
      currentBot: issuer,
      assigneeName: assignee?.name ?? delegation.assigneeBotId,
      notifiedSet: new Set(),
      superiorUnavailable: true,
      elapsedMin: 0
    })
  }
}

/** Sweeps submitted bot-issued delegations: reminds idle superior once, then escalates one level at a time up to Owner. */
export async function sweepSubmittedPelagoDelegations(
  deps: PelagoSupervisorDeps,
  now: number,
  withDelegationLock?: <T>(delegationId: string, fn: () => Promise<T>) => Promise<T>,
  options?: { onlyTargetBotId?: string }
): Promise<number> {
  const store = deps.store()
  const candidates = await store.listSubmittedReviewCandidates()
  const runLocked = <T>(delegationId: string, fn: () => Promise<T>): Promise<T> =>
    withDelegationLock ? withDelegationLock(delegationId, fn) : fn()
  let nudged = 0

  for (const snapshot of candidates) {
    await runLocked(snapshot.delegationId, async () => {
      const fresh = await store.getDelegation(snapshot.delegationId)
      if (
        !fresh ||
        fresh.status !== 'submitted' ||
        !fresh.issuerBotId ||
        fresh.reviewWatch?.stage === 'owner_notified'
      ) {
        return
      }
      if (
        fresh.notifyPolicy !== 'each' &&
        !fresh.batchNotifiedAt &&
        fresh.interimNotifiedRevision === null
      ) {
        return
      }
      const watch = fresh.reviewWatch ?? null
      const currentTargetId = watch?.currentTarget ?? fresh.issuerBotId
      if (options?.onlyTargetBotId && currentTargetId !== options.onlyTargetBotId) {
        return
      }
      const bots = deps.listBots()
      const departments = deps.listDepartments ? await deps.listDepartments() : undefined
      const currentBot = bots.find((entry) => entry.id === currentTargetId) ?? null
      const assignee = bots.find((entry) => entry.id === fresh.assigneeBotId) ?? null
      const assigneeName = assignee?.name ?? fresh.assigneeBotId
      const notifiedSet = new Set<string>(watch?.notifiedTargets ?? [])
      const baseTime = Math.max(fresh.settledAt ?? fresh.updatedAt, fresh.batchNotifiedAt ?? 0)
      const elapsedMin = Math.max(1, Math.round((now - baseTime) / 60_000))

      if (!currentBot || currentBot.paused) {
        if (
          await escalateReviewToSuperiorOrOwner({
            deps,
            fresh,
            now,
            bots,
            departments,
            currentTargetId,
            currentBot,
            assigneeName,
            notifiedSet,
            superiorUnavailable: true,
            elapsedMin
          })
        ) {
          nudged += 1
        }
        return
      }

      const targetSessionId =
        currentTargetId === fresh.issuerBotId ? fresh.issuerSessionId : null
      const answered = await lastAnswerFor(store, fresh, currentTargetId)
      if (answered === 'open') {
        return
      }

      if (!watch) {
        if (now - Math.max(baseTime, answered) < SUBMITTED_REVIEW_REMIND_MS) {
          return
        }
        if (await deps.isSuperiorBusyWithDelegation?.(currentBot, targetSessionId, fresh)) {
          return
        }
        const nextWatch: PelagoDelegationReviewWatchState = {
          currentTarget: currentBot.id,
          lastNotifiedAt: now,
          stage: 'reminded',
          notifiedTargets: [currentBot.id]
        }
        const claimed = await store.updateDelegation(
          fresh.delegationId,
          { reviewWatchJson: JSON.stringify(nextWatch), lastActivityAt: fresh.lastActivityAt },
          now,
          ['submitted']
        )
        if (!claimed) {
          return
        }
        const summaryTail = claimed.summary?.trim() ? `\n\nSummary:\n${claimed.summary.trim()}` : ''
        const detail = `${assigneeName} handed in this work ${elapsedMin} minutes ago and it is still waiting for your review.${summaryTail}`
        const messageId = buildDelegationWakeMessageId(claimed, 'review_reminder', now, currentBot.id)
        const parentDel = claimed.parentDelegationId
          ? await store.getDelegation(claimed.parentDelegationId).catch(() => null)
          : null
        const liveHashes = await resolveLiveHashesForDelegationWake(claimed)
        const prompt = buildPelagoSuperiorWakePrompt(
          claimed,
          assigneeName,
          'review_reminder',
          detail,
          {
            useNativeCollabTools: callsPelagoTools(currentBot.agent, targetSessionId ?? currentBot.chatSessionId),
            hasSuperior: targetReportsToSuperiorBot(bots, currentBot, departments, parentDel),
            liveHashes
          }
        )
        await sendDelegationWakeWithExternalTaint(
          deps,
          currentBot,
          targetSessionId,
          prompt,
          { messageId },
          [claimed]
        )
        await deps.emitEvent({
          type: 'delegation.review_reminded',
          source: 'pelago-watchdog',
          subject: claimed.delegationId,
          actorBotId: currentBot.id,
          payload: {
            delegationId: claimed.delegationId,
            superiorBotId: currentBot.id,
            elapsedMinutes: elapsedMin
          },
          result: { ok: true, status: 'submitted', remindedBotId: currentBot.id }
        })
        nudged += 1
        return
      }

      if (now - Math.max(watch.lastNotifiedAt, answered) < SUBMITTED_REVIEW_ESCALATE_MS) {
        return
      }
      if (await deps.isSuperiorBusyWithDelegation?.(currentBot, targetSessionId, fresh)) {
        return
      }
      if (
        await escalateReviewToSuperiorOrOwner({
          deps,
          fresh,
          now,
          bots,
          departments,
          currentTargetId,
          currentBot,
          assigneeName,
          notifiedSet,
          superiorUnavailable: false,
          elapsedMin
        })
      ) {
        nudged += 1
      }
    })
  }
  if (nudged > 0) {
    deps.notifyChanged()
  }
  return nudged
}
