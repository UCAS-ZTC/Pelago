// Delivery helpers for delegation question answers (including fresh-session replacement & pause-resume flush).
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import { botHomeFolder } from '../bot-home'
import {
  callsPelagoTools,
  usesToolEntrancePromptFallback
} from '../ztc-shared/pelago-calls-tools'
import { markNextTurnReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import { isAskingTurnUnfinished, markAnswerBehindTurn, unmarkAnswerBehindTurn } from './pelago-delegation-answer-behind-turn'
import { buildPelagoDirectivePrompt } from './pelago-delegation-prompts'
import { botNames } from './pelago-delegation-order'
import { orderContextToGive } from './pelago-order-origin'
import {
  buildAssigneeReplyPrompt,
  buildDelegationAnswerPrompt,
  buildQuestionAnswerMessageId
} from './pelago-delegation-question-prompts'
import { sendQuestionMessage } from './pelago-delegation-question-routing'
import { resolveOptionalBotsRoot } from './pelago-delegation-shared-files-cleanup'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { RECOVERABLE_DELEGATION_STATUSES } from './pelago-delegation-wake'
import { PELAGO_OWNER_ORIGIN_LABEL } from '../../../shared/orchestration/workers/dispatched-worker-attention'

export function resolveQuestionAnswererName(
  bots: readonly Bot[],
  answeredByBotId: string | null
): string {
  if (!answeredByBotId) {
    return PELAGO_OWNER_ORIGIN_LABEL
  }
  return bots.find((b) => b.id === answeredByBotId)?.name ?? answeredByBotId
}

export async function finalizeDelegationWaitWindowIfIdle(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  now: number,
  extra?: { assigneeSessionId?: string | null }
): Promise<PelagoDelegationRecord> {
  const store = deps.store()
  const stillWaiting =
    (await store.hasOpenQuestionForDelegation?.(delegation.delegationId, 'upward')) ?? false
  if (stillWaiting) {
    if (extra?.assigneeSessionId && extra.assigneeSessionId !== delegation.assigneeSessionId) {
      return (
        (await store.updateDelegation(
          delegation.delegationId,
          {
            assigneeSessionId: extra.assigneeSessionId,
            lastActivityAt: delegation.lastActivityAt
          },
          now,
          RECOVERABLE_DELEGATION_STATUSES
        )) ?? delegation
      )
    }
    return delegation
  }
  const waitStart = delegation.waitingStartedAt ?? null
  const deltaMs = waitStart !== null ? Math.max(0, now - waitStart) : 0
  const nextPausedMs = (delegation.waitingPausedMs ?? 0) + deltaMs
  return (
    (await store.updateDelegation(
      delegation.delegationId,
      {
        ...(extra?.assigneeSessionId ? { assigneeSessionId: extra.assigneeSessionId } : {}),
        lastActivityAt: delegation.lastActivityAt,
        stallNotifiedAt: null,
        waitingPausedMs: nextPausedMs,
        waitingStartedAt: null
      },
      now,
      RECOVERABLE_DELEGATION_STATUSES
    )) ?? delegation
  )
}

export type AnswerDeliveryOutcome =
  | { delivered: true; sessionId: string | null; replacedSession: boolean }
  | { delivered: false; error: string }

async function buildContinueInFreshChatPrompt(args: {
  deps: PelagoSupervisorDeps
  delegation: PelagoDelegationRecord
  question: PelagoDelegationQuestionRecord
  askerBot: Bot
  answererLabel: string
  answerText: string
  tainted: boolean
}): Promise<string> {
  const bots = args.deps.listBots()
  const issuer = args.delegation.issuerBotId
    ? (bots.find((b) => b.id === args.delegation.issuerBotId) ?? null)
    : null
  const root = resolveOptionalBotsRoot(args.deps.botsRoot)
  const directive = buildPelagoDirectivePrompt(args.delegation, issuer, {
    order: {
      context: await orderContextToGive(args.deps.store(), args.delegation),
      nameOf: botNames(bots)
    },
    useNativeCollabTools: callsPelagoTools(args.askerBot.agent),
    fallbackCliReport: usesToolEntrancePromptFallback(args.askerBot.agent),
    issuerHome: issuer && issuer.folder && root ? botHomeFolder(issuer, root) : undefined
  })
  const answerBlock = buildDelegationAnswerPrompt({
    question: args.question,
    answererLabel: args.answererLabel,
    answerText: args.answerText,
    tainted: args.tainted
  })
  return `${directive}\n\n[Continuation: your previous chat for this task is no longer available, so Pelago opened this fresh chat with the answer to your question.]\n\n${answerBlock}`
}

/**
 * Delivers an answer to the asking employee BEFORE the question is marked answered.
 * When the original delegation chat is missing or refuses delivery, starts a fresh isolated
 * delegation session carrying the full directive + answer ("换新聊天继续这份活").
 */
export async function deliverUpwardAnswerToAsker(args: {
  deps: PelagoSupervisorDeps
  now: number
  question: PelagoDelegationQuestionRecord
  delegation: PelagoDelegationRecord | null
  askerBot: Bot
  answererLabel: string
  answerText: string
  tainted: boolean
}): Promise<AnswerDeliveryOutcome> {
  const { deps, now, question, delegation, askerBot, answererLabel, answerText, tainted } = args
  const prompt = buildDelegationAnswerPrompt({ question, answererLabel, answerText, tainted })
  const messageId = buildQuestionAnswerMessageId(question.questionId, now)
  const origSessionId = question.askerSessionId
  const origReachable = Boolean(
    origSessionId && (!deps.hasSession || deps.hasSession(origSessionId))
  )

  if (origReachable && origSessionId) {
    try {
      if (isAskingTurnUnfinished(origSessionId) || deps.isTurnRunning?.(origSessionId)) {
        // Before it is sent: the end of that turn may be looked at while the answer is on its way.
        markAnswerBehindTurn(origSessionId)
      }
      const sent = await sendQuestionMessage(deps, askerBot, origSessionId, prompt, {
        taskKind: delegation?.routing?.taskKind ?? 'delegation_general',
        messageId,
        delivery: 'queue',
        ...(tainted ? { readExternalContent: true } : {})
      })
      if (sent.delivered) {
        if (tainted && sent.sessionId) {
          markNextTurnReadExternalContent(sent.sessionId)
        }
        return { delivered: true, sessionId: sent.sessionId, replacedSession: false }
      }
    } catch {
      // Fall through to fresh delegation session replacement if available.
    }
    unmarkAnswerBehindTurn(origSessionId)
  }

  // Fallback for delegations whose original chat is missing/unusable: start a fresh isolated session carrying the answer.
  const latest = delegation && (await deps.store().getDelegation(delegation.delegationId))
  if (latest?.status === 'canceled') {
    return { delivered: false, error: 'The task was stopped.' }
  }
  if (delegation) {
    try {
      const continuePrompt = await buildContinueInFreshChatPrompt({
        deps,
        delegation,
        question,
        askerBot,
        answererLabel,
        answerText,
        tainted
      })
      const freshSessionId = await deps.startSubordinateSession(askerBot, continuePrompt, null)
      if (tainted) {
        markNextTurnReadExternalContent(freshSessionId)
      }
      return { delivered: true, sessionId: freshSessionId, replacedSession: true }
    } catch (error) {
      return {
        delivered: false,
        error: error instanceof Error ? error.message : 'Failed to start a replacement chat.'
      }
    }
  }

  return {
    delivered: false,
    error: `Could not deliver the answer to ${askerBot.name}'s chat right now.`
  }
}

export async function deliverDownwardReplyToIssuer(args: {
  deps: PelagoSupervisorDeps
  now: number
  question: PelagoDelegationQuestionRecord
  issuerBot: Bot
  assigneeName: string
  replyText: string
  tainted: boolean
}): Promise<AnswerDeliveryOutcome> {
  const { deps, now, question, issuerBot, assigneeName, replyText, tainted } = args
  const prompt = buildAssigneeReplyPrompt({ question, assigneeName, replyText, tainted })
  const messageId = buildQuestionAnswerMessageId(question.questionId, now)
  try {
    const sent = await sendQuestionMessage(deps, issuerBot, question.askerSessionId, prompt, {
      taskKind: 'report_upward',
      messageId,
      delivery: 'queue',
      ...(tainted ? { readExternalContent: true } : {})
    })
    if (!sent.delivered) {
      return {
        delivered: false,
        error: `Could not deliver the reply to ${issuerBot.name}'s chat right now.`
      }
    }
    if (tainted && sent.sessionId) {
      markNextTurnReadExternalContent(sent.sessionId)
    }
    return { delivered: true, sessionId: sent.sessionId, replacedSession: false }
  } catch (error) {
    return {
      delivered: false,
      error: error instanceof Error ? error.message : 'Failed to deliver reply.'
    }
  }
}

export async function deliverPendingAnswersForBot(
  deps: PelagoSupervisorDeps,
  botId: string | undefined,
  now: number
): Promise<number> {
  const store = deps.store()
  const pending = (await store.listUndeliveredAnsweredQuestions?.(botId)) ?? []
  if (pending.length === 0) {
    return 0
  }
  const bots = deps.listBots()
  const recoverable = new Set<string>(RECOVERABLE_DELEGATION_STATUSES)
  let deliveredCount = 0
  for (const q of pending) {
    if (!q.askerBotId || !q.answerText) {
      continue
    }
    const recipient = bots.find((entry) => entry.id === q.askerBotId) ?? null
    if (!recipient || recipient.paused) {
      continue
    }
    if (q.direction === 'upward') {
      const del = q.delegationId ? await store.getDelegation(q.delegationId).catch(() => null) : null
      if (q.delegationId && (!del || !recoverable.has(del.status))) {
        await store.updateDelegationQuestion(q.questionId, { answerDeliveredAt: now }, now)
        continue
      }
      const outcome = await deliverUpwardAnswerToAsker({
        deps,
        now,
        question: q,
        delegation: del,
        askerBot: recipient,
        answererLabel: resolveQuestionAnswererName(bots, q.answeredByBotId),
        answerText: q.answerText,
        tainted: q.answerReadExternalContent
      })
      if (!outcome.delivered) {
        continue
      }
      await store.updateDelegationQuestion(
        q.questionId,
        {
          ...(outcome.replacedSession && outcome.sessionId
            ? { askerSessionId: outcome.sessionId }
            : {}),
          answerDeliveredAt: now
        },
        now
      )
      if (del && outcome.replacedSession && outcome.sessionId) {
        await store.updateDelegation(
          del.delegationId,
          { assigneeSessionId: outcome.sessionId, lastActivityAt: del.lastActivityAt },
          now,
          RECOVERABLE_DELEGATION_STATUSES
        )
      }
      deliveredCount += 1
    } else {
      const assigneeName = resolveQuestionAnswererName(bots, q.answeredByBotId ?? q.currentTargetBotId)
      const outcome = await deliverDownwardReplyToIssuer({
        deps,
        now,
        question: q,
        issuerBot: recipient,
        assigneeName,
        replyText: q.answerText,
        tainted: q.answerReadExternalContent
      })
      if (!outcome.delivered) {
        continue
      }
      await store.updateDelegationQuestion(q.questionId, { answerDeliveredAt: now }, now)
      deliveredCount += 1
    }
  }
  if (deliveredCount > 0) {
    deps.notifyChanged()
  }
  return deliveredCount
}
