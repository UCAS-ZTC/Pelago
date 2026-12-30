// Question lifecycle handlers: 10-minute escalation sweep, unavailable bots, resume delivery, cancellation, and restart recovery.
import {
  deliverPendingAnswersForBot,
  finalizeDelegationWaitWindowIfIdle
} from './pelago-delegation-question-answer-delivery'
export { deliverPendingAnswersForBot }
import {
  advanceQuestionOneHop,
  deliverQuestionToCurrentTargetOrEscalate,
  isQuestionTargetChatReachable,
  QUESTION_ESCALATE_MS,
  withdrawQuestionWakesForHops
} from './pelago-delegation-question-routing'
import {
  trackOpenPipelineQuestionForSession,
  untrackOpenPipelineQuestionForSession
} from './pelago-delegation-question-session-state'
import { resolveDelegationQuestionWaiter } from './pelago-delegation-question-waiters'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { ACTIVE_DELEGATION_STATUS_SET, RECOVERABLE_DELEGATION_STATUSES } from './pelago-delegation-wake'

const ACTIVE_OR_STALLED_STATUSES = new Set([...ACTIVE_DELEGATION_STATUS_SET, 'stalled'])
const RECOVERABLE_SET = new Set<string>(RECOVERABLE_DELEGATION_STATUSES)

export async function closeAndWithdrawDelegationQuestions(
  deps: PelagoSupervisorDeps,
  delegationId: string,
  status: 'canceled' | 'closed',
  reason: string,
  now: number
): Promise<number> {
  const closed =
    (await deps
      .store()
      .closeOpenQuestionsForDelegation?.(delegationId, status, reason, now)) ?? []
  if (closed.length === 0) {
    return 0
  }
  const bots = deps.listBots()
  for (const q of closed) {
    untrackOpenPipelineQuestionForSession(q.askerSessionId, q.questionId)
    resolveDelegationQuestionWaiter(q.questionId, { kind: 'closed', reason })
    await withdrawQuestionWakesForHops(deps, q, bots)
  }
  const del = await deps.store().getDelegation(delegationId).catch(() => null)
  if (del && RECOVERABLE_SET.has(del.status) && del.waitingStartedAt != null) {
    await finalizeDelegationWaitWindowIfIdle(deps, del, now)
  }
  deps.notifyChanged()
  return closed.length
}

export async function closeAndWithdrawPipelineQuestions(
  deps: PelagoSupervisorDeps,
  pipelineRunId: string,
  status: 'canceled' | 'closed',
  reason: string,
  now: number
): Promise<number> {
  const closed =
    (await deps
      .store()
      .closeOpenQuestionsForPipelineRun?.(pipelineRunId, status, reason, now)) ?? []
  if (closed.length === 0) {
    return 0
  }
  const bots = deps.listBots()
  for (const q of closed) {
    untrackOpenPipelineQuestionForSession(q.askerSessionId, q.questionId)
    resolveDelegationQuestionWaiter(q.questionId, { kind: 'closed', reason })
    await withdrawQuestionWakesForHops(deps, q, bots)
  }
  deps.notifyChanged()
  return closed.length
}

/** Closes open questions for ONLY one workflow step without canceling sibling parallel branches. */
export async function closeAndWithdrawPipelineStepQuestions(
  deps: PelagoSupervisorDeps,
  pipelineRunId: string,
  pipelineStepId: string,
  status: 'canceled' | 'closed',
  reason: string,
  now: number
): Promise<number> {
  const closed =
    (await deps
      .store()
      .closeOpenQuestionsForPipelineStep?.(pipelineRunId, pipelineStepId, status, reason, now)) ?? []
  if (closed.length === 0) {
    return 0
  }
  const bots = deps.listBots()
  for (const q of closed) {
    untrackOpenPipelineQuestionForSession(q.askerSessionId, q.questionId)
    resolveDelegationQuestionWaiter(q.questionId, { kind: 'closed', reason })
    await withdrawQuestionWakesForHops(deps, q, bots)
  }
  deps.notifyChanged()
  return closed.length
}

export async function sweepOverdueDelegationQuestions(
  deps: PelagoSupervisorDeps,
  now: number
): Promise<number> {
  const store = deps.store()
  const open = await store.listDelegationQuestions({ openOnly: true, direction: 'upward', limit: 200 })
  if (open.length === 0) {
    return 0
  }
  const bots = deps.listBots()
  let touched = 0
  for (const q of open) {
    if (q.delegationId) {
      const del = await store.getDelegation(q.delegationId).catch(() => null)
      if (!del || !ACTIVE_OR_STALLED_STATUSES.has(del.status)) {
        await closeAndWithdrawDelegationQuestions(deps, q.delegationId, 'closed', 'delegation_settled', now)
        touched += 1
        continue
      }
    }
    if (q.sourceKind === 'pipeline_step' && q.pipelineRunId && deps.isPipelineRunActive) {
      const active = await deps.isPipelineRunActive(q.pipelineRunId).catch(() => true)
      if (!active) {
        await closeAndWithdrawPipelineQuestions(deps, q.pipelineRunId, 'closed', 'pipeline_ended', now)
        touched += 1
        continue
      }
    }
    if (q.askerBotId) {
      const asker = bots.find((entry) => entry.id === q.askerBotId)
      if (!asker || asker.paused) {
        const canceled = await store.updateDelegationQuestion(
          q.questionId,
          { status: 'canceled', closeReason: 'asker_unavailable' },
          now,
          ['open']
        )
        if (canceled) {
          untrackOpenPipelineQuestionForSession(canceled.askerSessionId, canceled.questionId)
          resolveDelegationQuestionWaiter(canceled.questionId, {
            kind: 'closed',
            reason: 'asker_unavailable'
          })
          await withdrawQuestionWakesForHops(deps, canceled, bots)
          touched += 1
        }
        continue
      }
    }
    if (!q.currentTargetBotId) {
      continue
    }
    const targetBot = bots.find((entry) => entry.id === q.currentTargetBotId) ?? null
    let reason: string | null = null
    let note: string | null = null
    if (!targetBot) {
      reason = 'target_deleted'
      note = 'The assigned manager is no longer on the team.'
    } else if (targetBot.paused) {
      reason = 'target_paused'
      note = `${targetBot.name} is paused.`
    } else if (!isQuestionTargetChatReachable(deps, targetBot, q.currentTargetSessionId)) {
      reason = 'chat_missing'
      note = `${targetBot.name}'s chat is no longer available.`
    } else if (now - q.targetAssignedAt >= QUESTION_ESCALATE_MS) {
      reason = 'timeout_10m'
      note = `${targetBot.name} did not answer within 10 minutes.`
    }
    if (!reason) {
      continue
    }
    const advanced = await advanceQuestionOneHop(deps, q, now, { reason, note })
    if (advanced) {
      await deliverQuestionToCurrentTargetOrEscalate(deps, advanced, now, { escalationNote: note })
      if (advanced.delegationId) {
        const del = await store.getDelegation(advanced.delegationId).catch(() => null)
        if (del) {
          await deps.syncDelegationBriefingCard?.(del).catch(() => undefined)
        }
      }
      touched += 1
    }
  }
  if (touched > 0) {
    deps.notifyChanged()
  }
  return touched
}

export async function handleBotUnavailableForQuestions(
  deps: PelagoSupervisorDeps,
  botId: string,
  now: number
): Promise<void> {
  const store = deps.store()
  const open = await store.listDelegationQuestions({ openOnly: true, limit: 200 })
  const bots = deps.listBots()
  for (const q of open) {
    if (q.askerBotId === botId && q.direction === 'upward') {
      const canceled = await store.updateDelegationQuestion(
        q.questionId,
        { status: 'canceled', closeReason: 'asker_unavailable' },
        now,
        ['open']
      )
      if (canceled) {
        untrackOpenPipelineQuestionForSession(canceled.askerSessionId, canceled.questionId)
        resolveDelegationQuestionWaiter(canceled.questionId, {
          kind: 'closed',
          reason: 'asker_unavailable'
        })
        await withdrawQuestionWakesForHops(deps, canceled, bots)
      }
      continue
    }
    if (q.currentTargetBotId === botId && q.direction === 'upward') {
      const target = bots.find((entry) => entry.id === botId)
      const note = target ? `${target.name} is paused or unavailable.` : 'The manager is no longer available.'
      const advanced = await advanceQuestionOneHop(deps, q, now, {
        reason: target ? 'target_paused' : 'target_deleted',
        note
      })
      if (advanced) {
        await deliverQuestionToCurrentTargetOrEscalate(deps, advanced, now, { escalationNote: note })
      }
    }
  }
}

export async function reconcileQuestionsOnStartup(
  deps: PelagoSupervisorDeps,
  now: number
): Promise<boolean> {
  await sweepOverdueDelegationQuestions(deps, now)
  await deliverPendingAnswersForBot(deps, undefined, now)
  const remaining = await deps
    .store()
    .listDelegationQuestions({ openOnly: true, direction: 'upward', limit: 200 })
  // Restore in-memory workflow-step waiting markers from SQLite so restarted steps do not time out.
  for (const q of remaining) {
    if (q.sourceKind === 'pipeline_step' && q.askerSessionId) {
      trackOpenPipelineQuestionForSession(q.askerSessionId, q.questionId)
    }
  }
  return remaining.some((q) => q.currentTargetBotId !== null)
}
