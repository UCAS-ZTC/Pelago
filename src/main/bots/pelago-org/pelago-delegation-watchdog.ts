// Stall watchdog sweep and unavailable-subordinate fail-fast escalation handlers.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { botHomeFolder } from '../bot-home'
import {
  callsPelagoTools,
  usesToolEntrancePromptFallback
} from '../ztc-shared/pelago-calls-tools'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { buildPelagoDirectivePrompt, buildPelagoRetryNote } from './pelago-delegation-prompts'
import { moveWaitingTasks } from './pelago-delegation-after'
import { botNames, orderContextOf } from './pelago-delegation-order'
import {
  type BatchIncompleteReminders,
  sweepAbandonedIncompleteBatches
} from './pelago-delegation-batch-incomplete'
import { flushPendingBatchInterimReviews } from './pelago-delegation-batch-interim'
import {
  resolveOptionalBotsRoot,
  sweepExpiredDelegationSharedFiles
} from './pelago-delegation-shared-files-cleanup'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import {
  SUBMITTED_REVIEW_ESCALATE_MS,
  SUBMITTED_REVIEW_REMIND_MS,
  sweepSubmittedPelagoDelegations
} from './pelago-delegation-review-watchdog'
import {
  closeAndWithdrawDelegationQuestions,
  handleBotUnavailableForQuestions,
  sweepOverdueDelegationQuestions
} from './pelago-delegation-question-lifecycle'
export {
  SUBMITTED_REVIEW_ESCALATE_MS,
  SUBMITTED_REVIEW_REMIND_MS,
  sweepSubmittedPelagoDelegations
}
import {
  ACTIVE_DELEGATION_STATUS_SET,
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  wakeDelegationSuperior
} from './pelago-delegation-wake'

export async function sweepStalledPelagoDelegations(
  deps: PelagoSupervisorDeps,
  now: number,
  withDelegationLock?: <T>(delegationId: string, fn: () => Promise<T>) => Promise<T>,
  reminders: BatchIncompleteReminders = new Map()
): Promise<PelagoDelegationRecord[]> {
  const store = deps.store()
  await moveWaitingTasks(deps, now)
  const candidates = await store.listStallCandidates(now)
  const updated: PelagoDelegationRecord[] = []
  const runLocked = <T>(delegationId: string, fn: () => Promise<T>): Promise<T> =>
    withDelegationLock ? withDelegationLock(delegationId, fn) : fn()

  for (const staleSnapshot of candidates) {
    await runLocked(staleSnapshot.delegationId, async () => {
      const candidate = await store.getDelegation(staleSnapshot.delegationId)
      if (
        !candidate ||
        !ACTIVE_DELEGATION_STATUS_SET.has(candidate.status) ||
        candidate.stallNotifiedAt !== null
      ) {
        return
      }
      // Never stall or retry a task waiting on an open upward question, active children, or workers.
      const hasOpenQuestion = await store.hasOpenQuestionForDelegation(
        candidate.delegationId,
        'upward'
      )
      if (hasOpenQuestion) {
        return
      }
      const hasOpenChildren = await store.hasOpenChildDelegations(candidate.delegationId)
      const hasActiveWorkers = Boolean(
        candidate.assigneeSessionId && deps.hasActiveWorkersForSession(candidate.assigneeSessionId)
      )
      if (hasOpenChildren || hasActiveWorkers) {
        await store.touchDelegationActivity(candidate.delegationId, now)
        return
      }
      const elapsedMin = Math.max(
        1,
        Math.round((now - candidate.lastActivityAt - (candidate.waitingPausedMs ?? 0)) / 60_000)
      )
      const stallErr = `No progress for ${elapsedMin} minutes (timeout ${Math.round(candidate.timeoutMs / 60_000)}m).`
      const assignee = deps.listBots().find((b) => b.id === candidate.assigneeBotId) ?? null
      if (assignee && !assignee.paused && deps.resolveDelegationRetry) {
        const retryRoute = await deps
          .resolveDelegationRetry(assignee, candidate, stallErr)
          .catch(() => null)
        if (retryRoute) {
          // Atomically claim escalationCount in SQLite BEFORE launching or canceling so concurrent turn hooks cannot duplicate escalation.
          const claimed = await store.updateDelegation(
            candidate.delegationId,
            {
              routingJson: JSON.stringify(retryRoute.meta),
              lastActivityAt: now
            },
            now,
            ['assigned', 'in_progress', 'rejected']
          )
          if (!claimed) {
            return
          }
          const oldSessionId = candidate.assigneeSessionId
          const issuer = candidate.issuerBotId
            ? (deps.listBots().find((b) => b.id === candidate.issuerBotId) ?? null)
            : null
          const rootForStall = resolveOptionalBotsRoot(deps.botsRoot)
          const retryPrompt = `${buildPelagoDirectivePrompt(candidate, issuer, {
            order: { context: await orderContextOf(store, candidate), nameOf: botNames(deps.listBots()) },
            useNativeCollabTools: callsPelagoTools(retryRoute.bot.agent),
            fallbackCliReport: usesToolEntrancePromptFallback(retryRoute.bot.agent),
            issuerHome: issuer && issuer.folder && rootForStall ? botHomeFolder(issuer, rootForStall) : undefined
          })}\n\n${buildPelagoRetryNote(`Previous attempt stalled: ${stallErr}`)}`
          try {
            const retrySessionId = await deps.startSubordinateSession(
              assignee,
              retryPrompt,
              retryRoute
            )
            const retried = await store.updateDelegation(
              candidate.delegationId,
              {
                assigneeSessionId: retrySessionId,
                status: 'in_progress',
                stallNotifiedAt: null,
                lastError: null,
                routingJson: JSON.stringify(retryRoute.meta),
                lastActivityAt: now
              },
              now,
              ['assigned', 'in_progress', 'rejected']
            )
            if (retried) {
              // Cancel old stalled session ONLY AFTER committing retrySessionId so its interrupted turnEnded cannot clobber us.
              if (oldSessionId && oldSessionId !== retrySessionId) {
                await deps.cancelSessionTurn?.(oldSessionId).catch(() => undefined)
              }
              updated.push(retried)
              await deps.syncDelegationBriefingCard?.(retried).catch(() => undefined)
              await deps.emitEvent({
                type: 'delegation.escalated_tier',
                source: `bot:${candidate.assigneeBotId}`,
                subject: candidate.delegationId,
                actorBotId: candidate.assigneeBotId,
                payload: {
                  delegationId: candidate.delegationId,
                  reason: stallErr,
                  model: retryRoute.meta.model ?? null
                },
                result: { ok: true, status: 'in_progress' }
              })
              return
            }
            await deps.cancelSessionTurn?.(retrySessionId).catch(() => undefined)
          } catch {
            // Keep escalationCount claimed and fall through to standard stall handling.
          }
        }
      }
      const stalled = await store.updateDelegation(
        candidate.delegationId,
        {
          status: 'stalled',
          stallNotifiedAt: now,
          lastError: stallErr
        },
        now,
        ['assigned', 'in_progress', 'rejected']
      )
      if (!stalled) {
        return
      }
      updated.push(stalled)
      await deps.syncDelegationBriefingCard?.(stalled).catch(() => undefined)
      await deps.emitEvent({
        type: 'delegation.stalled',
        source: `bot:${candidate.assigneeBotId}`,
        subject: candidate.delegationId,
        actorBotId: candidate.assigneeBotId,
        payload: {
          delegationId: candidate.delegationId,
          elapsedMinutes: elapsedMin,
          reason: stalled.lastError ?? 'Timed out'
        },
        result: {
          ok: false,
          status: 'stalled',
          elapsedMinutes: elapsedMin,
          reason: stalled.lastError ?? 'Timed out'
        }
      })
      const stallReason = stalled.lastError ?? 'Timed out'
      await abortBatchSiblingsOnFailFast(deps, stalled, stallReason, now)
      const barrierStatus = await notifyBatchBarrierIfComplete(deps, stalled, now)
      if (
        barrierStatus !== 'fired' &&
        barrierStatus !== 'deferred' &&
        !(barrierStatus === 'already_notified' && stalled.revisionCount === 0)
      ) {
        await wakeDelegationSuperior(deps, stalled, 'stalled', stallReason)
      }
    })
  }
  if (updated.length > 0) {
    deps.notifyChanged()
  }
  await flushPendingBatchInterimReviews(deps, now)
  await sweepAbandonedIncompleteBatches(deps, now, reminders, (d, del, ts) =>
    notifyBatchBarrierIfComplete(d, del, ts, { allowIncompleteTimeout: true })
  )
  await sweepSubmittedPelagoDelegations(deps, now, withDelegationLock)
  await sweepOverdueDelegationQuestions(deps, now)
  await sweepExpiredDelegationSharedFiles(deps, now)
  await deps.sweepExpiredPeerHandoffSharedFiles?.(now).catch(() => 0)
  return updated
}

export async function handleUnavailableSubordinate(
  deps: PelagoSupervisorDeps,
  now: number,
  botId: string,
  reason: string
): Promise<void> {
  const store = deps.store()
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const safeReason = scrubDirectToolText(reason, vaultSecrets)
  const open = (await store.listDelegations({ botId, activeOnly: true })).filter(
    (item) => item.assigneeBotId === botId && ACTIVE_DELEGATION_STATUS_SET.has(item.status)
  )
  let changed = 0
  for (const item of open) {
    const escalated = await store.updateDelegation(
      item.delegationId,
      { status: 'escalated', lastError: safeReason, settledAt: now, lastActivityAt: now },
      now,
      ['assigned', 'in_progress', 'rejected']
    )
    if (!escalated) {
      continue
    }
    changed += 1
    await closeAndWithdrawDelegationQuestions(
      deps,
      escalated.delegationId,
      'canceled',
      'assignee_unavailable',
      now
    )
    if (escalated.assigneeSessionId && deps.cancelSessionTurn) {
      await deps
        .cancelSessionTurn(escalated.assigneeSessionId, escalated.delegationId)
        .catch(() => undefined)
    }
    if (escalated.parentDelegationId) {
      await store.touchDelegationActivity(escalated.parentDelegationId, now)
    }
    await deps.syncDelegationBriefingCard?.(escalated).catch(() => undefined)
    await deps.emitEvent({
      type: 'delegation.escalated',
      source: `bot:${botId}`,
      subject: item.delegationId,
      actorBotId: botId,
      payload: { delegationId: item.delegationId, reason: safeReason },
      result: { ok: false, status: 'escalated', reason: safeReason }
    })
    await abortBatchSiblingsOnFailFast(deps, escalated, safeReason, now)
    const barrierStatus = await notifyBatchBarrierIfComplete(deps, escalated, now)
    if (
      barrierStatus !== 'fired' &&
      barrierStatus !== 'deferred' &&
      !(barrierStatus === 'already_notified' && escalated.revisionCount === 0)
    ) {
      await wakeDelegationSuperior(deps, escalated, 'escalated', safeReason)
    }
  }
  if (changed > 0) {
    deps.notifyChanged()
  }
  await flushPendingBatchInterimReviews(deps, now)
  await sweepSubmittedPelagoDelegations(deps, now, undefined, { onlyTargetBotId: botId })
  await handleBotUnavailableForQuestions(deps, botId, now)
}
